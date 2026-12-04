import type { Product } from '@/types/product'
import { articleQuery, brandMatches } from './articleQuery'
import { codeKey } from './orderAvailabilityModel'
import { availableStock } from './orderUx'
import type { SupplierOffer, SupplierOfferPick } from './SupplierOfferSuggestions'

/**
 * Назва за артикулом у бланку замовлення (30.11.2026, слово власника: «вбиваємо артикул CTR або ман-фільтр W79 — і з
 * бази підтягується назва… щоб ми могли чисто копіювати і вставляти артикули»).
 *
 * Два випадки:
 *  - у рядку «під замовлення» замість назви вписали артикул — назву, виробника, ціну й постачальника беремо з бази
 *    товарів постачальників (Омега, GPL — та сама, що віддається сайту);
 *  - вставили список артикулів (по одному в рядку) — кожен стає позицією: спершу наш склад, потім постачальники;
 *    чого немає ніде — рядок із самим артикулом, щоб нічого не загубилось.
 * Платний помічник тут не використовується: лише пошук за номером.
 */

/** У запиті є номер деталі (може бути разом зі словом-виробником): «W79», «ман W79», «CTR CBKK-10». Не назва словами. */
export function mentionsArticle(query: string): boolean {
  const words = query.trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= 5 && articleQuery(query).needles.length > 0
}

export const ARTICLE_LIST_MAX = 40

/**
 * Список артикулів із вставленого тексту: щонайменше два непорожні рядки, і КОЖЕН — артикул (не довше 60 знаків).
 * Інакше null: це кошик чи довільний текст — його розбирає інший шлях (скриншот/текст кошика).
 */
export function articleLines(text: string): string[] | null {
  const lines = String(text ?? '').split(/\r?\n/).map(line => line.replace(/\t+/g, ' ').trim()).filter(Boolean)
  if (lines.length < 2 || lines.length > ARTICLE_LIST_MAX) return null
  return lines.every(line => line.length <= 60 && mentionsArticle(line)) ? lines : null
}

/** Наша картка саме з цим номером (точний збіг артикула після прибирання знаків). */
export function exactOurs(query: string, products: readonly Product[]): Product | null {
  const { needles, brands } = articleQuery(query)
  const hits = products.filter(product => { const sku = codeKey(product.sku); return sku.length >= 3 && needles.includes(sku) })
  if (!hits.length) return null
  // Той самий номер у кількох карток: спершу названий виробник, потім та, що є на складі.
  const rank = (product: Product) => (brandMatches(product.name, brands) || brands.some(brand => codeKey(product.name).includes(brand)) ? 2 : 0) + (availableStock(product) > 0 ? 1 : 0)
  return [...hits].sort((a, b) => rank(b) - rank(a))[0]
}

/**
 * 02.12.2026 (власник: «у замовленні за артикулом не підтягує номенклатуру з бази за крос-номерами»): номер, вписаний у
 * рядок, — крос-номер нашої картки (у її артикулі й назві його немає). Каса вже знаходить таку картку пошуком; беремо її,
 * якщо вона одна, або одна з них є на складі. Кілька різних карток на складі — не вгадуємо (лишається пошук угорі).
 */
export function crossOurs(query: string, products: readonly Product[]): Product | null {
  const { needles } = articleQuery(query)
  if (!needles.length) return null
  const byCross = products.filter(product => {
    const sku = codeKey(product.sku), name = codeKey(product.name)
    return !needles.some(needle => needle.length >= 3 && (sku.includes(needle) || name.includes(needle)))
  })
  if (byCross.length === 1) return byCross[0]
  const inStock = byCross.filter(product => availableStock(product) > 0)
  return inStock.length === 1 ? inStock[0] : null
}

/**
 * 02.12.2026: наша картка, у НАЗВІ якої цей номер окремим словом («… MANN W67/1»), а в полі артикулу — внутрішній код
 * (77282). Так названо більшість карток (правило «Назва + артикул»). Окреме слово — щоб W67 не брав W67/1.
 * Одна така картка — вона; кілька — та, що одна є на складі; інакше не вгадуємо.
 */
export function nameOurs(query: string, products: readonly Product[]): Product | null {
  const { needles } = articleQuery(query)
  const hits = products.filter(product => product.name.split(/\s+/).some(word => { const key = codeKey(word); return key.length >= 3 && needles.includes(key) }))
  if (hits.length === 1) return hits[0]
  const inStock = hits.filter(product => availableStock(product) > 0)
  return inStock.length === 1 ? inStock[0] : null
}

/** Наша картка за номером: спершу та, що є на складі (артикул → назва → крос), інакше будь-яка знайдена. */
export function pickOurs(query: string, products: readonly Product[]): Product | null {
  const found = [exactOurs(query, products), nameOurs(query, products), crossOurs(query, products)]
  return found.find(product => product && availableStock(product) > 0) ?? found.find(Boolean) ?? null
}

/** Товар постачальника для рядка: сервер уже поставив точний номер і названого виробника першими. Найшвидший склад із залишком. */
export function offerPick(offers: readonly SupplierOffer[]): SupplierOfferPick | null {
  const offer = offers.find(item => item.total_qty > 0) ?? offers[0]
  if (!offer) return null
  return { offer, warehouse: offer.stock.find(line => line.qty > 0) ?? null }
}

