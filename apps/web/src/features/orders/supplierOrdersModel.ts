/**
 * «Замовити постачальникам» (план замовлень, пакет 7; слово власника 29.11.2026: «замовлення треба сортувати по
 * постачальниках, щоб я знав, у кого що замовляти, і щоб зручно було відправляти замовлення»).
 *
 * Один список на постачальника з двох джерел:
 *  - що замовили клієнти (позиції відкритих замовлень, ще не замовлені) — supplierLines каси;
 *  - що закінчується на складі (продажі за 30/90 днів, мінімальний залишок) — restockNeeds каси.
 * Той самий товар у постачальника — один рядок: «клієнтам N + на склад M». Кількість можна виправити (0 — не замовляти).
 * Постачальник рядка: вказаний у позиції замовлення → від кого товар приходив востаннє (позначка «за останнім приходом»)
 * → «Постачальника не вказано» (його можна вибрати тут же). Цін і закупки в листі постачальнику немає.
 */
import type { RestockRow } from '@/features/autoPurchase/restockModel'

export interface ClientLine {
  item_id: string; order_id: string; order_number: number; name: string; sku: string | null; qty: number
  supplier_id: string | null; supplier_name: string | null; customer_name: string | null
  product_id?: string | null; last_supplier_id?: string | null; last_supplier_name?: string | null
}
export interface OrderRef { item_id: string; order_id: string; order_number: number; customer_name: string | null; qty: number }
export interface SupplierRow {
  key: string; product_id: string | null; sku: string | null; name: string
  client_qty: number; stock_qty: number; qty_on_hand: number | null; sold_30: number | null
  refs: OrderRef[]; guessed: boolean
}
export interface SupplierBucket { key: string; supplier_id: string | null; title: string; rows: SupplierRow[] }

export const NO_SUPPLIER_KEY = 'none'
export const NO_SUPPLIER_LABEL = 'Постачальника не вказано'

const code = (sku: string | null | undefined) => (sku ?? '').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')
const rowKey = (productId: string | null | undefined, sku: string | null | undefined, name: string) =>
  productId ? 'p:' + productId : code(sku) ? 's:' + code(sku) : 'n:' + name.trim().toLowerCase()
const round = (value: number) => Math.round(value * 1000) / 1000

/**
 * Розкласти все по постачальниках. overrides — постачальник, якого людина вибрала для рядка без постачальника
 * (ключ рядка → id постачальника); names — назви постачальників для вибраних id.
 */
export function buildSupplierBuckets(
  clientLines: readonly ClientLine[], restock: readonly RestockRow[],
  overrides: ReadonlyMap<string, string> = new Map(), names: ReadonlyMap<string, string> = new Map(),
): SupplierBucket[] {
  const buckets = new Map<string, SupplierBucket>()
  const place = (supplierId: string | null, supplierName: string | null, key: string, make: () => SupplierRow): SupplierRow => {
    const chosen = !supplierId ? overrides.get(key) ?? null : null
    const id = supplierId ?? chosen
    const bucketKey = id ?? NO_SUPPLIER_KEY
    const bucket = buckets.get(bucketKey) ?? { key: bucketKey, supplier_id: id, title: (id ? (supplierName?.trim() || names.get(id)) : null) || (id ? 'Постачальник' : NO_SUPPLIER_LABEL), rows: [] }
    buckets.set(bucketKey, bucket)
    let row = bucket.rows.find(item => item.key === key)
    if (!row) { row = make(); bucket.rows.push(row) }
    return row
  }
  for (const line of clientLines) {
    const own = line.supplier_id ?? null
    const guess = own ? null : line.last_supplier_id ?? null
    const key = rowKey(line.product_id, line.sku, line.name)
    const row = place(own ?? guess, own ? line.supplier_name : guess ? line.last_supplier_name ?? null : null, key, () => ({
      key, product_id: line.product_id ?? null, sku: line.sku, name: line.name, client_qty: 0, stock_qty: 0, qty_on_hand: null, sold_30: null, refs: [], guessed: Boolean(!own && guess),
    }))
    row.client_qty = round(row.client_qty + (Number(line.qty) || 0))
    row.refs.push({ item_id: line.item_id, order_id: line.order_id, order_number: line.order_number, customer_name: line.customer_name, qty: Number(line.qty) || 0 })
  }
  for (const item of restock) {
    const key = rowKey(item.product_id, item.sku, item.name)
    const row = place(item.supplier_id, item.supplier_name, key, () => ({
      key, product_id: item.product_id, sku: item.sku, name: item.name, client_qty: 0, stock_qty: 0, qty_on_hand: null, sold_30: null, refs: [], guessed: false,
    }))
    row.stock_qty = round(row.stock_qty + item.suggest_qty)
    row.qty_on_hand = item.qty_on_hand
    row.sold_30 = item.sold_30
  }
  for (const bucket of buckets.values()) bucket.rows.sort((a, b) => Number(b.client_qty > 0) - Number(a.client_qty > 0) || a.name.localeCompare(b.name, 'uk'))
  return [...buckets.values()].sort((a, b) => Number(a.key === NO_SUPPLIER_KEY) - Number(b.key === NO_SUPPLIER_KEY) || a.title.localeCompare(b.title, 'uk'))
}

