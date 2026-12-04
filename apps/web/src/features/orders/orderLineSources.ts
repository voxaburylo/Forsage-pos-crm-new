import { kopecksToHryvnia, type Product } from '@/types/product'
import { expectedDate, type SupplierOffer } from './SupplierOfferSuggestions'
import { codeKey } from './orderAvailabilityModel'
import { makerWords } from './orderSearchRows'
import { availableStock, orderNumber } from './orderUx'

/**
 * Список «Де взяти» в рядку замовлення (04.12.2026, слово власника: «вибір постачальника з випадаючого списку, ціна в
 * пріоритеті менша… не перевантажувати зайвим, щоб не сповільнювати роботу менеджера»).
 *
 * Було: у доданому рядку постачальника не змінити — «Замінити товар» і шукати заново. Тепер у рядку один список:
 * наш склад (якщо товар є), далі склади постачальників цього ж номера від найменшої ціни. Вибір одразу ставить
 * постачальника, закупку, ціну продажу й очікувану дату. Правила — тут (без екрана), щоб їх перевіряли тести.
 */
export interface LineSourceOption {
  key: string
  supplier: string
  supplier_id: string | null
  warehouse: string
  qty: number
  days: number | null
  /** Ціна продажу в копійках (за сіткою націнок — її рахує сервер), не нижче закупки. */
  sell: number
  /** Закупка в копійках; null — працівнику закупку не показують. */
  buy: number | null
  brand: string
}

export interface LineSourceRow {
  name: string
  sku: string
  qty?: string
  sell_price: string
  buy_price?: string
  supplier_id: string
  expected_date?: string
  product_id?: string | null
  source_type?: 'warehouse' | 'supplier'
  name_manual?: boolean
}

/** Скільки пунктів постачальників показуємо одразу; решта — під «показати ще». */
export const SOURCES_SHOWN = 5

const NO_DAYS = 99
const priceOrder = (price: number) => price > 0 ? price : Number.MAX_SAFE_INTEGER

/**
 * Склади постачальників для рядка: той самий номер, товар є. Найдешевше першим, за рівної ціни — швидше, потім де більше.
 * Той самий номер в іншого виробника — інший товар: коли виробників кілька, лишаємо тих, чиє ім'я є в назві рядка.
 */
export function lineSourceOptions(row: Pick<LineSourceRow, 'name' | 'sku'>, offers: readonly SupplierOffer[]): LineSourceOption[] {
  const needle = codeKey(row.sku)
  if (needle.length < 3) return []
  const same = offers.filter(offer => codeKey(offer.number) === needle && offer.total_qty > 0)
  const nameKey = codeKey(row.name)
  const mine = same.filter(offer => makerWords(offer.brand).some(word => nameKey.includes(word)))
  const brands = new Set(same.map(offer => codeKey(offer.brand)))
  const picked = brands.size > 1 && mine.length ? mine : same
  const options: LineSourceOption[] = []
  for (const offer of picked) {
    const buy = offer.purchase_price && offer.purchase_price > 0 ? offer.purchase_price : null
    const sell = Math.max(offer.retail_price > 0 ? offer.retail_price : 0, buy ?? 0)
    for (const rest of offer.stock) {
      if (!(rest.qty > 0)) continue
      const key = 'offer:' + offer.supplier + '|' + offer.external_id + '|' + rest.warehouse
      if (options.some(option => option.key === key)) continue
      options.push({ key, supplier: offer.supplier, supplier_id: offer.supplier_id, warehouse: rest.warehouse, qty: rest.qty, days: rest.days_to_ship, sell, buy, brand: offer.brand ?? '' })
    }
  }
  return options.sort((a, b) => priceOrder(a.sell) - priceOrder(b.sell) || (a.days ?? NO_DAYS) - (b.days ?? NO_DAYS) || b.qty - a.qty || a.key.localeCompare(b.key))
}

/** Наша картка з таким самим артикулом і залишком — для рядка, який ще не прив'язаний до картки. */
export function ourCardForLine(row: Pick<LineSourceRow, 'sku' | 'product_id'>, products: readonly Product[]): Product | null {
  if (row.product_id) return null
  const needle = codeKey(row.sku)
  if (needle.length < 3) return null
  const found = products.filter(product => codeKey(product.sku) === needle && product.is_service !== true && availableStock(product) > 0)
  return found.length === 1 ? found[0] : null
}

const money = (kopecks: number) => {
  const value = kopecks / 100
  return (Number.isInteger(value) ? String(value) : value.toFixed(2)) + ' грн'
}
const qtyText = (qty: number) => Number.isInteger(qty) ? String(qty) : qty.toFixed(2)

