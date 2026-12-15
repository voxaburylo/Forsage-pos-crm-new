import type { Product } from '@/types/product'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import { looksLikeArticle, type SupplierOffer, type SupplierOfferPick } from './SupplierOfferSuggestions'
import { gluedNumber, isArticleQuery } from './orderArticleLookup'
import { buildAvailability, codeKey, makerWords, queryCodeKeys, type AvailabilityOurs } from './orderAvailabilityModel'
import { bestWarehouse, compareOffers } from './orderSupplierRank'
import { availableStock } from './orderUx'

/**
 * Одна таблиця результатів пошуку в бланку замовлення (30.11.2026, план замовлень, пакет Б, п. 8).
 *
 * Було два блоки один під одним: список наших товарів (по 4 на екран, з внутрішнім кодом і «Аналоги (0)») і таблиця
 * «Де є» — причому свій товар за артикулом стояв і там, і там. Тепер один перелік рядків:
 *   1) наші картки, які знайшов пошук каси (у його порядку: точний артикул першим);
 *   2) товари постачальників за самим номером, яких у нас немає;
 *   3) аналоги за кросами (наші, яких пошук не показав, і постачальників).
 * У рядку — наш склад і склади кожного постачальника. Товар постачальника з тим самим номером, що й наша картка,
 * стає колонкою в її рядку, а не окремим рядком.
 */
export interface OrderSearchRow {
  key: string
  /** ours — наша картка з пошуку; supplier — лише в постачальника; analog — аналог за кросом. */
  kind: 'ours' | 'supplier' | 'analog'
  /** Номер виробника для показу (внутрішній код картки сюди не потрапляє). */
  code: string
  brand: string
  name: string
  /** Підпис під назвою нашої картки: внутрішній код, штрихкод, полиця. */
  detail: string
  /** exact — сам артикул, який шукали; cross — наша картка знайдена за крос-номером із запиту; analog — аналог. */
  mark: 'exact' | 'cross' | 'analog' | null
  ours: AvailabilityOurs | null
  oursQty: number
  service: boolean
  offers: SupplierOffer[]
  /** Ціна рядка: у нашої картки — наша ціна продажу; у товару постачальника — найменша серед тих, де товар є. */
  price: number | null
  /** Лише в рядку нашої картки: найменша ціна цього номера в постачальників («у постачальників від …»). */
  supplierFrom?: number | null
  inStock: boolean
}

/** Внутрішній код картки (не номер виробника): «AUTO-…» з автоматичного створення або п'ять цифр із етикетки. */
export function isInternalSku(sku: string | null | undefined): boolean {
  const text = String(sku ?? '').trim()
  return /^AUTO-/i.test(text) || /^\d{5}$/.test(text)
}

/** Артикул для рядка замовлення: службовий «AUTO-…» людині нічого не каже — у рядок не кладемо (товар знає картка). */
export function lineSku(sku: string | null | undefined): string {
  const text = String(sku ?? '').trim()
  return /^AUTO-/i.test(text) ? '' : text
}

/** Слова бренду постачальника (правило — orderAvailabilityModel.ts; тут лишилось ім'я для тих, хто його брав звідси). */
export { makerWords }

function oursRow(product: Product, needle: string, article: boolean, keys: readonly string[] = []): OrderSearchRow {
  const qty = availableStock(product)
  const internal = isInternalSku(product.sku)
  const skuKey = codeKey(product.sku)
  const exact = article && !!needle && (skuKey === needle || keys.includes(skuKey))
  const byCross = article && !exact && !!needle && codeKey(product.matched_cross_number) === needle &&
    !skuKey.includes(needle) && !codeKey(product.name).includes(needle) && !codeKey(product.barcode).includes(needle)
  // Штрихкод менеджеру з підбору не потрібен (його шукає сканер) — у рядку лише внутрішній код з етикетки й полиця.
  const detail = [internal && !/^AUTO-/i.test(product.sku) ? 'код ' + product.sku : '', product.storage_bin ? 'полиця ' + product.storage_bin : ''].filter(Boolean).join(' · ')
  const price = Number(product.retail_price) || 0
  return {
    key: 'p:' + product.id, kind: 'ours', code: internal ? '' : product.sku, brand: product.brand?.name ?? '', name: product.name, detail,
    mark: exact ? 'exact' : byCross ? 'cross' : null,
    ours: { id: product.id, name: product.name, sku: product.sku ?? null, qty, price, product },
    oursQty: qty, service: product.is_service === true, offers: [], price: price > 0 ? price : null, inStock: qty > 0 || product.is_service === true,
  }
}

function withOffers(row: OrderSearchRow, offers: SupplierOffer[]): OrderSearchRow {
  const all = [...row.offers, ...offers.filter(offer => !row.offers.some(known => known.supplier === offer.supplier && known.external_id === offer.external_id))]
  const supplierPrices = all.filter(offer => offer.total_qty > 0).map(offer => offer.retail_price).filter(price => price > 0)
  const cheapest = supplierPrices.length ? Math.min(...supplierPrices) : null
  const inStock = row.inStock || all.some(offer => offer.total_qty > 0)
  // 05.12.2026 (пакет 167; W79: у рядку стояло 320 при нашій ціні 365): у рядку нашої картки ціна — наша, бо Enter
  // додає саме картку з її ціною; найдешевший постачальник — окремим підписом.
  if (row.ours && row.ours.price > 0) return { ...row, offers: all, price: row.ours.price, supplierFrom: cheapest, inStock }
  return { ...row, offers: all, price: cheapest ?? row.price, inStock }
}