/**
 * 05.12.2026 (пакет 170, рекомендація 3): спершу постачальники, у яких є замовлення клієнтів (це треба замовити сьогодні),
 * решта — лише поповнення складу — згорнуті одним рядком «Поповнення складу». Було ~30 постачальників по 4 кнопки.
 */
export function splitByClientOrders(buckets: readonly SupplierBucket[]): { clients: SupplierBucket[]; stockOnly: SupplierBucket[] } {
  const hasClients = (bucket: SupplierBucket) => bucket.rows.some(row => row.client_qty > 0)
  return { clients: buckets.filter(hasClients), stockOnly: buckets.filter(bucket => !hasClients(bucket)) }
}

/** Скільки замовити за замовчуванням: клієнтам + на склад. */
export const defaultQty = (row: SupplierRow) => round(row.client_qty + row.stock_qty)

/** Кількість, яку людина бачить у полі: виправлена або запропонована. */
export const pickedQty = (row: SupplierRow, edits: ReadonlyMap<string, number>) => edits.get(row.key) ?? defaultQty(row)

/** Кількість із поля: ≥ 0, кома як крапка; сміття — 0 (рядок не йде в лист). */
export function readQty(text: string): number {
  const value = Number(text.trim().replace(',', '.'))
  return Number.isFinite(value) && value > 0 && value <= 100_000 ? round(value) : 0
}

const show = (value: number) => Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)))

export interface LetterLine { n: number; sku: string; name: string; qty: number }
/** Рядки листа постачальнику: лише кількість > 0. Без цін, клієнтів і телефонів. */
export function letterLines(bucket: Pick<SupplierBucket, 'rows'>, edits: ReadonlyMap<string, number>): LetterLine[] {
  return bucket.rows.map(row => ({ row, qty: pickedQty(row, edits) })).filter(item => item.qty > 0)
    .map((item, index) => ({ n: index + 1, sku: item.row.sku?.trim() ?? '', name: item.row.name.trim(), qty: item.qty }))
}

export function letterText(bucket: Pick<SupplierBucket, 'rows'>, edits: ReadonlyMap<string, number>, shopName = 'Форсаж'): string {
  const lines = letterLines(bucket, edits)
  return lines.length ? [`Замовлення від ${shopName}:`, ...lines.map(line => `${line.n}. ${line.sku ? line.sku + ' — ' : ''}${line.name} × ${show(line.qty)}`)].join('\n') : ''
}

export function letterSheetRows(bucket: Pick<SupplierBucket, 'rows'>, edits: ReadonlyMap<string, number>): Array<Record<string, string | number>> {
  return letterLines(bucket, edits).map(line => ({ '№': line.n, 'Артикул': line.sku, 'Назва': line.name, 'Кількість': line.qty }))
}

const esc = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const day = (now: Date) => `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`

/** Аркуш для друку чи збереження в PDF (вікно друку → «Зберегти як PDF»). */
export function letterHtml(bucket: Pick<SupplierBucket, 'rows' | 'title'>, edits: ReadonlyMap<string, number>, shopName = 'Форсаж', now = new Date()): string {
  const lines = letterLines(bucket, edits)
  const body = lines.map(line => `<tr><td class="c">${line.n}</td><td>${esc(line.sku)}</td><td>${esc(line.name)}</td><td class="c">${show(line.qty)}</td></tr>`).join('')
  return `<html><head><meta charset="utf-8"><title>Замовлення ${esc(bucket.title)} ${day(now)}</title><style>
    body { font-family: Arial, sans-serif; font-size: 12px; margin: 16px; color: #000; }
    h1 { font-size: 16px; margin: 0 0 4px; } p { margin: 0 0 10px; color: #333; }
    table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #000; padding: 4px 6px; vertical-align: top; }
    th { background: #f0f0f0; font-size: 11px; } .c { text-align: center; white-space: nowrap; }
    @media print { body { -webkit-print-color-adjust: exact; } }
  </style></head><body><h1>Замовлення від ${esc(shopName)}</h1><p>Постачальник: <b>${esc(bucket.title)}</b> · ${day(now)} · позицій: ${lines.length}</p>
  <table><thead><tr><th class="c">№</th><th>Артикул</th><th>Назва</th><th class="c">Кількість</th></tr></thead><tbody>${body}</tbody></table></body></html>`
}

/** «Замовлення-Vitol-29.11.2026» без знаків, недопустимих в іменах файлів. */
export function letterFileName(title: string, extension: 'xlsx', now = new Date()): string {
  const safe = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'постачальник'
  return `Замовлення-${safe}-${day(now)}.${extension}`
}

/** Позиції замовлень клієнтів у листі (кількість > 0) — їх «Відмітити замовленим» переводить у стан «замовлено». */
export function orderedItemIds(bucket: Pick<SupplierBucket, 'rows'>, edits: ReadonlyMap<string, number>): string[] {
  // 22.12.2026 (QA Є5): коли кількість у листі зменшили, замовленими стають лише ті позиції клієнтів, яким її вистачає
  // (найстаріші першими). Раніше 2 шт у листі відмічали обидва замовлення на 2 + 1 шт.
  return bucket.rows.flatMap(row => {
    let left = pickedQty(row, edits)
    const ids: string[] = []
    for (const ref of row.refs) {
      if (left <= 0 || ref.qty > left) continue
      ids.push(ref.item_id)
      left -= ref.qty
    }
    return ids
  })
}
