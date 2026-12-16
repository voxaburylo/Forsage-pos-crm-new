import { kopecksToHryvnia, type Product } from '@/types/product'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import { plainLineName } from './OrderSearchCompact'
import type { SupplierOffer, SupplierOfferPick } from './SupplierOfferSuggestions'
import { buildAvailability, codeKey, supplierOfferFields } from './orderAvailabilityModel'
import { bestWarehouse, compareOffers } from './orderSupplierRank'
import { supplierNumberOfLine } from './orderLineArticle'
import { isInternalSku, lineSku } from './orderSearchRows'
import { availableStock, applyCardToLine, orderNumber } from './orderUx'
import { agreedOrderPrice } from './orderManualPrice'

/**
 * Аналоги в рядку замовлення (05.12.2026, слово власника: «якщо хочу змінити — натискаю стрілочку зліва на початку
 * вводу номенклатури і вибираю аналог, наприклад по Віксу, — тоді й артикул міняється на віксовський»).
 *
 * Стрілка зліва від назви відкриває перелік аналогів номера цього рядка: наші картки (з нашої бази — працює без
 * інтернету) і товари постачальників за кросами. Вибір замінює в рядку назву й артикул; кількість лишається.
 * Склад постачальника після цього вибирають у списку «Де взяти» — він шукає вже за новим номером.
 * Правила — тут, без екрана, щоб їх перевіряли тести.
 */
export interface LineAnalog {
  key: string
  /** Номер виробника аналога — він стає артикулом рядка. */
  code: string
  brand: string
  name: string
  /** Наша картка цього аналога (повну картку беремо з каси під час вибору). */
  oursId: string | null
  oursProduct: Product | null
  oursQty: number
  offers: SupplierOffer[]
  /** Найменша ціна продажу в копійках: наша або постачальника. */
  price: number | null
  inStock: boolean
}

/** Номер «0», «000» чи порожній — не номер (так приходила частина прайсу Автотехнікса): такий аналог не показуємо. */
export const emptyCode = (code: string) => { const key = codeKey(code); return !key || /^0+$/.test(key) }

/** Чи несе картка сам номер рядка (в артикулі чи назві): тоді це той самий товар, а не аналог. */
export function carriesNumber(product: Pick<Product, 'sku' | 'name'>, sku: string): boolean {
  const needle = codeKey(sku)
  return needle.length >= 3 && (codeKey(product.sku).includes(needle) || codeKey(product.name).includes(needle))
}

const cheapFirst = (price: number | null) => price && price > 0 ? price : Number.MAX_SAFE_INTEGER

/**
 * Перелік аналогів. `crosses` — кроси з сервера (наші картки й товари постачальників), `local` — аналоги з нашої бази
 * на касі (точний залишок). Порядок: є в нас → є в постачальника → немає ніде; у кожній групі дешевше першим.
 */
export function buildLineAnalogs(input: { sku: string; productId?: string | null; crosses: SupplierCrossAnswer | null; local: readonly Product[] }): LineAnalog[] {
  const own = input.productId ?? null
  const local = input.local.filter(product => product.id !== own && product.is_service !== true)
  const list: LineAnalog[] = []
  const usedCards = new Set<string>()
  for (const row of buildAvailability({ query: input.sku, direct: [], local, crosses: input.crosses, cardId: own })) {
    if (row.isQuery) continue
    const cards = row.ours.filter(item => item.id !== own && !usedCards.has(item.id))
    const card = cards.find(item => item.qty > 0) ?? cards[0] ?? null
    const offers = row.offers.filter(offer => offer.total_qty > 0)
    if (!card && emptyCode(row.code)) continue
    if (card) usedCards.add(card.id)
    const prices = [card && card.qty > 0 ? card.price : 0, ...offers.map(offer => offer.retail_price)].filter(price => price > 0)
    list.push({
      // Назва — картки-аналога або товару постачальника; назву картки самого рядка аналогу не приписуємо.
      key: row.key, code: emptyCode(row.code) ? '' : row.code, brand: row.brand, name: card?.name ?? row.offers[0]?.name ?? '',
      oursId: card?.id ?? null, oursProduct: card?.product ?? null, oursQty: card ? Math.max(0, card.qty) : 0,
      offers, price: prices.length ? Math.min(...prices) : card && card.price > 0 ? card.price : null, inStock: (card ? card.qty > 0 : false) || offers.length > 0,
    })
  }
  // Аналоги з нашої бази, яких серед кросів сервера немає (або сервера не видно — немає інтернету).
  for (const product of local) {
    if (usedCards.has(product.id)) continue
    usedCards.add(product.id)
    const qty = availableStock(product)
    const price = Number(product.retail_price) || 0
    list.push({
      key: 'p:' + product.id, code: isInternalSku(product.sku) ? '' : lineSku(product.sku), brand: product.brand?.name ?? '', name: product.name,
      oursId: product.id, oursProduct: product, oursQty: Math.max(0, qty), offers: [], price: price > 0 ? price : null, inStock: qty > 0,
    })
  }
  const group = (analog: LineAnalog) => analog.oursQty > 0 ? 0 : analog.offers.length ? 1 : 2
  return list.sort((a, b) => group(a) - group(b) || cheapFirst(a.price) - cheapFirst(b.price) || (a.brand + a.code + a.name).localeCompare(b.brand + b.code + b.name, 'uk'))
}

