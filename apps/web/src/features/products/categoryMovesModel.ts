/**
 * «Товари → Файли → Категорії з файлу» (03.12.2026, власник: «наш ШІ розклав по категоріях не все правильно, категорії
 * задвоєні — автомагнітоли по-російськи й по-українськи; розподіли все сам правильно по категоріях» → «Так»).
 *
 * Імпорт товарів для цього не годиться: він вимагає кількість і ціну в кожному рядку й робить прихідну накладну (міг би
 * зсунути залишки). Тут — лише категорія: таблиця «ID товару → Категорія» перетворюється на групи для масової зміни
 * (той самий пакет 'bulk', що й «✏️ Редагувати»), яка залишок і ціни не чіпає.
 */
export interface CategoryMoveRow { id: string; sku: string; name: string; category: string }
export interface CategoryRef { id: string; name: string }
export interface KnownProduct { id: string; category_id: string | null }

const norm = (value: unknown) => String(value ?? '').trim()
const key = (value: string) => value.trim().toLocaleLowerCase('uk-UA').replace(/\s+/g, ' ')
/** «(лишити)», «(без категорії)» і порожнє — не переносити. */
const SKIP = /^\(.*\)$/

/** Рядки таблиці (перший — заголовки). Потрібні колонки «ID» і «Стане» (або «Категорія»); «Артикул» і «Назва» — для людини. */
export function readCategoryMoves(table: readonly (readonly unknown[])[]): { rows: CategoryMoveRow[]; error: string | null } {
  if (!table.length) return { rows: [], error: 'Порожній файл' }
  const head = table[0].map(cell => key(norm(cell)))
  const idCol = head.findIndex(cell => cell === 'id' || cell === 'ід')
  const catCol = head.findIndex(cell => cell === 'стане' || cell === 'категорія' || cell === 'нова категорія')
  if (idCol < 0 || catCol < 0) return { rows: [], error: 'У файлі потрібні колонки «ID» і «Стане» (або «Категорія»).' }
  const skuCol = head.indexOf('артикул'), nameCol = head.indexOf('назва')
  const rows: CategoryMoveRow[] = []
  for (const line of table.slice(1)) {
    const id = norm(line[idCol]), category = norm(line[catCol])
    if (!id || !category || SKIP.test(category)) continue
    rows.push({ id, sku: skuCol >= 0 ? norm(line[skuCol]) : '', name: nameCol >= 0 ? norm(line[nameCol]) : '', category })
  }
  return { rows, error: rows.length ? null : 'У файлі немає рядків для перенесення' }
}

export interface CategoryMovePlan {
  groups: Array<{ categoryId: string; category: string; productIds: string[] }>
  /** Уже в цій категорії — нічого не робимо. */
  unchanged: number
  /** Товару з таким ID немає серед діючих карток (видалений, об’єднаний). */
  missing: CategoryMoveRow[]
  /** Такої категорії в програмі немає (нову не створюємо мовчки). */
  unknownCategories: string[]
}

export function planCategoryMoves(rows: readonly CategoryMoveRow[], categories: readonly CategoryRef[], products: readonly KnownProduct[]): CategoryMovePlan {
  const byName = new Map(categories.map(category => [key(category.name), category]))
  const current = new Map(products.map(product => [product.id, product.category_id]))
  const groups = new Map<string, { categoryId: string; category: string; productIds: string[] }>()
  const missing: CategoryMoveRow[] = [], unknown = new Set<string>()
  let unchanged = 0
  const seen = new Set<string>()
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const target = byName.get(key(row.category))
    if (!target) { unknown.add(row.category); continue }
    if (!current.has(row.id)) { missing.push(row); continue }
    if (current.get(row.id) === target.id) { unchanged += 1; continue }
    const group = groups.get(target.id) ?? { categoryId: target.id, category: target.name, productIds: [] }
    group.productIds.push(row.id)
    groups.set(target.id, group)
  }
  return { groups: [...groups.values()].sort((a, b) => b.productIds.length - a.productIds.length), unchanged, missing, unknownCategories: [...unknown] }
}

/** Пачки до 500 карток — щоб одна операція не була завеликою. */
export function chunks<T>(items: readonly T[], size = 500): T[][] {
  const out: T[][] = []
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size))
  return out
}
