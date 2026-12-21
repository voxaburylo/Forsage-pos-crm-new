import { randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'

type AddOutbox = (tenantId: string, entityType: string, entityId: string, operation: string, payload: unknown, timestamp: string) => void

/**
 * Бонуси «Накопичення» (рішення власника 20.11.2026): бонуси окремо від передоплати, відсоток — особистий клієнта,
 * база — сплачене не бонусами й без застави. Не нараховуються, якщо частину взято в борг.
 * Спільне для чека (sales.ts) і видачі замовлення (21.12.2026, рішення власника «нараховувати і за замовлення»).
 */
export function accrueCashback(db: LocalDatabase, addOutbox: AddOutbox, input: {
  tenantId: string; customerId: string | null | undefined; saleId: string; saleNumber: string
  total: number; coreDepositTotal: number; debt: number; userId: string | null; timestamp: string
}): number {
  if (!input.customerId || input.debt > 0) return 0
  const customer = db.prepare(`SELECT loyalty_mode, discount_pct, bonus_balance FROM customers
    WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`).get(input.customerId, input.tenantId) as
    { loyalty_mode: string | null; discount_pct: number | null; bonus_balance: number | null } | undefined
  if (!customer) return 0
  const pct = customer.loyalty_mode === 'cashback' ? Number(customer.discount_pct ?? 0) : 0
  const base = Math.max(0, input.total - input.coreDepositTotal)
  const cashback = pct > 0 ? Math.round(base * pct / 100) : 0
  if (cashback <= 0) return 0
  const balanceAfter = Number(customer.bonus_balance ?? 0) + cashback
  const transactionId = randomUUID()
  const notes = 'Бонуси ' + pct + '% з чека ' + input.saleNumber
  db.prepare('UPDATE customers SET bonus_balance = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
    .run(balanceAfter, input.timestamp, input.timestamp, input.customerId, input.tenantId)
  db.prepare(`
    INSERT INTO bonus_transactions (
      id, tenant_id, customer_id, amount, transaction_type, source_sale_id,
      description, created_by, dirty_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'earn', ?, ?, ?, ?, ?, ?)
  `).run(transactionId, input.tenantId, input.customerId, cashback, input.saleId, notes, input.userId, input.timestamp, input.timestamp, input.timestamp)
  addOutbox(input.tenantId, 'customer', input.customerId, 'customer.bonus_adjusted', {
    customer_id: input.customerId, transaction_id: transactionId, amount: cashback, transaction_type: 'earn',
    sale_id: input.saleId, description: notes, created_by: input.userId, created_at: input.timestamp,
  }, input.timestamp)
  return cashback
}