export type LineAnalogPick =
  /** Наша картка: повну беремо з каси за id (product — якщо вона вже є під рукою). */
  | { kind: 'card'; id: string; product: Product | null }
  | { kind: 'offer'; pick: SupplierOfferPick }
  /** Аналога немає ні в нас, ні в постачальників: лише назва й номер, постачальника менеджер вкаже сам. */
  | { kind: 'plain' }

/**
 * Що стане рядком після вибору аналога. Наша картка — першою, навіть без залишку (рішення власника 04.12.2026):
 * постачальника для неї вибирають у «Де взяти». Картки немає — найдешевший постачальник, у нього найближчий склад.
 */
export function analogPick(analog: LineAnalog, need = 1): LineAnalogPick {
  if (analog.oursId) return { kind: 'card', id: analog.oursId, product: analog.oursProduct }
  // 05.12.2026 (пакет 167): за рівної ціни — Омега, склад — де товару більше (orderSupplierRank.ts).
  const offer = analog.offers.filter(item => (bestWarehouse(item)?.qty ?? 0) >= need).sort(compareOffers)[0]
  const warehouse = offer ? bestWarehouse(offer) : null
  return offer ? { kind: 'offer', pick: { offer, warehouse } } : { kind: 'plain' }
}

/** Поля рядка, спільні для будь-якого вибору: назву більше не вважаємо введеною вручну, стару мініатюру прибираємо. */
const fresh = { source_manual: false, article_warning: '', supplier_hint: '', core_deposit_amount: undefined, sell_manual: false, buy_manual: false, item_type: 'product' as const, item_status: 'pending' as const, sell_auto: false, name_manual: false, photo_data_url: '' }

/**
 * Рядок став нашою карткою-аналогом. Артикул рядка — номер виробника аналога: у картці часто внутрішній код, а за
 * номером виробника список «Де взяти» знаходить склади постачальників. Кількість лишається.
 */
export function analogCardPatch(product: Product, code: string, qty: string) {
  const stock = availableStock(product)
  return {
    ...fresh, product_id: product.id, core_deposit_amount: product.requires_core_return ? product.core_deposit_amount : undefined, name: product.name, sku: isInternalSku(product.sku) && code ? code : lineSku(product.sku), stock,
    source_type: stock >= (orderNumber(qty) || 0) && stock > 0 ? 'warehouse' as const : 'supplier' as const, supplier_id: '', expected_date: '',
    sell_price: kopecksToHryvnia(product.retail_price), buy_price: product.purchase_price ? kopecksToHryvnia(product.purchase_price) : '0',
  }
}

/** Рядок став товаром постачальника. Ціна продажу — за сіткою (її рахує сервер), але не нижче закупки. */
export function analogOfferPatch(pick: SupplierOfferPick, now = new Date()) {
  const fields = supplierOfferFields(pick, now)
  const sell = Math.max(pick.offer.retail_price > 0 ? pick.offer.retail_price : 0, pick.offer.purchase_price && pick.offer.purchase_price > 0 ? pick.offer.purchase_price : 0)
  return { ...fresh, ...fields, sell_price: kopecksToHryvnia(sell), sell_auto: true, product_id: null, stock: undefined }
}

/** Аналог, якого немає в наявності ніде: назва й номер; ціну й постачальника вкаже менеджер. */
export function analogPlainPatch(analog: Pick<LineAnalog, 'name' | 'brand' | 'code' | 'price'>) {
  return {
    ...fresh, name: plainLineName(analog), sku: analog.code, product_id: null, stock: undefined, source_type: 'supplier' as const, supplier_id: '', expected_date: '',
    buy_price: '0', sell_price: analog.price ? kopecksToHryvnia(analog.price) : '0',
  }
}

/**
 * Рядки бланка після вибору картки-аналога. Якщо ця картка вже є в іншому рядку — кількість додається туди, а цей
 * рядок прибирається (дві позиції однієї картки плутали б бронь).
 */
export function linesWithAnalogCard<T extends { qty: string; product_id?: string | null; sell_price?: string; sell_manual?: boolean }>(rows: readonly T[], index: number, product: Product, code: string): T[] {
  const row = rows[index]
  if (!row) return [...rows]
  if (row.product_id === product.id) return [...rows]
  return applyCardToLine(rows, index, { ...row, ...analogCardPatch(product, code, row.qty), ...agreedOrderPrice(row) })
}

