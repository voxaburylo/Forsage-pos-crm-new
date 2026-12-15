import { desktopBridge } from '@/lib/desktopBridge'
import { pickingApi, type EnrichedCustomerOrder as Order, type EnrichedOrderItem as Item } from './pickingApi'
import { pickingOpen, samePickItem } from './inlinePickingModel'
import { arrivalLocked } from './SupplierArrivalToggle'

/** За час сканування попереднього рядка версія замовлення могла змінитися.
 * Працюємо з тим самим товаром і останнім підтвердженим знімком каси. */
export async function queueSupplierArrival(order: Order, line: Item, status: 'arrived' | 'ordered') {
  const item = order.items.find(row => samePickItem(row, line))
  if (!pickingOpen(order) || !item || item.source_type !== 'supplier' || item.item_type === 'service' ||
    item.item_status !== (status === 'ordered' ? 'arrived' : 'ordered'))
    throw Error('Стан позиції змінився. Звірте замовлення.')
  if (status === 'ordered' && item.can_undo_arrival !== true) throw Error(arrivalLocked)
  if ((await desktopBridge()?.staff?.myRights?.())?.order_picking !== true)
    throw Error('Для приймання потрібне підключення до оновленої каси.')
  return pickingApi.pickVersioned(order, item.id, status)
}
