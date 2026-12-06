export function mergeCustomerPage<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const rows = new Map(previous.map((row) => [row.id, row]))
  for (const row of next) rows.set(row.id, row)
  return [...rows.values()]
}

export function parseCustomerMoney(value: string): number | null {
  const text = value.trim().replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
  const amount = Math.round(Number(text) * 100)
  return Number.isSafeInteger(amount) ? amount : null
}

export function customerCashPath(id: string): string { return `/pos?customerMoney=${encodeURIComponent(id)}` }

export function customerMoneyLabel(method?: string | null): string {
  return ({ cash: 'Готівка', card: 'Картка', transfer: 'Переказ', cashback: 'Накопичення', order_cancel: 'Скасування замовлення', order_cancellation: 'Скасування замовлення', account: 'Рахунок клієнта' } as Record<string, string>)[method ?? ''] ?? 'Операція рахунку'
}

/**
 * Знижка клієнта одним підписом для списку (06.12.2026, власник: «виведи знижку»): рівень цін має перевагу над
 * персональним відсотком (як у касі); у режимі накопичення це не знижка, а відсоток на рахунок. Нуль — нічого.
 */
export function customerDiscountText(customer: { discount_pct?: number; loyalty_mode?: 'discount' | 'cashback'; price_tier?: { name: string; discount_pct: number } | null }): string {
  const pct = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1).replace('.', ',')) + '%'
  const cashback = customer.loyalty_mode === 'cashback'
  const tier = customer.price_tier
  if (tier && Number(tier.discount_pct) > 0) return `${tier.name}: ${cashback ? 'накопичення' : 'знижка'} ${pct(Number(tier.discount_pct))}`
  const own = Number(customer.discount_pct ?? 0)
  if (own > 0) return `${cashback ? 'Накопичення' : 'Знижка'} ${pct(own)}`
  return ''
}
