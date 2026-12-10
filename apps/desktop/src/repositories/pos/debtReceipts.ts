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
      AND json_extract(CASE WHEN json_valid(after_json) THEN after_json END, '$.${field}')=?
  `).all(tenant, id) as Array<{method: keyof Amounts; amount: number}>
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

function receipt(db: LocalDatabase, tenant: string, sale: Pick<DebtSale, 'id' | 'debt_amount'>) {
  const paid = payments(db, tenant, 'sale_id', sale.id)
  const rows = db.prepare(`
    SELECT r.refund_method method,r.refund_kopecks amount,r.bank_method bank,r.bank_remainder bank_part,
      COALESCE(c.amount,0) cash_part
    FROM customer_returns r LEFT JOIN cash_operations c
      ON c.tenant_id=r.tenant_id AND c.id=r.id AND c.type='cash_out' AND c.deleted_at IS NULL
    WHERE r.tenant_id=? AND r.sale_id=? AND r.status='completed' AND r.deleted_at IS NULL
  `).all(tenant, sale.id) as Array<{method:string;amount:number;bank:string|null;bank_part:number;cash_part:number}>
  let unpaid = sale.debt_amount - cashSum(paid.cash, paid.card, paid.transfer)
  for (const row of rows) {
    if (row.method === 'debt_reduction') unpaid -= row.amount - row.cash_part - row.bank_part
    paid.cash -= row.method === 'cash' ? row.amount : row.cash_part
    paid[row.bank === 'transfer' ? 'transfer' : 'card'] -= row.method === 'terminal' ? row.amount : row.bank_part
  }
  return { unpaid: Math.max(0, unpaid), paid }
}

// A customer-level payment may cover several receipts. Link it only when one
// outstanding receipt accounts for the entire balance before this payment.
export function singleDebtReceipt(db: LocalDatabase, tenant: string, customer: string, balance: number) {
  const rows = db.prepare(`SELECT id,debt_amount FROM sales WHERE tenant_id=? AND customer_id=?
    AND status='completed' AND deleted_at IS NULL AND debt_amount>0`).all(tenant, customer) as DebtSale[]
  let id: string | null = null
  for (const sale of rows) {
    const { unpaid } = receipt(db, tenant, sale)
    if (!unpaid) continue
    if (id || unpaid !== balance) return null
    id = sale.id
  }
  return id
}

export function receiptDebt(db: LocalDatabase, tenant: string, sale: DebtSale, balance: number) {
  const { unpaid, paid } = receipt(db, tenant, sale)
  const remaining = {
    cash_amount: Math.max(0, (sale.cash_amount || 0) + paid.cash),
    card_amount: Math.max(0, (sale.card_amount || 0) + paid.card),
    transfer_amount: Math.max(0, (sale.transfer_amount || 0) + paid.transfer),
  }
  return { balance, limit: Math.min(balance, unpaid),
    noncash: remaining.card_amount > 0 || remaining.transfer_amount > 0,
    bank_method: originalBankMethod(remaining),
    bank_limit: Math.max(remaining.card_amount, remaining.transfer_amount) }
}
