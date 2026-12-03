import type { LocalDatabase } from '../db/localDatabase'

/**
 * 03.12.2026, слово власника: «обʼєднані задвоєння товарів — ціну беремо з більш свіжої [картки], кількість також;
 * усе інше потім перевіримо інвентаризацією».
 *
 * Раніше при обʼєднанні облікові залишки складались, а ціна була більша з карток. Тепер ціна продажу, закупівельна
 * ціна й кількість — з ОДНІЄЇ, свіжішої картки. Свіжіша — та, з якою останньою щось відбувалось на складі
 * (прихід, продаж, повернення, ревізія, списання; попередні обʼєднання не рахуються). Якщо руху немає в жодної —
 * новіша за датою створення. Однаково — головна картка (та, що лишається).
 * Залишок інших карток не додається: різницю власник перевіряє ревізією.
 */
export interface FreshnessCard { id: string; created_at?: string | null; last_moved_at?: string | null }

const time = (value: string | null | undefined) => { const at = Date.parse(String(value ?? '')); return Number.isFinite(at) ? at : -Infinity }

/** Свіжіша картка; cards[0] — головна, вона перемагає за однакових дат. */
export function freshestCard<T extends FreshnessCard>(cards: readonly T[]): T {
  if (!cards.length) throw new Error('Немає карток для обʼєднання')
  return cards.reduce((best, card) => {
    // Порівняння, а не різниця: у двох карток без руху обидві дати — -Infinity, і різниця дала б NaN.
    const moved = time(card.last_moved_at), bestMoved = time(best.last_moved_at)
    if (moved !== bestMoved) return moved > bestMoved ? card : best
    return time(card.created_at) > time(best.created_at) ? card : best
  })
}

/**
 * Картка, з якої береться ціна: свіжіша з тих, де ціна продажу вказана. Порожня (0) ціна — це не ціна:
 * нова картка без ціни не повинна обнулити ціну товару. Якщо ціни немає ніде — просто свіжіша.
 */
export function freshestPricedCard<T extends FreshnessCard & { retail_price?: unknown }>(cards: readonly T[]): T {
  const priced = cards.filter(card => Number(card.retail_price) > 0)
  return freshestCard(priced.length ? priced : cards)
}

/** Коли востаннє рухався залишок кожної картки (без рухів від попередніх обʼєднань). Лише читання. */
export function lastStockMoves(db: Pick<LocalDatabase, 'prepare'>, tenantId: string, ids: readonly string[]): Map<string, string> {
  const result = new Map<string, string>()
  for (let start = 0; start < ids.length; start += 400) {
    const part = ids.slice(start, start + 400)
    const rows = db.prepare(`SELECT product_id, MAX(created_at) AS at FROM inventory_movements
      WHERE tenant_id=? AND product_id IN (${part.map(() => '?').join(',')}) AND deleted_at IS NULL AND source_type<>'product_merge'
      GROUP BY product_id`).all(tenantId, ...part) as Array<{ product_id: string; at: string | null }>
    for (const row of rows) if (row.at) result.set(row.product_id, row.at)
  }
  return result
}

/** Дата для людини: «02.12.2026» або «руху не було». */
export function freshnessLabel(card: FreshnessCard): string {
  const at = time(card.last_moved_at)
  if (!Number.isFinite(at)) return 'руху на складі не було'
  const date = new Date(at)
  return 'останній рух ' + [date.getDate(), date.getMonth() + 1].map(part => String(part).padStart(2, '0')).join('.') + '.' + date.getFullYear()
}
