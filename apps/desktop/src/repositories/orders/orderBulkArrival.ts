import { assertPickingVersion, type PickOrder } from './orderPicking'

/**
 * Масове «Приїхало» (11.12.2026, перевірка вкладки «Замовлення», помилка 7).
 *
 * Було: каса ставила «прибуло» кожній переданій позиції, не дивлячись на її стан. Якщо, поки список був відкритий,
 * позицію вже видали, скасували чи повернули (інший ПК, каса), вона знову ставала «прибуло»; а одна позиція закритого
 * замовлення зривала все приймання. Тепер приїхати може лише те, що чекає чи замовлене, у ще не закритому замовленні;
 * решту пропускаємо — так само, як масове «Замовлено постачальнику» пропускає вже замовлене.
 */
export interface BulkArrivalRow { id: string; order_id: string; item_status: string; order_status: string }

const CAN_ARRIVE = new Set(['pending', 'ordered'])
const CLOSED_ORDER = new Set(['completed', 'canceled', 'archived'])

export function rowsThatCanArrive<T extends BulkArrivalRow>(rows: readonly T[]): T[] {
  return rows.filter(row => CAN_ARRIVE.has(String(row.item_status)) && !CLOSED_ORDER.has(String(row.order_status)))
}

export interface ArrivalSnapshot { order_id: string; expected_updated_at: string }

/** Загальне «Приїхало» в одному замовленні. Усі вибрані рядки перевіряємо до першої зміни. */
export function checkedSupplierRows(order: PickOrder & { id:string },
  ids: string[], expected: ArrivalSnapshot) {
  if (!order || order.id !== expected?.order_id) throw Error('Замовлення не знайдено.')
  assertPickingVersion(order, expected.expected_updated_at)
  const selected = new Set(ids)
  const rows = order.items.filter(item => selected.has(item.id))
  if (!rows.length || selected.size !== ids.length || rows.length !== selected.size || rows.some(item =>
    item.item_status !== 'ordered' || item.source_type !== 'supplier' || item.item_type === 'service'))
    throw Error('Звірте замовлені позиції постачальника. Нічого не відмічено.')
  return rows
}
