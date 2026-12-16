import { kopecksToHryvnia, type Product } from '@/types/product'
import { expectedDate, type SupplierOffer } from './SupplierOfferSuggestions'
import { brandMatches } from './articleQuery'
import { explicitMaker } from './orderMakerHint'
import { MAKER_CODES } from './makerCodes'
import { codeKey, makerKey } from './orderAvailabilityModel'
import { makerWords } from './orderSearchRows'
import { availableStock, applyCardToLine, orderNumber } from './orderUx'
import { sameSupplierName, supplierRank } from './orderSupplierRank'
import { quoteStamp } from './supplierOfferSearch'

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
  copy_at?: string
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
  sell_manual?: boolean
  buy_manual?: boolean
  source_manual?: boolean
  supplier_hint?: string
  article_warning?: string
}

/** Скільки пунктів постачальників показуємо одразу; решта — під «показати ще». */
export const SOURCES_SHOWN = 5

const priceOrder = (price: number) => price > 0 ? price : Number.MAX_SAFE_INTEGER

/**
 * Склади постачальників для рядка: той самий номер, товар є. Найдешевше першим, за рівної ціни — Омега, потім де більше.
 * Той самий номер в іншого виробника — інший товар: коли виробників кілька, лишаємо тих, чиє ім'я є в назві рядка.
 */
export function lineSourceOptions(row: Pick<LineSourceRow, 'name' | 'sku' | 'qty'>, offers: readonly SupplierOffer[]): LineSourceOption[] {
  const needle = codeKey(row.sku)
  if (needle.length < 3) return []
  // 12.12.2026 (власник: «я спеціально поставив дефіс, щоб не підтягувало прокладку»): артикул із кодом виробника
  // Автотехнікса («FG-71-36103-00») — це номер 713610300 саме цього виробника (FAG), а не будь-якого з таким номером.
  // Було: список шукав номер разом із кодом, не знаходив нічого, і Автотехнікс до рядка не прикріплювався.
  const coded = makerCodedSku(row.sku)
  const same = offers.filter(offer => offer.total_qty > 0 && (codeKey(offer.number) === needle
    || (!!coded && codeKey(offer.number) === codeKey(coded.number) && brandMatches(offer.brand, [coded.maker]))))
  const named = explicitMaker(row.name)
  const nameKey = codeKey(row.name)
  const mine = same.filter(offer => makerWords(offer.brand).some(word => nameKey.includes(word)))
  const brands = new Set(same.map(offer => codeKey(offer.brand)))
  const picked = named ? same.filter(offer => brandMatches(offer.brand, [named])) : brands.size > 1 && mine.length ? mine : same
  const options: LineSourceOption[] = []
  for (const offer of picked) {
    const buy = offer.purchase_price && offer.purchase_price > 0 ? offer.purchase_price : null
    const sell = Math.max(offer.retail_price > 0 ? offer.retail_price : 0, buy ?? 0)
    for (const rest of offer.stock) {
      if (!(rest.qty > 0)) continue
      const key = 'offer:' + offer.supplier + '|' + offer.external_id + '|' + rest.warehouse
      if (options.some(option => option.key === key)) continue
      options.push({ key, supplier: offer.supplier, supplier_id: offer.supplier_id, warehouse: rest.warehouse, qty: rest.qty, days: rest.days_to_ship, sell, buy, brand: offer.brand ?? '',
        ...(!offer.live && typeof offer.copy_at === 'string' ? { copy_at: offer.copy_at } : {}) })
    }
  }
  // 05.12.2026 (пакет 167): строк більше не вирішує — він стоїть на всіх складах Автотехнікса й лише на одному складі
  // Омеги, тож за однакової ціни Омега завжди опинялась унизу. Тепер: ціна → Омега → де більше товару.
  const need = orderNumber(row.qty ?? '1') || 1
  const sorted = options.sort((a, b) => Number(b.qty >= need) - Number(a.qty >= need) || priceOrder(a.sell) - priceOrder(b.sell) || supplierRank(a.supplier) - supplierRank(b.supplier) || b.qty - a.qty || a.key.localeCompare(b.key))
  // 05.12.2026 (пакет 169, власник: «вибір складу Автотехнікс, Омега чи свій — це один пункт, Київ, Дніпро додавати не
  // треба… просто ціну Омеги чи Автотехнікса»): один пункт на постачальника — його найдешевший склад. Склад програма
  // запамʼятовує сама (ключ пункту), людині показуємо лише постачальника й ціни.
  return sorted.filter((option, at) => sorted.findIndex(item => item.supplier === option.supplier) === at)
}

