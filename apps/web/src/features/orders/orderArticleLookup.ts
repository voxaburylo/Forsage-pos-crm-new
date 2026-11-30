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

/** Товар постачальника для рядка: сервер уже поставив точний номер і названого виробника першими. Найшвидший склад із залишком. */
export function offerPick(offers: readonly SupplierOffer[]): SupplierOfferPick | null {
  const offer = offers.find(item => item.total_qty > 0) ?? offers[0]
  if (!offer) return null
  return { offer, warehouse: offer.stock.find(line => line.qty > 0) ?? null }
}

export type ArticleFill =
  | { kind: 'ours'; query: string; product: Product }
  | { kind: 'offer'; query: string; pick: SupplierOfferPick }
  | { kind: 'none'; query: string }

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
  const ours = exactOurs(query, await deps.searchOurs(needle).catch(() => []))
  if (ours && availableStock(ours) > 0) return { kind: 'ours', query, product: ours }
  const pick = offerPick(await deps.searchOffers(query).catch(() => []))
  if (pick) return { kind: 'offer', query, pick }
  return ours ? { kind: 'ours', query, product: ours } : { kind: 'none', query }
}

/** Підсумок для людини після вставки списку. */
export function articleListSummary(fills: readonly ArticleFill[]): string {
  const count = (kind: ArticleFill['kind']) => fills.filter(fill => fill.kind === kind).length
  const parts = [count('ours') ? `з нашого складу — ${count('ours')}` : '', count('offer') ? `від постачальників — ${count('offer')}` : '',
    count('none') ? `не знайдено — ${count('none')} (лишились артикулом, допишіть назву)` : ''].filter(Boolean)
  return `Додано позицій: ${fills.length}. ${parts.join(', ')}.`
}

/** Чи варто шукати назву для рядка: рядок «під замовлення» без картки й без артикула, а в назві — номер деталі. */
export function shouldFillName(row: { name: string; sku: string; product_id?: string | null }): boolean {
  return !row.product_id && !row.sku.trim() && row.name.trim().length <= 60 && mentionsArticle(row.name)
}

/** Запит, за яким варто питати постачальників: чистий артикул або артикул зі словом-виробником. */
export function isArticleQuery(query: string, looksLikeArticle: (query: string) => boolean): boolean {
  const text = query.trim()
  return looksLikeArticle(text) || mentionsArticle(text)
}
