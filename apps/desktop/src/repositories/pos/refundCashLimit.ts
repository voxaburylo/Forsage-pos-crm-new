import type { LocalDatabase } from '../../db/localDatabase'

/**
 * 21.12.2026 (перевірка агентами, гроші п.1; рішення власника «перенести ці 3 виправлення»): гроші за чек, сплачений
 * карткою чи переказом, готівкою з шухляди не повертаються. Готівкою можна повернути не більше, ніж за цей чек
 * заплатили готівкою (або в борг — як борг закрили, звіряє receiptDebt), мінус уже повернене готівкою.
 * Старі чеки без рядків оплати не перевіряємо (спосіб невідомий) — тоді null.
 */
export function cashRefundLeft(db: LocalDatabase, tenantId: string, saleId: string): number | null {
  const paid = db.prepare(`
    SELECT COUNT(*) AS rows_count, COALESCE(SUM(CASE WHEN method IN ('cash', 'debt') THEN amount ELSE 0 END), 0) AS cash
    FROM sale_payments WHERE tenant_id = ? AND sale_id = ? AND deleted_at IS NULL
  `).get(tenantId, saleId) as { rows_count: number; cash: number }
  let cash = Number(paid.cash)
  if (!Number(paid.rows_count)) {
    // Видача замовлення (і старі чеки) не пишуть рядків оплати — беремо підсумкові стовпці чека.
    // Оплата з рахунку клієнта лежить у transfer_amount (QA Б6), тож готівкою її теж не повернути.
    const sums = db.prepare(`SELECT COALESCE(cash_amount, 0) AS cash, COALESCE(card_amount, 0) AS card,
      COALESCE(transfer_amount, 0) AS transfer, COALESCE(debt_amount, 0) AS debt FROM sales WHERE tenant_id = ? AND id = ?`)
      .get(tenantId, saleId) as { cash: number; card: number; transfer: number; debt: number } | undefined
    if (!sums || Number(sums.cash) + Number(sums.card) + Number(sums.transfer) + Number(sums.debt) <= 0) return null
    cash = Number(sums.cash) + Number(sums.debt)
  }
  const refunded = db.prepare(`
    SELECT COALESCE(SUM(refund_kopecks), 0) AS cash FROM customer_returns
    WHERE tenant_id = ? AND sale_id = ? AND refund_method = 'cash' AND deleted_at IS NULL
  `).get(tenantId, saleId) as { cash: number }
  return Math.max(0, cash - Number(refunded.cash))
}

export function assertCashWasPaid(db: LocalDatabase, tenantId: string, saleId: string, refund: number): void {
  const left = cashRefundLeft(db, tenantId, saleId)
  if (left === null || refund <= left) return
  throw new Error(left > 0
    ? `Готівкою за цей чек можна повернути не більше ${(left / 100).toFixed(2)} грн — решту сплачено карткою, переказом чи з рахунку клієнта. Поверніть її на картку («Термінал») або на рахунок клієнта.`
    : 'Чек сплачено карткою, переказом чи з рахунку клієнта — поверніть гроші на картку («Термінал») або на рахунок клієнта, не готівкою.')
}
