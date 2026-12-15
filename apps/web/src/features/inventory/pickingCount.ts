import type { EnrichedCustomerOrder, EnrichedOrderItem } from './pickingApi'
import { isPickLine } from './pickLine'

/**
 * Збірка одного замовлення сканером (30.11.2026, слово власника: «мені все подобається з цього списку»).
 *
 * Було: поле сканера порівнювало код лише з АРТИКУЛОМ позиції. Сканер же читає штрихкод з упаковки — він з артикулом
 * майже ніколи не збігається, тож виходило «товар не знайдено», і збирали кнопками. І один скан відмічав усю позицію,
 * навіть коли треба 4 штуки, а взяли одну.
 * Стало: код звіряється і зі штрихкодами картки (основним і додатковими — через знайдені картки), і з артикулом;
 * кожен скан — одна штука; позиція «зібрана», коли нараховано всю кількість.
 * Нічого не вгадуємо: немає точного збігу — так і кажемо.
 */
const code = (value: unknown) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')
const picked = (item: EnrichedOrderItem) => item.item_status === 'arrived' || item.item_status === 'handed'
const matches = (item: EnrichedOrderItem, wanted: string, ids: ReadonlySet<string>, articles: ReadonlySet<string>) =>
  Boolean((item.product_id && ids.has(item.product_id)) || (item.sku && (code(item.sku) === wanted || articles.has(code(item.sku)))))

export type PickScan =
  | { kind: 'line'; item: EnrichedOrderItem }
  /** Такий товар у замовленні є, але його вже зібрано повністю. */
  | { kind: 'already'; item: EnrichedOrderItem }
  | { kind: 'unknown' }

/**
 * Якої позиції замовлення стосується відсканований код. productIds — картки, чий штрихкод або артикул ТОЧНО дорівнює
 * коду (exactScanProducts). Той самий товар двома рядками — беремо перший незібраний.
 * articleCodes (04.12.2026) — номери товарів постачальників із тим самим заводським штрихкодом (factoryBarcode.ts).
 */
export function findPickLine(items: readonly EnrichedOrderItem[], scanned: string, productIds: readonly string[], articleCodes: readonly string[] = []): PickScan {
  const wanted = code(scanned)
  if (wanted.length < 3) return { kind: 'unknown' }
  const ids = new Set(productIds)
  const articles = new Set(articleCodes.map(code).filter(Boolean))
  const lines = items.filter(item => isPickLine(item) && matches(item, wanted, ids, articles))
  const open = lines.find(item => !picked(item))
  if (open) return { kind: 'line', item: open }
  return lines.length ? { kind: 'already', item: lines[0] } : { kind: 'unknown' }
}

/** Скільки штук треба відсканувати: ціла кількість; дробова (0,5 л) — один скан. */
export function unitsToScan(qty: number): number {
  const value = Number(qty)
  return Number.isFinite(value) && value > 1 ? Math.ceil(value) : 1
}

/** Лічильник після ще одного скану цієї позиції. */
export function countAfterScan(item: EnrichedOrderItem, counted: Readonly<Record<string, number>>): { count: number; need: number; complete: boolean } {
  const need = unitsToScan(item.qty)
  const count = Math.min(need, (counted[item.id] ?? 0) + 1)
  return { count, need, complete: count >= need }
}

/** Що показати в рядку: «2 з 4» — лише коли штук більше однієї й рахунок уже почали. */
export function countLabel(item: EnrichedOrderItem, counted: Readonly<Record<string, number>>): string {
  const need = unitsToScan(item.qty), count = counted[item.id] ?? 0
  return need > 1 && count > 0 && !picked(item) ? `Відскановано ${count} з ${need}` : ''
}

type CountOrder = Pick<EnrichedCustomerOrder, 'id' | 'items'>
export type PickCounts = Record<string, number>

/** Лише неповні, ще не підтверджені рядки. Заміна товару чи кількості скидає його лічильник. */
export function partialCounts(order: CountOrder, counts: PickCounts) {
  return order.items.filter(item => isPickLine(item) && item.item_status === 'pending' &&
    Number.isSafeInteger(counts[item.id]) && counts[item.id] > 0 && counts[item.id] < item.qty)
    .map(item => [item.id, item.product_id, item.sku, item.qty, counts[item.id]] as const)
}

export function restoreCounts(order: CountOrder): PickCounts {
  const result: PickCounts = {}
  try {
    const rows = JSON.parse(sessionStorage.getItem('forsage:pick-count:' + order.id) ?? '[]')
    if (Array.isArray(rows)) for (const row of rows) {
      if (!Array.isArray(row)) continue
      const [id, product, sku, qty, count] = row
      const item = order.items.find(i => i.id === id && i.product_id === product && i.sku === sku && i.qty === qty)
      if (item && isPickLine(item) && item.item_status === 'pending' && Number.isSafeInteger(count) && count > 0 && count < qty)
        result[item.id] = count
    }
  } catch { /* Пошкоджений лічильник не підтверджує жодної позиції. */ }
  return result
}

export function saveCounts(order: CountOrder, counts: PickCounts) {
  try {
    const rows = partialCounts(order, counts)
    const key = 'forsage:pick-count:' + order.id
    if (rows.length) sessionStorage.setItem(key, JSON.stringify(rows))
    else sessionStorage.removeItem(key)
  } catch { /* Якщо сховище недоступне, поточна збірка триває в пам’яті. */ }
}
