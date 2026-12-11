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
