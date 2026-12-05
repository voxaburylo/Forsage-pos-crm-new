import { looksLikeArticle } from './SupplierOfferSuggestions'
import { articleQuery, brandMatches } from './articleQuery'
import { gluedNumber, isArticleQuery } from './orderArticleLookup'
import { codeKey } from './orderAvailabilityModel'
import type { OrderSearchRow } from './orderSearchRows'

/**
 * Пошук у бланку замовлення за номером показує сам товар, а не все схоже (05.12.2026, слово власника: «занадто багато
 * інформації, перевантажено, підтягується за фільтром навіть ліхтарик… якщо я вбив каталожний номер ман-фільтра, то
 * саме він і підтягується»).
 *
 * Було: за «W67» таблиця показувала 38 рядків — W67/1, W67/2, велосипедний ліхтарик W676, аналоги інших виробників.
 * Тепер: коли запит — номер і товар із САМЕ таким номером знайдено (у нас або в постачальника), показуємо лише його;
 * решта — за кнопкою «Показати схожі й аналоги». Номера ніде немає — як і раніше, повний перелік.
 * Правила — тут, без екрана, щоб їх перевіряли тести.
 */
export interface SearchFocus {
  rows: OrderSearchRow[]
  /** Скільки рядків сховано за кнопкою «Показати схожі й аналоги». */
  hidden: number
  /** Показано лише сам товар за номером. */
  focused: boolean
  /** Постачальники ще не відповіли, а свого товару з таким номером немає: зачекати, а не показувати чуже. */
  waiting: boolean
}

/** Скільки чекаємо відповідь постачальників, перш ніж показати повний перелік (інтернет буває повільний). */
export const FOCUS_WAIT_MS = 2500

/** Чи несе рядок саме цей номер: в артикулі, штрихкоді або окремим словом у назві нашої картки («… MANN W67»). */
function carries(row: OrderSearchRow, needle: string): boolean {
  if (codeKey(row.code) === needle) return true
  const product = row.kind === 'ours' ? row.ours?.product : null
  if (!product) return false
  if (codeKey(product.sku) === needle || codeKey(product.barcode) === needle) return true
  return product.name.split(/\s+/).some(word => { const key = codeKey(word); return key === needle || gluedNumber(key, needle) })
}

/** Чи той самий виробник, що його назвали в запиті («ман W79» → MANN-FILTER): у бренді рядка або словом у назві. */
function sameMaker(row: OrderSearchRow, brands: readonly string[]): boolean {
  if (brandMatches(row.brand, brands)) return true
  return row.name.split(/\s+/).some(word => codeKey(word).length >= 3 && brandMatches(word, brands))
}

/**
 * Рядки з саме тим номером, який шукали. Запит може дати кілька можливих номерів («ман W79» → «МАНW79», «W79»):
 * беремо перший, за яким щось знайдено. Назвали виробника — лишаємо його, якщо такий серед знайдених є.
 */
export function exactSearchRows(query: string, rows: readonly OrderSearchRow[]): OrderSearchRow[] {
  const { needles, brands } = articleQuery(query)
  for (const needle of needles) {
    const found = rows.filter(row => carries(row, needle))
    if (!found.length) continue
    const named = brands.length ? found.filter(row => sameMaker(row, brands)) : []
    return named.length ? named : found
  }
  return []
}

export function focusSearchRows(input: { query: string; rows: readonly OrderSearchRow[]; expanded: boolean; waiting: boolean }): SearchFocus {
  const all = [...input.rows]
  if (input.expanded || !isArticleQuery(input.query, looksLikeArticle)) return { rows: all, hidden: 0, focused: false, waiting: false }
  const exact = exactSearchRows(input.query, all)
  if (exact.length) return { rows: exact, hidden: all.length - exact.length, focused: true, waiting: false }
  // Свого товару з таким номером немає. Постачальники ще думають — чекаємо їх, щоб Enter не додав схожий чужий товар.
  if (input.waiting) return { rows: [], hidden: all.length, focused: true, waiting: true }
  return { rows: all, hidden: 0, focused: false, waiting: false }
}

/** Коротко, де товар є: «у нас 3 шт», «Омега, GPL» — для стислого рядка (склад вибирають уже в рядку замовлення). */
export function focusPlaces(row: OrderSearchRow): { ours: string; oursHas: boolean; suppliers: string } {
  const has = row.oursQty > 0 || row.service
  const qty = Number.isInteger(row.oursQty) ? String(row.oursQty) : row.oursQty.toFixed(2)
  const ours = !row.ours ? '' : row.service ? 'послуга' : has ? `у нас ${qty} ${row.ours.product?.unit ?? 'шт'}` : 'у нас немає'
  const suppliers = [...new Set(row.offers.filter(offer => offer.total_qty > 0).map(offer => offer.supplier))].sort((a, b) => a.localeCompare(b, 'uk')).join(', ')
  return { ours, oursHas: has, suppliers }
}
