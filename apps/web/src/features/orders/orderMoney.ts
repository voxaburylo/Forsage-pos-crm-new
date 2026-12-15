/**
 * Скільки клієнт має заплатити за замовлення — одне правило для всіх екранів (07.12.2026, перевірка власника:
 * «подивись, де неправильно рахує»).
 *
 * Каса зберігає суму замовлення БЕЗ знижки (total_amount — сума позицій), а знижку окремо (discount_amount) і
 * при видачі віднімає її (orderRepository.remainingDue). Екрани ж рахували «сума − сплачено» і повністю оплачене
 * замовлення зі знижкою 500 грн показували з «Борг 500 грн»: список, картка, редагування, квитанція, Вайбер.
 * Сплачено — більше з «внесено» і «передоплата», як у касі.
 */
export interface MoneyOrder { sale_id?: string | null; status?: string; total_amount: number; discount_amount?: number | null; total_paid?: number | null; prepayment?: number | null }

const kop = (value: unknown) => Math.max(0, Math.round(Number(value) || 0))

/** Каса окремо округлює суму товару та заставу за всю кількість до копійок. */
export function orderLineAmounts(unitKop: number, qty: number, coreKop?: number | null) {
  const goods = Math.round(unitKop * qty)
  const deposit = Math.round(kop(coreKop) * qty)
  return { goods, deposit, total: goods + deposit }
}

/** Знижка на все замовлення, копійки. */
export function orderDiscount(order: MoneyOrder): number {
  return Math.min(kop(order.discount_amount), kop(order.total_amount))
}

/** Сума до оплати з урахуванням знижки, копійки. */
export function orderPayable(order: MoneyOrder): number {
  return kop(order.total_amount) - orderDiscount(order)
}

/** Скільки вже внесено, копійки. */
export function orderPaidAmount(order: MoneyOrder): number {
  return Math.max(kop(order.total_paid), kop(order.prepayment))
}

/** Залишок до оплати; скасоване не винне нічого. */
export function orderDue(order: MoneyOrder): number {
  if (order.status === 'canceled' || (order.status === 'archived' && !order.sale_id)) return 0
  return Math.max(0, orderPayable(order) - orderPaidAmount(order))
}