/** Підпис пункту: «Омега · Київ 1 · 80 шт · 3 дн. · 450 грн». Закупку бачить лише той, кому дозволено. */
export function sourceLabel(option: LineSourceOption, showPurchase = false, manyBrands = false): string {
  return [
    option.supplier + (manyBrands && option.brand ? ' ' + option.brand : ''), option.warehouse, qtyText(option.qty) + ' шт',
    option.days != null ? option.days + ' дн.' : '', option.sell > 0 ? money(option.sell) : 'ціну не вказано',
    showPurchase && option.buy ? 'закупка ' + money(option.buy) : '',
  ].filter(Boolean).join(' · ')
}

/** Який пункт списку зараз вибрано в рядку: наш склад, склад постачальника чи «під замовлення» без складу. */
export function currentSourceKey(row: Pick<LineSourceRow, 'source_type' | 'supplier_id' | 'expected_date'>, options: readonly LineSourceOption[], now = new Date()): string {
  if (row.source_type !== 'supplier') return 'warehouse'
  if (!row.supplier_id) return 'supplier'
  const mine = options.filter(option => option.supplier_id === row.supplier_id)
  const exact = mine.find(option => expectedDate(option.days, now) === (row.expected_date ?? ''))
  return (exact ?? (row.expected_date ? null : mine[0]))?.key ?? 'supplier'
}

/** Хвіст назви «(Омега, Київ 1)», який програма дописала при виборі складу: при зміні складу міняємо і його. */
function withWarehouseNote(name: string, option: LineSourceOption, suppliers: readonly string[]): string {
  let base = name.trimEnd()
  const at = base.lastIndexOf(' (')
  if (at > 0 && base.endsWith(')')) {
    const inner = base.slice(at + 2, -1)
    if (suppliers.some(supplier => inner === supplier || inner.startsWith(supplier + ', '))) base = base.slice(0, at)
  }
  return (base + ' (' + option.supplier + ', ' + option.warehouse + ')').slice(0, 300)
}

/**
 * Що змінюється в рядку, коли вибрано склад постачальника: постачальник, очікувана дата, закупка й ціна продажу.
 * У рядка з нашою карткою ціна продажу — картки: її лише піднімаємо, якщо вона нижча за нову закупку
 * (правило власника: товар не відпускається нижче закупівельної ціни). Назву, введену вручну, не чіпаємо.
 */
export function sourcePatch(row: LineSourceRow, option: LineSourceOption, options: readonly LineSourceOption[], now = new Date()) {
  const suppliers = [...new Set(options.map(item => item.supplier))]
  const buyKop = option.buy ?? Math.round((orderNumber(row.buy_price ?? '0') || 0) * 100)
  const currentSell = Math.round((orderNumber(row.sell_price) || 0) * 100)
  const keepCardPrice = !!row.product_id && currentSell > 0 && currentSell >= buyKop
  const sell = keepCardPrice ? currentSell : Math.max(option.sell, buyKop)
  return {
    source_type: 'supplier' as const,
    supplier_id: option.supplier_id ?? '',
    expected_date: expectedDate(option.days, now),
    ...(option.buy ? { buy_price: kopecksToHryvnia(option.buy) } : {}),
    ...(keepCardPrice || !(sell > 0) ? {} : { sell_price: kopecksToHryvnia(sell), sell_auto: false }),
    ...(row.name_manual || row.product_id || !row.name.trim() ? {} : { name: withWarehouseNote(row.name, option, suppliers) }),
  }
}

/**
 * Підказка біля вибраного пункту — щоб вибір між ціною і строком було видно, не відкриваючи список:
 * «є дешевше на 40 грн: GPL, довше на 2 дн.» або «є швидше на 2 дн.: Омега, дорожче на 40 грн».
 */
export function sourceHint(currentKey: string, options: readonly LineSourceOption[], ourStock = 0): string {
  if (currentKey !== 'warehouse' && ourStock > 0) return 'Є на нашому складі: ' + qtyText(ourStock) + ' шт'
  const current = options.find(option => option.key === currentKey)
  if (!current || !(current.sell > 0)) return ''
  const cheapest = options.find(option => option.sell > 0 && option.sell < current.sell)
  if (cheapest) {
    const longer = (cheapest.days ?? NO_DAYS) - (current.days ?? NO_DAYS)
    const days = cheapest.days == null || current.days == null ? '' : longer > 0 ? ', довше на ' + longer + ' дн.' : longer < 0 ? ', швидше на ' + -longer + ' дн.' : ', той самий строк'
    return 'Є дешевше на ' + money(current.sell - cheapest.sell) + ': ' + cheapest.supplier + ' ' + cheapest.warehouse + days
  }
  if (current.days == null) return ''
  const fastest = [...options].filter(option => option.days != null && option.days < current.days! && option.sell > 0).sort((a, b) => a.days! - b.days! || a.sell - b.sell)[0]
  if (!fastest) return ''
  return 'Є швидше на ' + (current.days - fastest.days!) + ' дн.: ' + fastest.supplier + ' ' + fastest.warehouse + (fastest.sell > current.sell ? ', дорожче на ' + money(fastest.sell - current.sell) : '')
}

