import { isDeepStrictEqual } from 'node:util'
import type { LocalDatabase } from '../../db/localDatabase'

const valid = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647
const id = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v)
const conflict = () => new Error('Не вдалося підтвердити історію коригувань боргу клієнта. Перевірте копію бази.')

/** Restore evidence only. The customer row already contains the canonical
 * balance. Never issue a payment, queue another event or replay the delta. */
export function restoreDebtAdjustments(db: LocalDatabase, tenant: string, rows?: any[]) {
  for (const row of rows ?? []) {
    const p = row?.new_value
    if (!p || row.tenant_id !== tenant || !id(row.id) || !id(row.user_id) || !id(row.entity_id)
      || !valid(p.balance_before) || !valid(p.balance_after) || !p.amount || p.amount !== p.balance_after - p.balance_before
      || typeof p.reason !== 'string' || !p.reason.trim() || p.reason.length > 500
      || typeof row.created_at !== 'string' || !Number.isFinite(Date.parse(row.created_at))
      || (p.debt_holds !== undefined && (!p.debt_holds || typeof p.debt_holds !== 'object' || Array.isArray(p.debt_holds)
        || Object.entries(p.debt_holds).some(([sale,n])=>!id(sale) || !valid(n as number) || !n)))) throw conflict()
    const timestamp = new Date(row.created_at).toISOString()
    const after = JSON.stringify({customer_id:row.entity_id,created_by:row.user_id,expected_debt:p.balance_before,
      amount:p.amount,balance_after:p.balance_after,reason:p.reason,created_at:timestamp,debt_holds:p.debt_holds})
    const before = JSON.stringify({debt_balance:p.balance_before})
    db.prepare(`INSERT INTO audit_log(event_id,tenant_id,device_id,user_id,action,entity_type,entity_id,before_json,after_json,created_at)
      VALUES(?,?,'restored',?,'customer.debt_adjusted','customer',?,?,?,?) ON CONFLICT(event_id) DO NOTHING`)
      .run(row.id,tenant,row.user_id,row.entity_id,before,after,timestamp)
    const existing = db.prepare(`SELECT after_json FROM audit_log WHERE event_id=? AND tenant_id=? AND user_id=? AND entity_id=?
      AND action='customer.debt_adjusted' AND entity_type='customer' AND created_at=?`)
      .get(row.id,tenant,row.user_id,row.entity_id,timestamp) as {after_json:string} | undefined
    if (!existing || !isDeepStrictEqual(JSON.parse(existing.after_json),JSON.parse(after))) throw conflict()
  }
}

// Keep the journal entry, not a second payment. Historical payments without
// allocation evidence stay on the account and must never authorize a payout.
export function restoreDebtPayments(db: LocalDatabase, tenant: string, rows?: any[]) {
  for (const row of rows ?? []) {
    const p = row?.new_value
    const event = p?.event_id ?? p?.operation_id ?? row?.id
    if (!p || row.tenant_id !== tenant || !id(event) || !id(row.entity_id)
      || !valid(p.amount) || !p.amount || !['cash','card','transfer'].includes(p.method)
      || (p.debt_balance != null && !valid(p.debt_balance)) || (p.sale_id && !id(p.sale_id))
      || typeof row.created_at !== 'string' || !Number.isFinite(Date.parse(row.created_at)))
      throw Error('Некоректна історія погашень боргу.')
    if (p.allocations != null) {
      if (typeof p.allocations !== 'object' || Array.isArray(p.allocations) || p.sale_id)
        throw Error('Некоректний розподіл платежу.')
      let total = 0
      for (const [sale,amount] of Object.entries<number>(p.allocations)) {
        if (!id(sale) || !valid(amount) || !amount) throw Error('Некоректна частка платежу.')
        total += amount
      }
      if (total > p.amount) throw Error('Розподілено більше, ніж сплачено.')
    }
    const timestamp = new Date(row.created_at).toISOString()
    const after = JSON.stringify({amount:p.amount,method:p.method,debt_balance:p.debt_balance,
      shift_id:p.shift_id ?? null,sale_id:p.sale_id ?? null,allocations:p.allocations})
    db.prepare(`INSERT INTO audit_log(event_id,tenant_id,device_id,user_id,action,entity_type,entity_id,after_json,created_at)
      VALUES(?,?,'restored',?,'customer.debt_paid','customer',?,?,?) ON CONFLICT(event_id) DO NOTHING`)
      .run(event,tenant,row.user_id ?? 'local',row.entity_id,after,timestamp)
    const saved = db.prepare(`SELECT after_json FROM audit_log WHERE event_id=? AND tenant_id=? AND entity_id=?
      AND action='customer.debt_paid'`).get(event,tenant,row.entity_id) as {after_json:string}|undefined
    if (!saved || !isDeepStrictEqual(JSON.parse(saved.after_json),JSON.parse(after)))
      throw Error('Не вдалося підтвердити історію погашення боргу.')
  }
}
