import type { LocalDatabase } from '../../db/localDatabase'
import { cashSum } from '../cashBalance'
import { originalBankMethod } from './returnSettlement'

type Amounts = { cash: number; card: number; transfer: number }
type DebtSale = { id: string; customer_id?: string | null; debt_amount: number; cash_amount: number; card_amount: number; transfer_amount: number }

// The audit record survives removal of sent outbox entries. Never infer a payment
// method from the customer's current balance or count the cash movement twice.
function payments(db: LocalDatabase, tenant: string, field: 'shift_id' | 'sale_id', id: string): Amounts {
  const rows = db.prepare(`
    SELECT json_extract(after_json,'$.method') method, json_extract(after_json,'$.amount') amount
    FROM audit_log WHERE tenant_id=? AND action='customer.debt_paid' AND entity_type='customer'
      ${field==='sale_id' ? 'AND entity_id=(SELECT customer_id FROM sales WHERE tenant_id=audit_log.tenant_id AND id=?)' : ''}
      AND json_extract(CASE WHEN json_valid(after_json) THEN after_json END, '$.${field}')=?
      ${field === 'shift_id' ? "AND json_extract(CASE WHEN json_valid(after_json) THEN after_json END, '$.core_deposit_offset') IS NULL" : ''}
    ${field === 'sale_id' ? `UNION ALL
      SELECT json_extract(a.after_json,'$.method'), part.value
      FROM audit_log a JOIN json_each(a.after_json,'$.allocations') part
      WHERE a.tenant_id=? AND a.action='customer.debt_paid' AND a.entity_type='customer'
        AND json_extract(a.after_json,'$.sale_id') IS NULL AND part.key=?
        AND a.entity_id=(SELECT customer_id FROM sales WHERE tenant_id=a.tenant_id AND id=part.key)` : ''}
  `).all(tenant, id, ...(field === 'sale_id' ? [id,tenant,id] : [])) as Array<{method: keyof Amounts; amount: number}>
  const paid = { cash: 0, card: 0, transfer: 0 }
  for (const row of rows) {
    if (!Object.hasOwn(paid, row.method) || !Number.isSafeInteger(row.amount) || row.amount <= 0)
      throw new Error('Звірте суму та спосіб погашення боргу')
    paid[row.method] = cashSum(paid[row.method], row.amount)
  }
  return paid
}

export function shiftDebtPayments(db: LocalDatabase, tenant: string, shiftId: string) {
  return payments(db, tenant, 'shift_id', shiftId)
}

// These are per-receipt safety bounds, not an allocation of the correction.
// Use the recorded IDs, not comparisons between clocks on two computers.
function holds(db: LocalDatabase, tenant: string, customer: string) {
  const rows = db.prepare(`SELECT h.key AS id, SUM(h.value) AS amount
    FROM audit_log a JOIN json_each(a.after_json, '$.debt_holds') h
    WHERE a.tenant_id=? AND a.entity_type='customer' AND a.entity_id=?
      AND a.action='customer.debt_adjusted' GROUP BY h.key`).all(tenant,customer) as Array<{id:string;amount:number}>
  const result = new Map<string,number>()
  for (const row of rows) {
    if (!Number.isSafeInteger(row.amount) || row.amount <= 0) throw new Error('Звірте коригування боргу клієнта.')
    result.set(row.id,row.amount)
  }
  // Legacy payments could close the account without recording any sale IDs.
  // Block reuse of those old offsets, but never infer cash or a bank method.
  // On the original till the journal sequence takes precedence over clocks.
  const closed = db.prepare(`
    WITH settlements AS (
      SELECT sequence, device_id, created_at FROM audit_log
      WHERE tenant_id=? AND entity_type='customer' AND entity_id=? AND action='customer.debt_paid'
        AND json_extract(after_json,'$.debt_balance')=0 AND json_extract(after_json,'$.sale_id') IS NULL
        AND json_extract(after_json,'$.allocations') IS NULL
    )
    SELECT s.id, s.debt_amount FROM sales s
    LEFT JOIN audit_log a ON a.tenant_id=s.tenant_id AND a.entity_type='sale' AND a.entity_id=s.id AND a.action='sale.completed'
    WHERE s.tenant_id=? AND s.customer_id=? AND s.debt_amount>0 AND s.status='completed' AND s.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM settlements p WHERE CASE
        WHEN a.device_id=p.device_id AND p.device_id<>'restored' THEN a.sequence<p.sequence
        ELSE s.completed_at<p.created_at END)
  `).all(tenant, customer, tenant, customer) as Array<{id:string;debt_amount:number}>
  for (const row of closed) result.set(row.id,row.debt_amount)
  return result
}

