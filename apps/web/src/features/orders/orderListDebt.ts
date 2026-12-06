import { isDraftOrder } from './orderQueues'

/**
 * Чи показувати «Борг» у списку замовлень (06.12.2026, винесено з OrdersPage.tsx — правило власника про великі файли).
 *
 * Огляд зручності 06.12.2026 («Виправляй все»): чернетка показувала червоне «Борг: 590,00 ₴», хоча чернетка нічого
 * не винна — це ще не оформлене замовлення. Борг — лише в оформленого, не скасованого замовлення.
 */
export function orderHasDebt(order: { status: string; total_amount: number }, paid: number): boolean {
  if (order.status === 'canceled' || isDraftOrder(order)) return false
  return order.total_amount > paid
}
