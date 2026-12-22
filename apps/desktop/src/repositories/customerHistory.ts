import { debtHistory } from './pos/debtHistory'
import { openDebt } from './pos/openDebt'
import type { LocalDatabase } from '../db/localDatabase'
export interface HistoryOptions { offset?: number; limit?: number; from?: string; to?: string }
export function customerHistory(db: LocalDatabase, tenant: string, customer: string, kind: 'open-debt', options?: HistoryOptions): ReturnType<typeof openDebt>
export function customerHistory(db: LocalDatabase, tenant: string, customer: string, kind: 'sales'|'deposit'|'debt'|'bonus', options?: HistoryOptions): ReturnType<typeof historyPage>
export function customerHistory(db: LocalDatabase, tenant: string, customer: string, kind: string, options?: HistoryOptions): ReturnType<typeof openDebt> | ReturnType<typeof historyPage>
export function customerHistory(db: LocalDatabase, tenant: string, customer: string, kind: string, options: HistoryOptions = {}) {
  if (kind === 'open-debt') return openDebt(db, tenant, customer)
  return historyPage(db, tenant, customer, kind, options)
}
function historyPage(db: LocalDatabase, tenant: string, customer: string, kind: string, options: HistoryOptions) {
  if (kind !== 'sales' && kind !== 'deposit' && kind !== 'debt' && kind !== 'bonus') throw new Error('Невідомий вид історії')
  const offset = Number(options.offset ?? 0), limit = Number(options.limit ?? 50)
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Некоректна сторінка історії')
  const where = ['tenant_id=?', 'customer_id=?', 'deleted_at IS NULL']
  const params: any[] = [tenant, customer]
  const field = kind === 'sales' ? 'completed_at' : 'created_at'
  for (const [value, operator] of [[options.from, '>='],[options.to,'<=']] as const) {
    if (value) {
      if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error('Некоректна дата')
      where.push(field + operator + '?'); params.push(value)
    }
  }
  if (options.from && options.to && options.from > options.to) throw new Error('Некоректний період')
  if (kind === 'debt') return debtHistory(db, tenant, customer, options, limit, offset)
  // 22.12.2026 (слово власника «роби»): рух бонусів клієнта — нарахування, оплата бонусами, зняття при поверненні, виправлення.
  if (kind === 'bonus') {
    const rows = db.prepare(`SELECT b.id, b.amount, b.transaction_type, b.source_sale_id AS sale_id, b.description, b.created_at,
        (SELECT s.sale_number FROM sales s WHERE s.id = b.source_sale_id AND s.tenant_id = b.tenant_id) AS sale_number
      FROM bonus_transactions b WHERE ${where.map(part => 'b.' + part).join(' AND ')} ORDER BY b.created_at DESC, b.id DESC LIMIT ? OFFSET ?`).all(...params, limit + 1, offset)
    return { data: rows.slice(0, limit), has_more: rows.length > limit }
  }
  const table = kind === 'sales' ? 'sales' : 'customer_deposit_transactions'
  const columns = kind === 'sales' ? 'id,sale_number,total,payment_method,status,completed_at' : 'id,amount,balance_after,method,order_id,sale_id,shift_id,notes,created_at'
  const rows=db.prepare(`SELECT ${columns} FROM ${table} WHERE ${where.join(' AND ')} ORDER BY ${field} DESC,id DESC LIMIT ? OFFSET ?`).all(...params,limit+1,offset)
  return {data: rows.slice(0,limit),has_more:rows.length>limit}
}
