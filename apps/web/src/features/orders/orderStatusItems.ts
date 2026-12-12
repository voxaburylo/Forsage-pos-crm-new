import { itemsToMarkArrived, itemsToMarkOrdered, markOrdered } from './orderBulkOrdered'

/**
 * 12.12.2026 (власник, знімок картки №50: «є одна кнопка, я так розумію вона на всю накладну, але вона не працює»).
 *
 * Вибір стану вгорі картки («Замовлено», «Прибуло») міняв лише стан самого замовлення, а позиції лишав «Очікує».
 * Каса ж виводить стан замовлення з позицій (orderItemReadiness.ts), тож усе виглядало так, ніби кнопка нічого не
 * зробила, і кожну позицію доводилось відмічати окремо.
 * Тепер «Замовлено» відмічає «замовлено» всі позиції під замовлення, а «Прибуло» — «приїхало» всі замовлені — тими
 * самими діями, що й масові дії списку (orderBulkOrdered.ts). Коли таких позицій немає, стан міняється як і раніше.
 */
type StatusOrder = Parameters<typeof itemsToMarkOrdered>[0][number]

export interface OrderItemsStatusApi {
  updateItemStatus: (orderId: string, itemId: string, status: 'ordered') => Promise<unknown>
  bulkArrival: (itemIds: string[]) => Promise<unknown>
}

/** null — позицій для цього стану немає, міняємо стан замовлення звичайним шляхом. */
export async function applyStatusToItems(order: StatusOrder, status: string, api: OrderItemsStatusApi): Promise<{ ok: boolean; message: string } | null> {
  if (status === 'ordered') {
    const targets = itemsToMarkOrdered([order])
    if (!targets.length) return null
    const result = await markOrdered(targets, (orderId, itemId) => api.updateItemStatus(orderId, itemId, 'ordered'))
    return result.failed
      ? { ok: false, message: `Відмічено ${result.updated}, не вдалося ${result.failed} — спробуйте ще раз` }
      : { ok: true, message: `Замовлено постачальнику: ${result.updated} поз.` }
  }
  if (status === 'arrived') {
    const targets = itemsToMarkArrived([order])
    if (!targets.length) return null
    await api.bulkArrival(targets.map(target => target.itemId))
    return { ok: true, message: `Приїхало: ${targets.length} поз.` }
  }
  return null
}