/** Пункти, які показуємо одразу: перші п'ять і вибраний зараз (щоб він не зник під «показати ще»). */
export function shownSources(options: readonly LineSourceOption[], currentKey: string, all: boolean): LineSourceOption[] {
  if (all || options.length <= SOURCES_SHOWN) return [...options]
  const head = options.slice(0, SOURCES_SHOWN)
  const current = options.find(option => option.key === currentKey)
  return current && !head.includes(current) ? [...head, current] : head
}

/** Рядок із нашої картки, вибраної в списку «Де взяти»: зі складу, ціни картки; кількість лишається. */
export function warehouseCardPatch(row: Pick<LineSourceRow, 'name' | 'name_manual'>, product: Product) {
  return {
    product_id: product.id, stock: availableStock(product), source_type: 'warehouse' as const, supplier_id: '', expected_date: '',
    item_type: 'product' as const, item_status: 'pending' as const,
    sell_price: kopecksToHryvnia(product.retail_price), sell_auto: false,
    buy_price: product.purchase_price ? kopecksToHryvnia(product.purchase_price) : '0',
    ...(row.name_manual && row.name.trim() ? {} : { name: product.name }),
  }
}

/**
 * Рядки бланка після вибору нашого складу в рядку без картки. Якщо ця картка вже є в іншому рядку — кількість
 * додається туди, а цей рядок прибирається (дві позиції однієї картки плутали б бронь).
 */
export function lineWithOurCard<T extends LineSourceRow & { qty: string }>(rows: readonly T[], index: number, product: Product): T[] {
  const row = rows[index]
  if (!row) return [...rows]
  const twin = rows.findIndex((item, at) => at !== index && item.product_id === product.id)
  if (twin >= 0) return rows.filter((_, at) => at !== index).map(item => item.product_id === product.id ? { ...item, qty: String((orderNumber(item.qty) || 0) + (orderNumber(row.qty) || 0)) } : item)
  return rows.map((item, at) => at === index ? { ...item, ...warehouseCardPatch(item, product) } : item)
}

/* ── Завантаження: один запит на номер, відповідь тримаємо п'ять хвилин ─────────────────────────────────────── */

export interface LineSourceData { offers: SupplierOffer[]; ours: Product[]; offline: boolean }
export interface LineSourceDeps {
  searchOffers: (query: string) => Promise<SupplierOffer[]>
  searchOurs: (query: string) => Promise<Product[]>
  now?: () => number
}
const CACHE_MS = 5 * 60_000
const cache = new Map<string, { at: number; data: Promise<LineSourceData> }>()
export function clearLineSourceCache() { cache.clear() }

/** Товари постачальників і наші картки для номера. Без зв'язку — порожньо з позначкою offline (рядок працює й так). */
export function loadLineSources(sku: string, deps: LineSourceDeps): Promise<LineSourceData> {
  const key = codeKey(sku)
  if (key.length < 3) return Promise.resolve({ offers: [], ours: [], offline: false })
  const now = (deps.now ?? Date.now)()
  const known = cache.get(key)
  if (known && now - known.at < CACHE_MS) return known.data
  const data = Promise.all([
    deps.searchOffers(sku.trim()).then(offers => ({ offers, failed: false }), () => ({ offers: [] as SupplierOffer[], failed: true })),
    deps.searchOurs(sku.trim()).catch(() => [] as Product[]),
  ]).then(([offers, ours]) => {
    // Невдалу відповідь не тримаємо: наступне відкриття списку спробує ще раз.
    // 04.12.2026: відповідь із копії прайсів (немає інтернету) теж не тримаємо — зв'язок повернеться, і список стане свіжим.
    if (offers.failed || offers.offers.some(offer => typeof offer.copy_at === 'string')) cache.delete(key)
    return { offers: offers.offers, ours, offline: offers.failed }
  })
  cache.set(key, { at: now, data })
  return data
}
