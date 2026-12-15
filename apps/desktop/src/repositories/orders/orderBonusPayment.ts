import type { LocalDatabase } from '../../db/localDatabase'

type OrderLine = { item_status: string; qty: number; sell_price: number }
type BonusOrder = { id: string; customer_id: string; order_number?: number | null; discount_amount: number; items: OrderLine[] }

/** Заставу за стару деталь повертають окремо грошима. Бонусами можна оплатити лише товар після знижки. */
export function assertBonusFitsGoods(bonus: number, netGoods: number, partial = false) {
  if (bonus <= Math.max(0, netGoods)) return
  const action = partial ? 'Виберіть більше позицій.' : 'Звірте суму бонусів і вартість товарів.'
  throw new Error('Внесені бонуси перевищують вартість товарів після знижки. Бонусами не можна оплатити заставу. ' + action)
}

export function discountedGoods(items: OrderLine[], discount: number): number {
  return items.reduce((sum, item) => item.item_status === 'canceled' ? sum
    : sum + Math.round(item.sell_price * item.qty), 0) - discount
}

export function checkOrderBonus(db: LocalDatabase, tenant: string, order: BonusOrder, items: OrderLine[], added = 0) {
  const previous = db.prepare(`SELECT COALESCE(SUM(amount),0) AS bonus FROM order_payments
    WHERE tenant_id=? AND order_id=? AND method='bonus' AND deleted_at IS NULL`).get(tenant, order.id) as { bonus: number }
  assertBonusFitsGoods(previous.bonus + added, discountedGoods(items, order.discount_amount))
}

/** Викликати у транзакції разом із записом order_payments. */
export function spendOrderBonus(db: LocalDatabase, tenant: string, order: BonusOrder, payment: {
  id: string; amount: number; user_id?: string | null; notes?: string | null; timestamp: string; unpriced: boolean
}) {
  const { id, amount, user_id, notes, timestamp } = payment
  // Для чернетки без ціни ліміт можна перевірити лише після додавання цін.
  if (!payment.unpriced) checkOrderBonus(db, tenant, order, order.items, amount)
  const customer = db.prepare(`SELECT id, COALESCE(bonus_balance, 0) AS bonus_balance
    FROM customers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1`)
    .get(order.customer_id, tenant) as { id: string; bonus_balance: number } | undefined
  if (!customer) throw new Error('Клієнта не знайдено')
  if (customer.bonus_balance < amount) throw new Error('Недостатньо бонусів у клієнта')
  const balanceAfter = customer.bonus_balance - amount
  db.prepare(`UPDATE customers SET bonus_balance = ?, dirty_at = ?, updated_at = ?
    WHERE id = ? AND tenant_id = ?`).run(balanceAfter, timestamp, timestamp, customer.id, tenant)
  db.prepare(`INSERT INTO bonus_transactions (
      id, tenant_id, customer_id, amount, transaction_type, source_sale_id,
      description, created_by, dirty_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'spend', NULL, ?, ?, ?, ?, ?)`).run(
    id, tenant, customer.id, -amount,
    notes ?? `Оплата замовлення #${order.order_number ?? order.id.slice(0, 8)} бонусами`,
    user_id ?? null, timestamp, timestamp, timestamp,
  )
  return balanceAfter
}