function receipt(db: LocalDatabase, tenant: string, sale: Pick<DebtSale, 'id' | 'debt_amount'>, held: number) {
  const paid = payments(db, tenant, 'sale_id', sale.id)
  const rows = db.prepare(`
    SELECT r.refund_method method,r.refund_kopecks amount,r.bank_method bank,r.bank_remainder bank_part,
      COALESCE(c.amount,0) cash_part
    FROM customer_returns r LEFT JOIN cash_operations c
      ON c.tenant_id=r.tenant_id AND c.id=r.id AND c.type='cash_out' AND c.deleted_at IS NULL
    WHERE r.tenant_id=? AND r.sale_id=? AND r.status='completed' AND r.deleted_at IS NULL
  `).all(tenant, sale.id) as Array<{method:string;amount:number;bank:string|null;bank_part:number;cash_part:number}>
  let unpaid = sale.debt_amount - cashSum(paid.cash, paid.card, paid.transfer, held)
  let credited = 0
  for (const row of rows) {
    if (row.method === 'credit') credited = cashSum(credited, row.amount)
    if (row.method === 'debt_reduction') unpaid -= row.amount - row.cash_part - row.bank_part
    paid.cash -= row.method === 'cash' ? row.amount : row.cash_part
    paid[row.bank === 'transfer' ? 'transfer' : 'card'] -= row.method === 'terminal' ? row.amount : row.bank_part
  }
  return { unpaid: Math.max(0, unpaid), paid, credited }
}

export function outstanding(db: LocalDatabase, tenant: string, customer: string) {
  const prior = holds(db, tenant, customer)
  const rows = db.prepare(`SELECT id,debt_amount FROM sales WHERE tenant_id=? AND customer_id=?
    AND status='completed' AND deleted_at IS NULL AND debt_amount>0 ORDER BY completed_at, rowid`).all(tenant, customer) as DebtSale[]
  return rows.map(sale => ({id:sale.id, unpaid:receipt(db, tenant, sale, prior.get(sale.id) ?? 0).unpaid})).filter(row => row.unpaid > 0)
}

/** A later sale must not expand an old receipt's return offset. Where several
 * receipts compete for a smaller balance, only the portion definitely
 * attributable to each one can be used without reconciliation. */
export function debtCorrectionHolds(db: LocalDatabase, tenant: string, customer: string, after: number) {
  const rows = outstanding(db, tenant, customer)
  const unresolved = rows.reduce((sum,row)=>cashSum(sum,row.unpaid),0) - after
  if (unresolved <= 0) return {}
  return Object.fromEntries(rows.map(row=>[row.id,Math.min(row.unpaid,unresolved)]))
}

// Reconcile the non-receipt portion from recorded corrections and payment
// remainders. An opening balance alone is not evidence of a manual debt.
export function manualDebt(db: LocalDatabase, tenant: string, customer: string) {
  const rows = db.prepare(`SELECT action, after_json FROM audit_log
    WHERE tenant_id=? AND entity_type='customer' AND entity_id=?
      AND action IN ('customer.debt_adjusted','customer.debt_paid')
    ORDER BY created_at, sequence`).all(tenant, customer) as Array<{action:string;after_json:string}>
  let manual = 0
  for (const row of rows) {
    const event = JSON.parse(row.after_json)
    if (row.action === 'customer.debt_adjusted') {
      manual = Math.min(event.balance_after, Math.max(0, cashSum(manual, event.amount)))
    } else if (event.debt_balance === 0) {
      manual = 0
    } else if (!event.sale_id) {
      const allocated = Object.values<number>(event.allocations ?? {}).reduce((n, share)=>cashSum(n,share),0)
      manual = Math.max(0, cashSum(manual, allocated, -event.amount))
    }
  }
  return manual
}

// One payment per shift. Record its per-receipt shares at payment time only.
// Do not guess when imported balances and recorded sales disagree.
export function allocateDebtPayment(db: LocalDatabase, tenant: string, customer: string, balance: number, amount: number) {
  const rows = outstanding(db, tenant, customer)
  const total = rows.reduce((n,row)=>cashSum(n,row.unpaid),0)
  if (!rows.length || total > balance) return {sale_id:null}
  // As with multiple receipts, settle the oldest receipts first. Only the
  // remainder reduces manual debt, even when the customer pays in instalments.
  if (total < balance && amount < balance && manualDebt(db,tenant,customer) !== balance-total) return {sale_id:null}
  if (rows.length === 1 && total === balance) return {sale_id:rows[0].id}
  const allocations: Record<string,number> = {}
  let left = amount
  for (const row of rows) {
    if (!left) break
    const share = Math.min(row.unpaid,left)
    allocations[row.id] = share
    left -= share
  }
  return {sale_id:null, allocations}
}

export function receiptDebt(db: LocalDatabase, tenant: string, sale: DebtSale, balance: number) {
  const held = sale.customer_id ? holds(db,tenant,sale.customer_id).get(sale.id) ?? 0 : 0
  const { unpaid, paid, credited } = receipt(db, tenant, sale, held)
  const remaining = {
    cash_amount: Math.max(0, (sale.cash_amount || 0) + paid.cash),
    card_amount: Math.max(0, (sale.card_amount || 0) + paid.card),
    transfer_amount: Math.max(0, (sale.transfer_amount || 0) + paid.transfer),
  }
  // A reduction of the customer's balance is not proof of receipt payment.
  // Never turn a write-down into a payout or a credit to the customer.
  const limit = Math.min(balance, unpaid)
  const proven = Math.max(0,cashSum(remaining.cash_amount, remaining.card_amount, remaining.transfer_amount, -credited))
  return { balance, limit,
    ...(held || unpaid > limit ? { adjusted_refund_limit: cashSum(limit,proven) } : {}),
    noncash: remaining.card_amount > 0 || remaining.transfer_amount > 0,
    bank_method: originalBankMethod(remaining),
    bank_limit: Math.max(remaining.card_amount, remaining.transfer_amount) }
}