/** Чи різні виробники серед пунктів: «MANN» і «MANN-FILTER» — той самий, марку тоді в підписі не пишемо. */
export function manyMakers(options: readonly LineSourceOption[]): boolean {
  return new Set(options.map(option => makerKey(option.brand))).size > 1
}

/** Скільки пунктів показати одразу, коли складів багато: найкращий склад кожного постачальника, і не менше п'яти пунктів. */
function shownCount(options: readonly LineSourceOption[]): number {
  return Math.max(SOURCES_SHOWN, new Set(options.map(option => option.supplier)).size)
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
  // Копійки — через кому, як скрізь у програмі («243,21 грн»).
  return (Number.isInteger(value) ? String(value) : value.toFixed(2).replace('.', ',')) + ' грн'
}
const qtyText = (qty: number) => Number.isInteger(qty) ? String(qty) : qty.toFixed(2)

/**
 * Підпис пункту: «Омега · 450 грн · закупка 380 грн». Закупку бачить лише той, кому дозволено.
 * 05.12.2026 (власник: «без строків поставки»; пакет 169: «Київ, Дніпро не треба… просто ціну»): ні складу, ні кількості,
 * ні строку — лише постачальник і ціни.
 */
export function sourceLabel(option: LineSourceOption, showPurchase = false, manyBrands = false, includeCopy = true): string {
  return [
    option.supplier + (manyBrands && option.brand ? ' ' + option.brand : ''),
    option.sell > 0 ? money(option.sell) : 'ціну не вказано',
    showPurchase && option.buy ? 'закупка ' + money(option.buy) : '',
    includeCopy ? quoteStamp(option.copy_at) : '',
  ].filter(Boolean).join(' · ')
}

/** Який пункт списку зараз вибрано в рядку: наш склад, склад постачальника чи «під замовлення» без складу. */
export function currentSourceKey(row: Pick<LineSourceRow, 'source_type' | 'supplier_id' | 'expected_date' | 'source_manual' | 'name_manual'> & { name?: string }, options: readonly LineSourceOption[], now = new Date(), supplierName = ''): string {
  if (row.source_type !== 'supplier') return 'warehouse'
  // 05.12.2026 (пакет 167): склад, який програма дописала до назви («… (Омега, Київ 3)»), — це і є вибраний пункт.
  // Раніше вибір не тримався: підключення постачальників не прив'язані до карток постачальників програми, і список
  // одразу повертався на «постачальника вкажу сам».
  // 05.12.2026 (пакет 169): пункт — постачальник, тож і хвіст назви — лише постачальник («… (Омега)»). Старі рядки
  // з містом («… (Омега, Київ 3)») теж упізнаємо.
  const noted = !row.source_manual && !row.name_manual && !row.supplier_id && !supplierName && notedSupplier(row.name ?? '', options.map(option => option.supplier))
  if (noted) return options.find(option => option.supplier === noted)?.key ?? 'supplier'
  if (!row.supplier_id && !supplierName) return 'supplier'
  const mine = options.find(option => !!row.supplier_id && option.supplier_id === row.supplier_id)
    ?? options.find(option => sameSupplierName(option.supplier, supplierName))
  void now
  return mine?.key ?? 'supplier'
}

/** Постачальник із хвоста назви, який дописала програма: «(Омега)» або старий «(Омега, Київ 1)». */
function notedSupplier(name: string, suppliers: readonly string[]): string | null {
  const base = name.trimEnd()
  const at = base.lastIndexOf(' (')
  if (!(at > 0 && base.endsWith(')'))) return null
  const inner = base.slice(at + 2, -1)
  return suppliers.find(supplier => sameSupplierName(inner.split(', ')[0], supplier)) ?? null
}

/** Хвіст назви «(Омега)», який програма дописала при виборі постачальника: при зміні постачальника міняємо і його. */
export function withoutSupplierNote(name: string, options: readonly LineSourceOption[], previous = '') {
  const base = name.trimEnd()
  return notedSupplier(base, [...options.map(option => option.supplier), previous]) ? base.slice(0, base.lastIndexOf(' (')) : name
}

function withSupplierNote(name: string, option: LineSourceOption, suppliers: readonly string[]): string {
  let base = name.trimEnd()
  if (notedSupplier(base, suppliers)) base = base.slice(0, base.lastIndexOf(' ('))
  if (option.supplier_id) return base
  return (base + ' (' + option.supplier + ')').slice(0, 300)
}

/**
 * Що змінюється в рядку, коли вибрано склад постачальника: постачальник, очікувана дата, закупка й ціна продажу.
 * У рядка з нашою карткою ціна продажу — картки: її лише піднімаємо, якщо вона нижча за нову закупку
 * (правило власника: товар не відпускається нижче закупівельної ціни). Назву, введену вручну, не чіпаємо.
 */
