import { itemReadyToHandOver } from './orderReadiness'
import { isDraftOrder } from './orderQueues'
import { isTerminalOrderStatus } from './orderStatus'

/**
 * 06.12.2026, слово власника (знімок «База замовлень»): «масові дії із замовленнями — вибираю пʼять і для всіх пʼяти
 * натискаю “замовлено постачальнику”».
 *
 * Які позиції вибраних замовлень треба відмітити «замовлено»: ті самі, що рахує підпис стану «Замовити постачальнику»
 * (orderStage.ts) — позиція чекає («pending») і не лежить на нашому складі. Чернетки й закриті замовлення не чіпаємо:
 * чернетка ще не оформлена, а в закритому замовляти вже нічого.
 */
type BulkItem = { id: string; item_status?: string | null; source_type?: string | null; item_type?: string | null; is_draft_note?: boolean;partial_received_qty?:number }
type BulkOrder = { id: string; status: string; items?: BulkItem[] }
export interface OrderedTarget { orderId: string; itemId: string }

export function itemsToMarkOrdered(orders: readonly BulkOrder[]): OrderedTarget[] {
  const targets: OrderedTarget[] = []
  for (const order of orders) {
    if (isDraftOrder(order) || isTerminalOrderStatus(order.status)) continue
    for (const item of order.items ?? []) {
      // 07.12.2026: як і список «Замовити постачальникам» — лише товар під замовлення: не робота і не зі складу.
      if (item.partial_received_qty || item.is_draft_note || item.item_type === 'service' || item.source_type === 'warehouse' || item.item_status !== 'pending' || itemReadyToHandOver(item, order.status)) continue
      targets.push({ orderId: order.id, itemId: item.id })
    }
  }
  return targets
}

/**
 * 06.12.2026 (власник погодив пропозицію: «у масові дії із замовленнями — ще “Приїхало” для кількох замовлень»).
 * Приїхати може лише те, що замовлено в постачальника («ordered»); чернетки й закриті замовлення не чіпаємо.
 * Самі позиції відмічає вже наявне масове приймання (orderApi.bulkArrival) — одним записом, усе або нічого, з
 * перерахунком стану замовлень і сповіщенням тих, хто чекав товар.
 */
export function itemsToMarkArrived(orders: readonly BulkOrder[]): OrderedTarget[] {
  const targets: OrderedTarget[] = []
  for (const order of orders) {
    if (isDraftOrder(order) || isTerminalOrderStatus(order.status)) continue
    for (const item of order.items ?? []) {
      if (!item.partial_received_qty && !item.is_draft_note && item.item_type !== 'service' && item.source_type === 'supplier' && item.item_status === 'ordered')
        targets.push({ orderId: order.id, itemId: item.id })
    }
  }
  return targets
}

/**
 * Відмічає позиції по одній тим самим шляхом, що й кнопка в картці замовлення (у програмі на касі — локально, у
 * браузері — через сервер). Збій однієї позиції решту не зупиняє: повертаємо, скільки вдалося і скільки ні.
 */
export async function markOrdered(targets: readonly OrderedTarget[], mark: (orderId: string, itemId: string) => Promise<unknown>): Promise<{ updated: number; failed: number }> {
  let updated = 0, failed = 0
  for (const target of targets) {
    try { await mark(target.orderId, target.itemId); updated += 1 } catch { failed += 1 }
  }
  return { updated, failed }
}
