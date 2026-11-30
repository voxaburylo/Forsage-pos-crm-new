import { itemReadyToHandOver } from './orderReadiness'

/**
 * 30.11.2026 (план замовлень, пакет А): що з замовленням зараз — словами, з його позицій.
 *
 * Було: у списку й у картці стояв лише збережений стан («Нове», «Замовлено»). Замовлення, де одна деталь уже
 * приїхала, а друга їде, нічим не відрізнялось від щойно створеного. Тепер підпис рахується з позицій:
 * «Замовити постачальнику», «Замовлено 1 з 2», «Прибуло 1 з 2», «Прибуло — подзвонити», «До видачі».
 * Стани, які ставить людина («Повідомлено», «Не відповів», «В роботі»), і закриті замовлення лишаються як були (null).
 */
export type StageColor = 'gray' | 'yellow' | 'green' | 'blue' | 'orange'
export interface OrderStage { label: string; color: StageColor; hint: string }
type StageItem = { item_status?: string | null; source_type?: string | null }

const COMPUTED_STATUSES = new Set(['new', 'in_progress', 'ordered', 'ready'])

export function orderStage(order: { status: string; items?: readonly StageItem[] }): OrderStage | null {
  const status = String(order.status)
  if (!COMPUTED_STATUSES.has(status)) return null
  const active = (order.items ?? []).filter(item => !['canceled', 'returned', 'handed'].includes(String(item.item_status ?? '')))
  if (active.length === 0) return null
  const arrived = active.filter(item => item.item_status === 'arrived').length
  const waiting = active.filter(item => !itemReadyToHandOver(item, status))
  if (waiting.length === 0) {
    return arrived > 0
      ? { label: 'Прибуло — подзвонити', color: 'green', hint: 'Усі позиції готові: повідомте клієнта й видавайте' }
      : { label: 'До видачі', color: 'green', hint: 'Усе на складі й заброньоване — можна видавати' }
  }
  const ordered = waiting.filter(item => item.item_status === 'ordered').length
  const toOrder = waiting.length - ordered
  // Скільки деталей мало приїхати від постачальника: ті, що вже приїхали, і ті, на які ще чекаємо.
  const expected = arrived + waiting.length
  if (arrived > 0) {
    return { label: `Прибуло ${arrived} з ${expected}`, color: 'blue',
      hint: toOrder > 0 ? `Частина приїхала; ще не замовлено: ${toOrder}` : `Частина приїхала; їде від постачальника: ${ordered}` }
  }
  if (status === 'in_progress') return null
  if (toOrder === 0) return { label: 'Замовлено — чекаємо', color: 'yellow', hint: 'Усе замовлено в постачальника — очікуємо надходження' }
  if (ordered > 0) return { label: `Замовлено ${ordered} з ${expected}`, color: 'yellow', hint: `Ще не замовлено в постачальника: ${toOrder}` }
  return { label: 'Замовити постачальнику', color: 'orange', hint: `Позицій під замовлення: ${toOrder} — їх ще не замовили` }
}

/** Підпис стану для списку й картки: спершу з позицій, інакше — збережений стан. */
export function orderStageOr<T extends { label: string; color: string; hint?: string }>(order: { status: string; items?: readonly StageItem[] }, fallback: T): { label: string; color: T['color'] | StageColor; hint?: string } {
  return orderStage(order) ?? fallback
}