export function sourcePatch(row: LineSourceRow, option: LineSourceOption, options: readonly LineSourceOption[], now = new Date()) {
  const suppliers = [...new Set(options.map(item => item.supplier))]
  const quoteBuy = row.buy_manual ? null : option.buy
  const buyKop = quoteBuy ?? Math.round((orderNumber(row.buy_price ?? '0') || 0) * 100)
  const currentSell = Math.round((orderNumber(row.sell_price) || 0) * 100)
  // Зміна джерела сама не здешевлює рядок і не переписує погоджену ціну.
  const sell = Math.max(currentSell, option.sell, buyKop)
  const keepPrice = row.sell_manual || sell === currentSell
  return {
    source_type: 'supplier' as const,
    supplier_id: option.supplier_id ?? '',
    // Картки постачальника в програмі ще немає — бланк знайде або створить її за назвою (useLineSupplierHints.ts).
    supplier_hint: option.supplier_id ? '' : option.supplier,
    expected_date: expectedDate(option.days, now),
    ...(quoteBuy ? { buy_price: kopecksToHryvnia(quoteBuy) } : {}),
    // Ціна від постачальника — це ціна за сіткою: зміна закупки її перерахує (orderLineAutoPrice.ts).
    ...(keepPrice || !(sell > 0) ? {} : { sell_price: kopecksToHryvnia(sell), sell_auto: !row.product_id }),
    ...(row.name_manual || row.product_id || !row.name.trim() ? {} : {
      name: withSupplierNote(row.name, option, suppliers),
      // Позначку для незв'язаного постачальника додав бланк, тож після прив'язки її можна зняти.
      ...(!option.supplier_id ? { name_manual: false } : {}),
    }),
  }
}

/**
 * 05.12.2026 (пакет 170, рекомендація 1, слово власника «все подобається, роби»): новий рядок «під замовлення» без
 * постачальника й без закупки, а постачальники цей номер мають, — програма сама ставить найдешевшого (перший пункт).
 * Було: наша картка без залишку (OC90) стояла на «постачальника вкажу сам», навіть коли в Автотехнікса товар є.
 * Збережені позиції (є id), рядки з уже вписаною закупкою й вибір людини («вкажу сам») не чіпаємо.
 */
export function autoSourceOption(row: LineSourceRow & { id?: string }, options: readonly LineSourceOption[], currentKey: string): LineSourceOption | null {
  if (row.source_manual || row.article_warning || row.id || row.buy_manual || row.source_type !== 'supplier' || currentKey !== 'supplier' || row.supplier_id || row.supplier_hint) return null
  // Закупка нашої картки — від минулого приходу, а не від постачальника цього замовлення: її не вважаємо вписаною людиною.
  if (!row.product_id && (orderNumber(row.buy_price ?? '0') || 0) > 0) return null
  if (manyMakers(options)) return null
  const need = orderNumber(row.qty ?? '1') || 1
  return options.find(option => option.qty >= need) ?? null
}

/** У картки без залишку вже є відповідь постачальника. Не чекаємо другого пошуку в рядку. */
export function cardWithSource<T extends LineSourceRow>(row:T, offers:readonly SupplierOffer[]):T {
  if (row.source_type!=='supplier' || !row.product_id || !offers.length) return row
  const options=lineSourceOptions(row,offers)
  const source=autoSourceOption(row,options,'supplier')
  return source ? {...row,...sourcePatch(row,source,options)} : row
}

/**
 * Підказка біля вибраного пункту — щоб дешевший склад було видно, не відкриваючи список: «є дешевше на 40 грн: GPL ПЛТВ».
 * 05.12.2026: про строки («довше на 2 дн.», «є швидше…») не пишемо — власник: «без строків поставки, ми їх і так знаємо».
 */
export function sourceHint(currentKey: string, options: readonly LineSourceOption[], ourStock = 0, need = 1): string {
  const current = options.find(option => option.key === currentKey)
  if (current && current.qty < need) {
    const stock = 'Доступно ' + qtyText(current.qty) + ' з ' + qtyText(need) + ' шт'
    // One matching make and one warehouse with all units. Never join unrelated parts or locations.
    const other = options.find(option => option.qty >= need && option.sell > 0 &&
      makerKey(option.brand) === makerKey(current.brand))
    if (!other) return stock
    return [stock, other.supplier + ' має ' + qtyText(other.qty) + ' шт по ' + money(other.sell), quoteStamp(other.copy_at)].filter(Boolean).join(' · ')
  }
  if (currentKey !== 'warehouse' && ourStock > 0) return 'Є на нашому складі: ' + qtyText(ourStock) + ' шт'
  if (!current || !(current.sell > 0)) return ''
  const cheapest = options.find(option => option.qty >= need && option.sell > 0 && option.sell < current.sell)
  return cheapest ? ['Є дешевше на ' + money(current.sell - cheapest.sell) + ': ' + cheapest.supplier, quoteStamp(cheapest.copy_at)].filter(Boolean).join(' · ') : ''
}

