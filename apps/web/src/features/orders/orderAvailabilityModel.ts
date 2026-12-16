import { kopecksToHryvnia } from '@/types/product'
import type { Product } from '@/types/product'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import { expectedDate, type SupplierOffer, type SupplierOfferPick } from './SupplierOfferSuggestions'
import { articleQuery } from './articleQuery'

/**
 * 30.11.2026, власник: «вбив артикул — і нам показують, на якому складі є товар: на нашому, на Омезі чи на GPL, назва
 * товару — щоб менеджеру з підбору запчастин було зручно й швидко». Замість трьох окремих блоків (наші, «у
 * постачальників», кнопки аналогів) — одна таблиця «Де є»: першим сам артикул, далі аналоги за кросами; у кожному
 * рядку — наш склад і склади кожного постачальника з кількістю й строком.
 */
export interface AvailabilityOurs { id: string; name: string; sku: string | null; qty: number; price: number; product?: Product }
export interface AvailabilityRow {
  key: string; code: string; brand: string; name: string
  /** Сам артикул, який шукали (не аналог). */
  isQuery: boolean
  ours: AvailabilityOurs[]; oursQty: number
  /** Товари постачальників цього номера: Омега, GPL… — кожен зі своїми складами. */
  offers: SupplierOffer[]
  /** Найкоротший строк серед складів постачальників, де є товар (null — строку не дали). */
  days: number | null
  /** Найменша ціна продажу: наша чи постачальника. */
  price: number | null
  inStock: boolean
}

/** Той самий ключ номера, що й на сервері (supplierApiService.code): великі літери й цифри без пробілів і знаків. */
export const codeKey = (value: unknown) => String(value ?? '').normalize('NFKC').toLocaleUpperCase('uk-UA').replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')
const brandKey = (value: unknown) => codeKey(value)

/**
 * Ключі номера із запиту: увесь запит разом і сам номер без слова-виробника (articleQuery.ts). 10.12.2026 (власник:
 * «ASH 44-13020 … з Техніксу не підтягнуло»): за кодом Автотехнікса сам товар 44-13020 ASHIKA позначався «аналог», бо з
 * номером порівнювали лише «ASH4413020».
 */
export function queryCodeKeys(query: string): string[] {
  return [...new Set([codeKey(query), ...articleQuery(query).needles].filter(key => key.length >= 3))]
}

/**
 * Слова бренду постачальника, за якими впізнаємо того самого виробника в нашій картці: «MANN-FILTER» → MANN,
 * «KNECHT/MAHLE» → KNECHT, MAHLE. Загальні слова (FILTER, PARTS…) виробника не означають.
 */
const GENERIC_BRAND_WORDS = new Set(['FILTER', 'FILTERS', 'PARTS', 'AUTO', 'AUTOMOTIVE', 'GROUP', 'GMBH', 'THE'])
export function makerWords(brand: string | null | undefined): string[] {
  return String(brand ?? '').split(/[^\p{L}\p{N}]+/u).map(word => codeKey(word)).filter(word => word.length >= 3 && !GENERIC_BRAND_WORDS.has(word))
}
/** Один виробник у різному написанні — один товар: «MANN-FILTER» і «MANN» з тим самим номером не стають двома рядками (05.12.2026). */
export const makerKey = (brand: unknown) => makerWords(typeof brand === 'string' ? brand : '')[0] ?? brandKey(brand)

/** Склади постачальника для показу: найшвидші першими, потім де більше. */
export function sortedStock(offer: Pick<SupplierOffer, 'stock'>) {
  return [...offer.stock].filter(rest => rest.qty > 0).sort((a, b) => (a.days_to_ship ?? 99) - (b.days_to_ship ?? 99) || b.qty - a.qty)
}

function shortest(offers: readonly SupplierOffer[]): number | null {
  const days = offers.flatMap(offer => offer.stock.filter(rest => rest.qty > 0).map(rest => rest.days_to_ship)).filter((value): value is number => typeof value === 'number')
  return days.length ? Math.min(...days) : null
}

function finish(row: Omit<AvailabilityRow, 'oursQty' | 'days' | 'price' | 'inStock'>): AvailabilityRow {
  const oursQty = row.ours.reduce((sum, item) => sum + Math.max(0, item.qty), 0)
  const prices = [...row.ours.filter(item => item.qty > 0).map(item => item.price), ...row.offers.filter(offer => offer.total_qty > 0).map(offer => offer.retail_price)].filter(price => price > 0)
  return { ...row, oursQty, days: shortest(row.offers), price: prices.length ? Math.min(...prices) : null, inStock: oursQty > 0 || row.offers.some(offer => offer.total_qty > 0) }
}

/** Наш товар з локального пошуку (точний залишок каси). */
const fromProduct = (product: Product): AvailabilityOurs => ({
  id: product.id, name: product.name, sku: product.sku ?? null, qty: Number(product.qty_available ?? product.qty_on_hand ?? 0), price: Number(product.retail_price) || 0, product,
})

/**
 * Рядки таблиці. `direct` — товари постачальників за самим артикулом; `local` — наш пошук (каса — головна, тож наш
 * залишок береться звідти, коли картка знайдена й там); `crosses` — аналоги з кросів (наші картки й товари постачальників).
 */