export function buildOrderSearchRows(input: { query: string; local: readonly Product[]; direct: readonly SupplierOffer[]; crosses: SupplierCrossAnswer | null }): OrderSearchRow[] {
  const needle = codeKey(input.query)
  const article = isArticleQuery(input.query, looksLikeArticle)
  // 10.12.2026: «ASH 44-13020» — номер і без слова-виробника (queryCodeKeys).
  const keys = [...new Set([needle, ...queryCodeKeys(input.query)])]
  const rows = input.local.map(product => oursRow(product, needle, article, keys))
  if (!article) return rows

  // Товар постачальника з номером нашої картки — у її рядок; решта — окремими рядками. Той самий номер в іншого
  // виробника — інший товар: бренд має збігатися з брендом картки (або, коли бренд у картці не вказано, бути в її назві).
  const byCode = new Map<string, number[]>()
  const index = (key: string, at: number) => { if (key.length >= 3) byCode.set(key, [...(byCode.get(key) ?? []), at]) }
  rows.forEach((row, at) => {
    index(codeKey(row.code), at)
    // 05.12.2026: у більшості карток в артикулі — внутрішній код, а номер виробника стоїть словом у назві («… MANN W67»).
    // Така картка — той самий товар, що й у постачальника: його склади йдуть у її рядок, а не окремим рядком поруч.
    if (!row.code) for (const code of keys) {
      if (row.name.split(/\s+/).some(word => { const key = codeKey(word); return key === code || gluedNumber(key, code) })) index(code, at)
    }
  })
  const sameMaker = (row: OrderSearchRow, offer: SupplierOffer) => {
    const words = makerWords(offer.brand)
    if (!words.length) return true
    const mine = codeKey(row.brand) || codeKey(row.name)
    return words.some(word => mine.includes(word))
  }
  const loose: SupplierOffer[] = []
  for (const offer of input.direct) {
    const at = (byCode.get(codeKey(offer.number)) ?? []).find(candidate => sameMaker(rows[candidate], offer))
    if (at === undefined) loose.push(offer)
    else rows[at] = withOffers(rows[at], [offer])
  }

  // Аналог, чия наша картка вже є серед рядків, не дублюємо: його склади постачальників додаємо до того рядка.
  const localIndex = new Map(rows.map((row, index) => [row.ours!.id, index]))
  const crosses = (input.crosses?.crosses ?? []).flatMap(cross => {
    const known = cross.ours.find(item => localIndex.has(item.id))
    if (!known) return [cross]
    const at = localIndex.get(known.id)!
    const extra = buildAvailability({ query: input.query, direct: [], local: [], crosses: { ...input.crosses!, crosses: [{ ...cross, ours: [] }] } })[0]
    if (extra?.offers.length) rows[at] = withOffers(rows[at], extra.offers)
    if (!rows[at].mark) rows[at] = { ...rows[at], mark: 'analog' }
    return []
  })

  const rest = buildAvailability({ query: input.query, direct: loose, local: [], crosses: input.crosses ? { ...input.crosses, crosses } : null })
  for (const row of rest) {
    const ours = row.ours.find(item => item.qty > 0) ?? row.ours[0] ?? null
    // Порожній номер або «0» у кросах постачальника не ідентифікує аналог.
    if (!ours && !row.isQuery && /^0*$/.test(codeKey(row.code))) continue
    rows.push({
      key: row.key, kind: row.isQuery ? 'supplier' : 'analog', code: row.code, brand: row.brand, name: row.name, detail: '',
      mark: row.isQuery ? 'exact' : 'analog', ours, oursQty: row.oursQty, service: false, offers: row.offers, price: row.price, inStock: row.inStock,
    })
  }
  return rows
}

/** Постачальники, що є в рядках, — колонки таблиці (Омега, GPL…), за абеткою. */
export function searchSupplierColumns(rows: readonly OrderSearchRow[]): string[] {
  return [...new Set(rows.flatMap(row => row.offers.filter(offer => offer.total_qty > 0).map(offer => offer.supplier)))].sort((a, b) => a.localeCompare(b, 'uk'))
}

export type OrderSearchPick = { kind: 'ours'; ours: AvailabilityOurs } | { kind: 'offer'; pick: SupplierOfferPick }

/**
 * Головна дія рядка (Enter і перша кнопка): наша картка, якщо вона є (без залишку — піде «під замовлення»),
 * інакше — найдешевший постачальник (04.12.2026, слово власника: «ціна в пріоритеті менша»; за рівної ціни — Омега),
 * у нього — склад, де товару більше. `oursOnly` — заміна товару в рядку: лише наші картки.
 */
export function primaryPick(row: OrderSearchRow, oursOnly = false): OrderSearchPick | null {
  if (row.ours && (row.kind === 'ours' || row.oursQty > 0)) return { kind: 'ours', ours: row.ours }
  if (oursOnly) return null
  // 05.12.2026 (пакет 167): за рівної ціни — Омега, склад — де товару більше; строк не вирішує (orderSupplierRank.ts).
  for (const offer of [...row.offers].filter(item => item.total_qty > 0).sort(compareOffers)) {
    const warehouse = bestWarehouse(offer)
    if (warehouse) return { kind: 'offer', pick: { offer, warehouse } }
  }
  return row.ours ? { kind: 'ours', ours: row.ours } : null
}
