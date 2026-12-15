import { isDraftOrder } from './orderQueues'
import { orderDue, type MoneyOrder } from './orderMoney'
import { isCompletedOrderStatus } from './orderStatus'

/** A later repayment adjusts the customer's account, not the historical order. */
export function orderBalanceLabel(status: string) {
  return isCompletedOrderStatus(status) ? 'Видано в борг' : 'До сплати'
}

/**
 * Чи показувати «Борг» у списку замовлень (06.12.2026, винесено з OrdersPage.tsx — правило власника про великі файли).
 *
 * Огляд зручності 06.12.2026 («Виправляй все»): чернетка показувала червоне «Борг: 590,00 ₴», хоча чернетка нічого
 * не винна — це ще не оформлене замовлення. Борг — лише в оформленого, не скасованого замовлення.
 */
export function orderHasDebt(order: MoneyOrder & { status: string; items?: Array<{ item_status: string; is_draft_note?: boolean }> }, paid?: number): boolean {
  if (order.status === 'canceled' || isDraftOrder(order)) return false
  // 07.12.2026: зі знижкою (orderMoney.ts). `paid` лишився для старих викликів — береться більше з двох.
  const totalPaid = Math.max(Number(order.total_paid) || 0, paid ?? 0)
  if (orderDue({ ...order, total_paid: totalPaid }) <= 0) return false
  // 11.12.2026, скарга власника «багато дрібних деталей» («Так, усі 9»): поки нічого не сплачено й товар не видано,
  // червоне «Борг» лише повторювало суму поруч. Борг — коли сплачено частину або товар (хоч частину) уже видали.
  const handed = order.status === 'completed' || order.status === 'archived' || (order.items ?? []).some(item => item.item_status === 'handed')
  return totalPaid > 0 || handed
}