/**
 * Пункти, які показуємо одразу: найкращий склад кожного постачальника й вибраний зараз (щоб він не зник під «показати
 * ще»). Складів небагато (до п'яти) — показуємо всі.
 */
export function shownSources(options: readonly LineSourceOption[], currentKey: string, all: boolean): LineSourceOption[] {
  if (all || options.length <= SOURCES_SHOWN) return [...options]
  const head = options.slice(0, shownCount(options))
  const current = options.find(option => option.key === currentKey)
  return current && !head.includes(current) ? [...head, current] : head
}

/** Рядок із нашої картки, вибраної в списку «Де взяти»: зі складу, ціни картки; кількість лишається. */
export function warehouseCardPatch(row: Pick<LineSourceRow, 'name' | 'name_manual' | 'sell_manual' | 'buy_manual'> & { id?: string }, product: Product) {
  return {
    product_id: product.id, core_deposit_amount: product.requires_core_return ? product.core_deposit_amount : undefined, stock: availableStock(product), article_warning: '', photo_data_url: '', supplier_hint: '', source_type: 'warehouse' as const, supplier_id: '', expected_date: '',
    item_type: 'product' as const, item_status: 'pending' as const,
    ...(row.sell_manual ? {} : { sell_price: kopecksToHryvnia(product.retail_price), sell_auto: false }),
    ...(row.buy_manual ? {} : { buy_price: product.purchase_price ? kopecksToHryvnia(product.purchase_price) : '0' }),
    ...((row.name_manual ?? !!row.id) && row.name.trim() ? {} : { name: product.name }),
  }
}

/**
 * Рядки бланка після вибору нашого складу в рядку без картки. Якщо ця картка вже є в іншому рядку — кількість
 * додається туди, а цей рядок прибирається (дві позиції однієї картки плутали б бронь).
 */
export function lineWithOurCard<T extends LineSourceRow & { qty: string }>(rows: readonly T[], index: number, product: Product): T[] {
  const row = rows[index]
  if (!row) return [...rows]
  return applyCardToLine(rows, index, { ...row, ...warehouseCardPatch(row, product) })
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

/**
 * Артикул рядка з кодом виробника Автотехнікса через дефіс: «FG-71-36103-00» → FG і «71-36103-00» (12.12.2026, власник:
 * «я спеціально поставив дефіс, щоб не підтягувало прокладку… по-іншому не міг оформити замовлення»).
 * Лише коли після коду одразу цифра: у справжніх номерах літери через дефіс — частина номера (Moog «RE-BJ-2832»), і такі
 * рядки лишаються як були. А «RA-32127» (Alloid) збігся б із кодом JTC лише за умови, що JTC має саме цей номер.
 */
export function makerCodedSku(sku: string | null | undefined): { maker: string; number: string } | null {
  const text = String(sku ?? '').trim()
  const at = text.indexOf('-')
  if (at < 2 || at > 5) return null
  const maker = text.slice(0, at).toUpperCase()
  const number = text.slice(at + 1).trim()
  if (!/^[A-Z]+$/.test(maker) || !Object.prototype.hasOwnProperty.call(MAKER_CODES, maker)) return null
  return /^\d/.test(number) && codeKey(number).length >= 3 ? { maker, number } : null
}

/** Як питати постачальників за артикулом рядка: код виробника — окремим словом, як у прайсі Автотехнікса. */
export function supplierQueryOfSku(sku: string): string {
  const coded = makerCodedSku(sku)
  return coded ? coded.maker + ' ' + coded.number : sku.trim()
}

/** Товари постачальників і наші картки для номера. Без зв'язку — порожньо з позначкою offline (рядок працює й так). */
export function loadLineSources(sku: string, deps: LineSourceDeps): Promise<LineSourceData> {
  const key = codeKey(sku)
  if (key.length < 3) return Promise.resolve({ offers: [], ours: [], offline: false })
  const now = (deps.now ?? Date.now)()
  const known = cache.get(key)
  if (known && now - known.at < CACHE_MS) return known.data
  const data = Promise.all([
    // «FG-71-36103-00» питаємо так, як пише Автотехнікс («FG 71-36103-00»): тоді сервер шукає номер без коду.
    deps.searchOffers(supplierQueryOfSku(sku)).then(offers => ({ offers, failed: false }), () => ({ offers: [] as SupplierOffer[], failed: true })),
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