export type ArticleFill =
  | { kind: 'ours'; query: string; product: Product }
  | { kind: 'offer'; query: string; pick: SupplierOfferPick }
  /** offline — постачальників спитати не вдалося (немає зв'язку): це не «не знайдено». */
  | { kind: 'none'; query: string; offline?: boolean }

export interface ArticleLookupDeps {
  searchOurs: (query: string) => Promise<Product[]>
  searchOffers: (query: string) => Promise<SupplierOffer[]>
}

/**
 * Що підставити за одним артикулом. Наш товар на складі — перший (не замовляти те, що лежить на полиці);
 * далі товар постачальника; далі наша картка без залишку; інакше — нічого.
 * Збій пошуку (немає зв'язку) не зупиняє решту: така позиція повертається як «не знайдено».
 */
export async function resolveArticle(query: string, deps: ArticleLookupDeps): Promise<ArticleFill> {
  // У нашій базі шукаємо сам номер, без слова-виробника («ман W79» → W79); без такого слова — як набрали
  // (пошук каси сам розуміє пробіли й дефіси: «0 986 452 041», «OC-90»).
  const { needles, brands } = articleQuery(query)
  const needle = brands.length ? (needles[1] ?? needles[0] ?? query) : query.trim()
  const found = await deps.searchOurs(needle).catch(() => [] as Product[])
  const ours = pickOurs(query, found)
  if (ours && availableStock(ours) > 0) return { kind: 'ours', query, product: ours }
  let offline = false
  const pick = offerPick(await deps.searchOffers(query).catch(() => { offline = true; return [] }))
  if (pick) return { kind: 'offer', query, pick }
  if (ours) return { kind: 'ours', query, product: ours }
  return offline ? { kind: 'none', query, offline: true } : { kind: 'none', query }
}

/** Підсумок для людини після вставки списку. */
export function articleListSummary(fills: readonly ArticleFill[]): string {
  const count = (kind: ArticleFill['kind']) => fills.filter(fill => fill.kind === kind).length
  const offline = fills.filter(fill => fill.kind === 'none' && fill.offline).length, missing = count('none') - offline
  const parts = [count('ours') ? `з нашого складу — ${count('ours')}` : '', count('offer') ? `від постачальників — ${count('offer')}` : '',
    missing ? `не знайдено — ${missing} (лишились артикулом, допишіть назву)` : '',
    offline ? `немає зв'язку з базою постачальників — ${offline} (лишились артикулом)` : ''].filter(Boolean)
  return `Додано позицій: ${fills.length}. ${parts.join(', ')}.`
}

/** Чи варто шукати назву для рядка: рядок «під замовлення» без картки й без артикула, а в назві — номер деталі. */
export function shouldFillName(row: { id?: string; name: string; sku: string; product_id?: string | null; supplier_id?: string; buy_price?: string; name_manual?: boolean }): boolean {
  // 04.12.2026: назву стерли хрестиком і вводять вручну — не підставляємо.
  if (row.name_manual) return false
  // Лише НОВИЙ порожній рядок: збережений рядок, рядок із постачальником чи закупкою людина вже заповнила сама — не чіпаємо.
  if (row.id || row.product_id || row.sku.trim() || (row.supplier_id ?? '').trim() || Number(String(row.buy_price ?? '0').replace(',', '.')) > 0) return false
  const name = row.name.trim()
  return name.length <= 60 && name.split(/\s+/).length <= 3 && mentionsArticle(name)
}

/**
 * 03.12.2026 (власник: «у замовленнях за артикулом не підтягує назву товару»): номер вписали в поле «Артикул / OEM»,
 * а назва порожня — раніше назву шукали лише з поля назви. Той самий новий рядок без картки, постачальника й закупки.
 */
export function shouldFillFromSku(row: { id?: string; name: string; sku: string; product_id?: string | null; supplier_id?: string; buy_price?: string; name_manual?: boolean }): boolean {
  // 04.12.2026: назву стерли хрестиком і вводять вручну — не підставляємо.
  if (row.name_manual) return false
  if (row.id || row.product_id || (row.supplier_id ?? '').trim() || Number(String(row.buy_price ?? '0').replace(',', '.')) > 0) return false
  const sku = row.sku.trim(), name = row.name.trim()
  if (!sku || sku.length > 60) return false
  return (!name || name === sku) && mentionsArticle(sku)
}

/**
 * Чи можна замінити вписане людиною на знайдений товар. Чистий номер («W79») — так. Номер зі словом («ман W79»,
 * «Лампа H7», «Масло 5W40») — лише коли це слово схоже на виробника знайденого товару: інакше слово було назвою,
 * а збіг номера випадковий, і заміна зіпсувала б рядок.
 */
export function safeToReplaceName(query: string, pick: SupplierOfferPick): boolean {
  const { brands } = articleQuery(query)
  return brands.length === 0 || brandMatches(pick.offer.brand, brands)
}

/** Чи вписано самий номер, без слів: лише тоді «не знайдено» варте повідомлення (для «Лампа H7» мовчимо). */
export function isBareArticle(query: string): boolean {
  return articleQuery(query).brands.length === 0 && mentionsArticle(query)
}

/** Запит, за яким варто питати постачальників: чистий артикул або артикул зі словом-виробником. */
export function isArticleQuery(query: string, looksLikeArticle: (query: string) => boolean): boolean {
  const text = query.trim()
  return looksLikeArticle(text) || mentionsArticle(text)
}