/** Де аналог є — коротко: «у нас 2 шт», «Омега, GPL». */
export function analogPlaces(analog: LineAnalog): { ours: string; suppliers: string } {
  const qty = Number.isInteger(analog.oursQty) ? String(analog.oursQty) : analog.oursQty.toFixed(2)
  const suppliers = [...new Set(analog.offers.map(offer => offer.supplier))].sort((a, b) => a.localeCompare(b, 'uk')).join(', ')
  return { ours: analog.oursQty > 0 ? `у нас ${qty} шт` : analog.oursId ? 'наша картка, немає' : '', suppliers }
}

/* ── Завантаження: один запит на номер, відповідь тримаємо п'ять хвилин ─────────────────────────────────────── */

export interface LineAnalogData {
  analogs: LineAnalog[]
  /** Сервер кросів не відповів (немає інтернету) — показано лише аналоги з нашої бази. */
  offline: boolean
  /** Частина кросів ще завантажується з Омеги. */
  pending: boolean
}
type CardNumber = { number: string; brand?: string | null; source?: string }

function includeCardNumbers(sku: string, answer: SupplierCrossAnswer | null, saved: CardNumber[]): SupplierCrossAnswer {
  const crosses = [...(answer?.crosses ?? [])]
  const seen = new Set(crosses.map(c => codeKey(c.code) + '|' + codeKey(c.brand)))
  const codes = new Set(crosses.map(c => codeKey(c.code)))
  for (const row of saved) {
    const code = codeKey(row.number), brand = codeKey(row.brand)
    if (code.length < 3 || code === codeKey(sku) || row.source === 'Старий артикул програми') continue
    if (seen.has(code + '|' + brand) || seen.has(code + '|') || (!brand && codes.has(code))) continue
    seen.add(code + '|' + brand)
    codes.add(code)
    crosses.push({ code: row.number, brand: row.brand ?? '', replacement_type: 'З картки товару', ours: [], supplier: [] })
  }
  return { query: sku, crosses, pending: answer?.pending ?? false }
}

export interface LineAnalogDeps {
  cardNumbers?: (productId: string) => Promise<CardNumber[]>
  crosses: (sku: string) => Promise<SupplierCrossAnswer>
  /** Аналоги нашої картки з бази каси. */
  cardAnalogs: (productId: string) => Promise<Product[]>
  /** Пошук каси за номером: знаходить і картки, де цей номер — крос. */
  searchOurs: (sku: string) => Promise<Product[]>
  now?: () => number
}
const CACHE_MS = 5 * 60_000
const cache = new Map<string, { at: number; data: Promise<LineAnalogData> }>()
export function clearLineAnalogCache() { cache.clear() }

export function loadLineAnalogs(row: { sku: string; product_id?: string | null }, deps: LineAnalogDeps): Promise<LineAnalogData> {
  // Внутрішній код нашої картки — не номер виробника: за ним кроси не питаємо (orderLineArticle.ts).
  const sku = supplierNumberOfLine(row)
  const productId = row.product_id ?? null
  const hasNumber = codeKey(sku).length >= 3
  if (!hasNumber && !productId) return Promise.resolve({ analogs: [], offline: false, pending: false })
  const key = codeKey(sku) + '|' + (productId ?? '')
  const now = (deps.now ?? Date.now)()
  const known = cache.get(key)
  if (known && now - known.at < CACHE_MS) return known.data
  let localFailed = false
  const numbers = productId && deps.cardNumbers
    ? deps.cardNumbers(productId).catch(() => { localFailed = true; return [] })
    : Promise.resolve([])
  const ours = productId
    ? deps.cardAnalogs(productId).catch(() => { localFailed = true; return [] as Product[] })
    : deps.searchOurs(sku).then(found => found.filter(product => !carriesNumber(product, sku)), () => [] as Product[])
  const crosses = hasNumber
    ? deps.crosses(sku).then(answer => Array.isArray(answer?.crosses) ? { answer, failed: !!answer.incomplete } : { answer: null, failed: true }, () => ({ answer: null, failed: true }))
    : Promise.resolve({ answer: null as SupplierCrossAnswer | null, failed: false })
  const data: Promise<LineAnalogData> = Promise.all([ours, crosses, numbers]).then(([local, cross, saved]) => {
    // Невдалу чи неповну відповідь не тримаємо: наступне відкриття списку спитає ще раз.
    const analogs = buildLineAnalogs({ sku, productId, crosses: includeCardNumbers(sku, cross.answer, saved), local })
    if ((localFailed || cross.failed || cross.answer?.pending || !analogs.length || (hasNumber && !cross.answer?.crosses.length))
      && cache.get(key)?.data === data) cache.delete(key)
    return { analogs, offline: cross.failed, pending: cross.answer?.pending === true }
  })
  cache.set(key, { at: now, data })
  return data
}
