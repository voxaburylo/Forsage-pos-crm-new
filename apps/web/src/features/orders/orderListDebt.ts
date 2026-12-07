import { isDraftOrder } from './orderQueues'
import { orderDue, type MoneyOrder } from './orderMoney'

/**
 * Чи показувати «Борг» у списку замовлень (06.12.2026, винесено з OrdersPage.tsx — правило власника про великі файли).
 *
 * Огляд зручності 06.12.2026 («Виправляй все»): чернетка показувала червоне «Борг: 590,00 ₴», хоча чернетка нічого
 * не винна — це ще не оформлене замовлення. Борг — лише в оформленого, не скасованого замовлення.
 */
export function orderHasDebt(order: MoneyOrder & { status: string }, paid?: number): boolean {
  if (order.status === 'canceled' || isDraftOrder(order)) return false
  // 07.12.2026: зі знижкою (orderMoney.ts). `paid` лишився для старих викликів — береться більше з двох.
  return orderDue({ ...order, total_paid: Math.max(Number(order.total_paid) || 0, paid ?? 0) }) > 0
}
