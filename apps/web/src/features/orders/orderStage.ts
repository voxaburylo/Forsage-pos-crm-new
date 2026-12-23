import { itemReadyToHandOver } from './orderReadiness'

/**
 * 30.11.2026 (план замовлень, пакет А): що з замовленням зараз — словами, з його позицій.
 *
 * Було: у списку й у картці стояв лише збережений стан («Нове», «Замовлено»). Замовлення, де одна деталь уже
 * приїхала, а друга їде, нічим не відрізнялось від щойно створеного. Тепер підпис рахується з позицій:
 * «Замовити постачальнику», «Замовлено 1 з 2», «Приїхало 1 з 2», «Приїхало — подзвонити», «До видачі».
 * Стани, які ставить людина («Повідомлено», «Не відповів», «В роботі»), і закриті замовлення лишаються як були (null).
 */
export type StageColor = 'gray' | 'yellow' | 'green' | 'blue' | 'orange'
export interface OrderStage { label: string; color: StageColor; hint: string }
type StageItem = { item_status?: string | null; source_type?: string | null; item_type?: string | null; product_id?: string | null }

/**
 * 05.12.2026 (огляд зручності, слово власника «Роби все»): товар зі складу, який ще не зібрали. Раніше одразу після
 * «Оформити» замовлення вже було «До видачі», хоча на столі ще нічого не лежало. Після збірки складська позиція має
 * стан «прибуло» — на екрані це «Зібрано», а не «Приїхало» / «Приїхало — подзвонити» (то слова для постачальника).
 */
const isStockGoods = (item: StageItem) => item.source_type === 'warehouse' && item.item_type !== 'service'
export const isUnpickedStock = (item: StageItem) => isStockGoods(item) && item.item_status === 'pending'
export const isPickedStock = (item: StageItem) => isStockGoods(item) && item.item_status === 'arrived'

const COMPUTED_STATUSES = new Set(['new', 'in_progress', 'ordered', 'ready'])

export function mixedOrderProgress(order: { status: string; items?: readonly StageItem[] }): string {
  if (!COMPUTED_STATUSES.has(order.status)) return ''
  const active = (order.items ?? []).filter(item => item.item_type !== 'service'
    && !['canceled', 'returned', 'handed'].includes(item.item_status ?? ''))
  const stock = active.filter(isStockGoods)
  const supply = active.filter(item => item.source_type === 'supplier')
  if (!stock.length || !supply.length) return ''
  return 'Зібрано зі складу ' + stock.filter(isPickedStock).length + '/' + stock.length
    + ' · Приїхало від постачальників ' + supply.filter(item => item.item_status === 'arrived').length + '/' + supply.length
}

export function orderStage(order: { status: string; items?: readonly StageItem[] }): OrderStage | null {
  const status = String(order.status)
  if (!COMPUTED_STATUSES.has(status)) return null
  const active = (order.items ?? []).filter(item => !['canceled', 'returned', 'handed'].includes(String(item.item_status ?? '')))
  if (active.length === 0) return null
  if (active.some(item => item.item_status==='arrived' && (item.product_id===null || item.product_id==='')))
    return { label: 'Звірити отримання', color: 'orange', hint: 'Підтвердьте отримання або виберіть картку з накладної.' }
  // Прибуле від постачальника; зібране зі складу рахується окремо (isPickedStock).
  const arrived = active.filter(item => item.item_status === 'arrived' && !isPickedStock(item)).length
  const waiting = active.filter(item => !itemReadyToHandOver(item, status))
  if (waiting.length === 0) {
    const unpicked = active.filter(isUnpickedStock).length
    if (unpicked > 0) {
      return { label: unpicked === active.filter(isStockGoods).length ? 'Зібрати зі складу' : `Зібрати зі складу: ${unpicked}`, color: 'yellow',
        hint: 'Товар заброньовано, але ще не зібрано — натисніть «Звірити товар»' }
    }
    if (arrived > 0) return { label: 'Приїхало — подзвонити', color: 'green', hint: 'Усі позиції готові: повідомте клієнта й видавайте' }
    return active.some(isPickedStock)
      ? { label: 'Зібрано — до видачі', color: 'green', hint: 'Товар зібрано й покладено в комірку — можна видавати' }
      : { label: 'До видачі', color: 'green', hint: 'Усе готове — можна видавати' }
  }
  const ordered = waiting.filter(item => item.item_status === 'ordered').length
  const toOrder = waiting.length - ordered
  // Скільки деталей мало приїхати від постачальника: ті, що вже приїхали, і ті, на які ще чекаємо.
  const expected = arrived + waiting.length
  if (arrived > 0) {
    return { label: `Приїхало ${arrived} з ${expected}`, color: 'blue',
      hint: toOrder > 0 ? `Частина приїхала; ще не замовлено: ${toOrder}` : `Частина приїхала; їде від постачальника: ${ordered}` }
  }
  if (status === 'in_progress') return null
  if (toOrder === 0) return { label: 'Замовлено — чекаємо', color: 'yellow', hint: 'Усе замовлено в постачальника — очікуємо надходження' }
  if (ordered > 0) return { label: `Замовлено ${ordered} з ${expected}`, color: 'yellow', hint: `Ще не замовлено в постачальника: ${toOrder}` }
  return { label: 'Замовити постачальнику', color: 'orange', hint: `Позицій під замовлення: ${toOrder} — їх ще не замовили` }
}

/**
 * 06.12.2026 (огляд зручності, «Виправляй все»): у картці поруч стояли список «До видачі» і плашка «Зібрано — до видачі» —
 * той самий стан двічі. Плашку не показуємо, коли вона закінчується тим самим словом, що вже вибране в списку.
 * «Замовлено 1 з 2» поруч із «Замовлено» лишається — там є нове (скільки).
 */
export function stageRepeatsStatus(stageLabel: string, statusLabel: string): boolean {
  const stage = stageLabel.trim().toLocaleLowerCase('uk'), status = statusLabel.trim().toLocaleLowerCase('uk')
  return status.length > 0 && (stage === status || stage.endsWith(` ${status}`) || stage.startsWith(`${status} — `))
}

/** Підпис стану для списку й картки: спершу з позицій, інакше — збережений стан. */
export function orderStageOr<T extends { label: string; color: string; hint?: string }>(order: { status: string; items?: readonly StageItem[] }, fallback: T): { label: string; color: T['color'] | StageColor; hint?: string } {
  return orderStage(order) ?? fallback
}