export function buildAvailability(input: { query: string; direct: readonly SupplierOffer[]; local: readonly Product[]; crosses: SupplierCrossAnswer | null; cardId?: string | null }): AvailabilityRow[] {
  const needle = codeKey(input.query)
  // A selected local card may have saved crosses without a manufacturer number.
  if (needle.length < 3 && !(input.cardId && input.crosses?.crosses.length)) return []
  const localById = new Map(input.local.map(product => [product.id, product]))
  const rows: AvailabilityRow[] = []

  // 1) Сам артикул: наші картки з таким артикулом і товари постачальників з таким номером (за брендом — окремі рядки).
  const groups = new Map<string, SupplierOffer[]>()
  for (const offer of input.direct) {
    const key = codeKey(offer.number) + '|' + makerKey(offer.brand)
    groups.set(key, [...(groups.get(key) ?? []), offer])
  }
  const keys = queryCodeKeys(input.query)
  const ownExact = input.local.filter(product => keys.includes(codeKey(product.sku))).map(fromProduct)
  let oursPlaced = false
  for (const [key, offers] of groups) {
    const exact = keys.some(code => key.startsWith(code + '|'))
    const first = offers[0]
    rows.push(finish({ key: 'q:' + key, code: first.number, brand: first.brand ?? '', name: first.name, isQuery: exact, ours: exact && !oursPlaced ? ownExact : [], offers }))
    if (exact) oursPlaced = true
  }
  if (!oursPlaced && ownExact.length) {
    const first = ownExact[0]
    rows.push(finish({ key: 'q:own', code: first.sku ?? input.query.trim(), brand: '', name: first.name, isQuery: true, ours: ownExact, offers: [] }))
  }

  // 2) Аналоги за кросами.
  for (const cross of input.crosses?.crosses ?? []) {
    const ours = cross.ours.map(item => localById.has(item.id) ? fromProduct(localById.get(item.id)!)
      : { id: item.id, name: item.name, sku: item.sku, qty: Number(item.qty_on_hand) || 0, price: Number(item.retail_price) || 0 })
    const offers: SupplierOffer[] = cross.supplier.map(offer => ({
      supplier: offer.supplier ?? 'Постачальник', supplier_id: offer.supplier_id ?? null, external_id: offer.external_id, number: offer.number, brand: offer.brand,
      ...(typeof offer.copy_at === 'string' ? { copy_at: offer.copy_at } : {}),
      name: offer.name, image_url: offer.image_url, retail_price: Number(offer.retail_price) || 0, ...(offer.purchase_price != null ? { purchase_price: offer.purchase_price } : {}),
      total_qty: Number(offer.total_qty) || 0, product_id: null, stock: (offer.stock ?? []).map(rest => ({ warehouse: rest.warehouse, city: rest.city ?? null, qty: rest.qty, days_to_ship: rest.days_to_ship })),
    }))
    const name = ours[0]?.name ?? offers[0]?.name ?? ''
    rows.push(finish({ key: 'x:' + codeKey(cross.code) + '|' + brandKey(cross.brand), code: cross.code, brand: cross.brand, name, isQuery: false, ours, offers }))
  }
  return sortAvailability(rows)
}

/** Сам артикул першим; далі те, що є в нас, потім у постачальника (швидше й дешевше першим), наприкінці — номери без наявності. */
export function sortAvailability(rows: AvailabilityRow[]): AvailabilityRow[] {
  return [...rows].sort((a, b) =>
    Number(b.isQuery) - Number(a.isQuery)
    || Number(b.oursQty > 0) - Number(a.oursQty > 0)
    || Number(b.inStock) - Number(a.inStock)
    || (a.days ?? 99) - (b.days ?? 99)
    || (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER)
    || a.code.localeCompare(b.code))
}

/** Постачальники, що є в рядках, — колонки таблиці (Омега, GPL…), за абеткою. */
export function supplierColumns(rows: readonly AvailabilityRow[]): string[] {
  return [...new Set(rows.flatMap(row => row.offers.map(offer => offer.supplier)))].sort((a, b) => a.localeCompare(b, 'uk'))
}

/**
 * Поля рядка замовлення «під замовлення» з товару постачальника (винесено з OrderFormPage.addSupplierOffer за правилом
 * власника 26.11 — файл понад 1 500 рядків). На склад магазину це не потрапляє: без product_id.
 */
// Keep complete numbers intact (W79 is not W790), including numbers split by spaces or dashes.
export function partTitle(name: string, brand: string, number: string): string {
  let title = name.trim()
  for (const extra of [brand.trim(), number.trim()]) {
    const needle = codeKey(extra)
    if (!needle) continue
    const words = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(codeKey)
    const included = words.some((_, at) => {
      let part = ''
      for (let i = at; i < words.length && part.length < needle.length; i++) part += words[i]
      return part === needle
    })
    if (!included) title = (title + ' ' + extra).trim()
  }
  return title.slice(0, 300)
}

export function supplierOfferFields({ offer, warehouse }: SupplierOfferPick, now = new Date()) {
  const title = partTitle(offer.name, offer.brand ?? '', offer.number)
  return {
    source_type: 'supplier' as const,
    // 05.12.2026 (пакет 169): у назві — лише постачальник («(Омега)»), без міста складу.
    name: warehouse && !offer.supplier_id ? (title + ' (' + offer.supplier + ')').slice(0, 300) : title,
    sku: offer.number, supplier_id: offer.supplier_id ?? '',
    // 05.12.2026 (пакет 167): картки постачальника в програмі ще немає — бланк знайде або створить її за назвою.
    supplier_hint: offer.supplier_id ? '' : offer.supplier,
    expected_date: expectedDate(warehouse?.days_to_ship, now),
    buy_price: offer.purchase_price ? kopecksToHryvnia(offer.purchase_price) : '0',
    // Ціна від постачальника — ціна за сіткою націнок (її рахує сервер), не нижче закупки; зміна закупки її перерахує.
    sell_price: kopecksToHryvnia(Math.max(offer.retail_price > 0 ? offer.retail_price : 0, offer.purchase_price && offer.purchase_price > 0 ? offer.purchase_price : 0)),
    sell_auto: true,
  }
}
