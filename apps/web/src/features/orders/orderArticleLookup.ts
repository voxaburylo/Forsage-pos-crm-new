import type { Product } from '@/types/product'
import { articleQuery, brandMatches } from './articleQuery'
import { explicitMaker } from './orderMakerHint'
import { codeKey } from './orderAvailabilityModel'
import { availableStock } from './orderUx'
import { bestOfferPick } from './orderSupplierRank'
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
function matchesRequestedMaker(query: string, product: Product): boolean {
  const { brands } = articleQuery(query)
  if (!brands.length || codeKey(query) === codeKey(product.sku)) return true
  const maker = explicitMaker(query) ?? brands[brands.length - 1]
  const hints = [maker === 'КОРТЕКО' ? 'CORTECO' : maker]
  if (product.brand?.name) return brandMatches(product.brand.name, hints)
  return product.name.split(/[^\p{L}\p{N}-]+/u).some(word =>
    codeKey(word).length >= 2 && brandMatches(word, hints))
}

export function exactOurs(query: string, products: readonly Product[]): Product | null {
  const { needles, brands } = articleQuery(query)
  const hits = products.filter(product => { const sku = codeKey(product.sku); return sku.length >= 3 && needles.includes(sku) && matchesRequestedMaker(query, product) })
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
    // Наявність інших кросів чи збіг окремих слів не підтверджують запитаний номер.
    if (!needles.includes(codeKey(product.matched_cross_number))) return false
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
  const hits = products.filter(product => product.name.split(/\s+/).some(word => {
    const key = codeKey(word)
    return key.length >= 3 && (needles.includes(key) || needles.some(needle => gluedNumber(key, needle)))
  }))
  if (hits.length === 1) return hits[0]
  const inStock = hits.filter(product => availableStock(product) > 0)
  return inStock.length === 1 ? inStock[0] : null
}

/**
 * 04.12.2026: номер у назві картки приклеєний до виробника без пробілу («… Corteco12011455», картка 87823) — окремим
 * словом він не збігався, і замість цієї картки бралась чужа, знайдена за кросом. Беремо лише довгий номер, що
 * починається з цифри, а перед ним — самі літери: «1330» не бере «GDB1330» (там літери — частина артикула).
 */
export function gluedNumber(wordKey: string, needle: string): boolean {
  if (needle.length < 6 || !/^\d/.test(needle) || !wordKey.endsWith(needle)) return false
  const prefix = wordKey.slice(0, wordKey.length - needle.length)
  return prefix.length >= 2 && !/\d/.test(prefix)
}

/**
 * Наша картка за номером. Картка, що НЕСЕ цей номер (в артикулі або в назві), — це той товар, який назвали: з таких
 * спершу та, що є на складі. Картка, знайдена лише за крос-номером, — аналог: її беремо, коли своєї з таким номером
 * немає. 04.12.2026 (сальник Corteco 20011244B без залишку): раніше аналог на складі перебивав картку з точним
 * артикулом, і в рядок ставав інший товар (Elring).
 */
export function pickOurs(query: string, products: readonly Product[]): Product | null {
  const eligible = products.filter(product => matchesRequestedMaker(query, product))
  const own = [exactOurs(query, eligible), nameOurs(query, eligible)].filter((product): product is Product => product !== null)
  return own.find(product => availableStock(product) > 0) ?? own[0] ?? crossOurs(query, eligible)
}

/** Аналог на нашому складі для картки без залишку: одна інша картка, знайдена за цим номером як крос, і вона є. */
export function shelfAnalog(query: string, products: readonly Product[], picked: Product): Product | null {
  if (availableStock(picked) > 0) return null
  const cross = crossOurs(query, products)
  return cross && cross.id !== picked.id && availableStock(cross) > 0 ? cross : null
}

/** Що сказати людині, коли рядок став нашою карткою. */
export function oursMessage(product: Product, analog?: Product | null): string {
  const left = availableStock(product)
  if (left > 0) return `З нашого складу (${left} шт): ${product.name}`
  return `Наша картка, під замовлення: ${product.name}` + (analog ? `. Аналог є на нашому складі (${availableStock(analog)} шт): ${analog.name}` : '')
}

export type ArticleFill =
  /** analog — картки немає на складі, а її аналог (за крос-номером) на нашому складі є: кажемо про це людині. */
  | { kind: 'ours'; query: string; product: Product; analog?: Product }
  | { kind: 'offer'; query: string; pick: SupplierOfferPick }
  /**
   * offline — спитати не вдалося (немає зв'язку): це не «не знайдено». noTill — не відповіла сама каса (наш склад
   * не перевірено), інакше — база постачальників. analogs — самого номера немає ніде, але постачальники знайшли за ним
   * інші товари (аналоги за номером авто): у рядок їх не підставляємо, людина вибирає сама (стрілка зліва від назви).
   */
  | { kind: 'none'; query: string; offline?: boolean; noTill?: boolean; analogs?: boolean; insufficient?: boolean }

export interface ArticleLookupDeps {
  searchOurs: (query: string) => Promise<Product[]>
  searchOffers: (query: string) => Promise<SupplierOffer[]>
}

/**
 * Що підставити за одним артикулом. 04.12.2026 (власник про сальник Corteco на ПК менеджера: «він має брати інформацію
 * з каси, не з сервера»): наша картка — з каси й ОДРАЗУ, є вона на складі чи ні; сервер постачальників не питаємо.
 * Раніше для картки без залишку спершу чекали сервер (до 10 с, а з ПК менеджера — через головний ПК) і брали товар
 * постачальника замість своєї картки. Постачальника для такого рядка вибирають у списку «Де взяти».
 * Товар постачальника — лише коли нашої картки з таким номером немає. Збій пошуку не зупиняє решту списку.
 */
export async function resolveArticle(query: string, deps: ArticleLookupDeps, requested = 1): Promise<ArticleFill> {
  // У нашій базі шукаємо сам номер, без слова-виробника («ман W79» → W79); без такого слова — як набрали
  // (пошук каси сам розуміє пробіли й дефіси: «0 986 452 041», «OC-90»).
  const { needles, brands } = articleQuery(query)
  const needle = brands.length ? (needles[1] ?? needles[0] ?? query) : query.trim()
  let noTill = false
  const found = await deps.searchOurs(needle).catch(() => { noTill = true; return [] as Product[] })
  const ours = pickOurs(query, found)
  if (ours) {
    const analog = shelfAnalog(query, found, ours)
    return analog ? { kind: 'ours', query, product: ours, analog } : { kind: 'ours', query, product: ours }
  }
  let offline = false
  const offers = await deps.searchOffers(query).catch(() => { offline = true; return [] as SupplierOffer[] })
  // 05.12.2026 (пакет 167): лише товар саме з цим номером, найдешевший; за рівної ціни — Омега (orderSupplierRank.ts).
  const pick = bestOfferPick(query, offers, requested)
  if (pick && requested > 1 && (pick.warehouse?.qty ?? 0) < requested) return { kind: 'none', query, insufficient: true }
  if (pick) return { kind: 'offer', query, pick }
  if (offers.length) return { kind: 'none', query, analogs: true }
  // Каса не відповіла — це теж не «не знайдено»: наш склад не перевірено, запит можна повторити.
  if (noTill) return { kind: 'none', query, offline: true, noTill: true }
  return offline ? { kind: 'none', query, offline: true } : { kind: 'none', query }
}

/**
 * Пам'ять пошуків бланка: один пошук на рядок і номер, і запам'ятовуємо лише справжнє «не знайдено».
 * 04.12.2026: раніше «вже шуканим» ставав КОЖЕН номер ще до відповіді. Якщо рядок встигали змінити, поки йшов пошук
 * (а з ПК менеджера він чекав сервер), або зв'язок із касою обривався, — вдруге за цим номером не підтягувалось нічого.
 */
export function createArticleMemory() {
  const missed = new Set<string>(), pending = new Set<string>()
  return {
    /** mark — що шукаємо («W79» чи «sku:W79»), key — рядок бланка. null — такий пошук уже йде або номера точно немає. */
    async find(mark: string, key: string, query: string, deps: ArticleLookupDeps, requested = 1): Promise<ArticleFill | null> {
      const flight = key + '|' + mark
      if (missed.has(mark) || pending.has(flight)) return null
      pending.add(flight)
      try {
        const fill = await resolveArticle(query, deps, requested)
        if (fill.kind === 'none' && !fill.offline && !fill.insufficient) missed.add(mark)
        return fill
      } finally { pending.delete(flight) }
    },
    /** Більше не шукати (номера немає або знайдене не підходить рядку). */
    skip(mark: string) { missed.add(mark) },
    /** Цей номер уже шукали, і його немає ніде. */
    isMissed(mark: string) { return missed.has(mark) },
  }
}

/** Що сказати, коли за номером нічого не підставлено. bare — вписано самий номер (для «Лампа H7» про «не знайдено» мовчимо). */
export function noneMessage(fill: { query: string; offline?: boolean; noTill?: boolean; analogs?: boolean }, where: string): string {
  if (fill.analogs && articleQuery(fill.query).brands.length) return 'Не підтверджено виробника для «' + fill.query + '». Виберіть товар у пошуку.'
  if (fill.analogs) return `Товару з номером «${fill.query}» немає ні в нас, ні в постачальників, але є аналоги — стрілка зліва від назви рядка.`
  if (fill.noTill) return `Каса не відповіла на пошук «${fill.query}» — наш склад не перевірено. Спробуйте ще раз.`
  if (fill.offline) return `Немає зв'язку з базою постачальників — назву для «${fill.query}» не підставлено. Допишіть вручну або спробуйте пізніше.`
  return `«${fill.query}» не знайдено ${where} — допишіть назву вручну.`
}

/** Підсумок для людини після вставки списку. */
export function articleListSummary(fills: readonly ArticleFill[]): string {
  const count = (kind: ArticleFill['kind']) => fills.filter(fill => fill.kind === kind).length
  const noTill = fills.filter(fill => fill.kind === 'none' && fill.noTill).length
  const offline = fills.filter(fill => fill.kind === 'none' && fill.offline && !fill.noTill).length, missing = count('none') - offline - noTill
  const shelf = fills.filter(fill => fill.kind === 'ours' && availableStock(fill.product) > 0).length, cards = count('ours') - shelf
  const parts = [shelf ? `з нашого складу — ${shelf}` : '', cards ? `наші картки під замовлення — ${cards}` : '', count('offer') ? `від постачальників — ${count('offer')}` : '',
    missing ? `не знайдено — ${missing} (лишились артикулом, допишіть назву)` : '',
    offline ? `немає зв'язку з базою постачальників — ${offline} (лишились артикулом)` : '',
    noTill ? `каса не відповіла — ${noTill} (лишились артикулом, наш склад не перевірено)` : ''].filter(Boolean)
  return `Додано позицій: ${fills.length}. ${parts.join(', ')}.`
}

// 05.12.2026 (пакет 167): коли шукати номер, вписаний у рядок, — orderLineRefill.ts (refillQuery): тепер і в заповненому рядку.

/**
 * Чи можна замінити вписане людиною на знайдений товар. Чистий номер («W79») — так. Номер зі словом («ман W79»,
 * «Лампа H7», «Масло 5W40») — лише коли це слово схоже на виробника знайденого товару: інакше слово було назвою,
 * а збіг номера випадковий, і заміна зіпсувала б рядок.
 */
export function safeToReplaceName(query: string, pick: SupplierOfferPick): boolean {
  const { brands } = articleQuery(query)
  // 05.12.2026 (пакет 167, перевірка у вікні): «VKMA 95676» — це весь номер товару SKF, а не слово й номер; раніше
  // рядок лишався без назви, бо «VKMA» не схоже на «SKF». Увесь вписаний текст збігся з номером — заміна безпечна.
  if (codeKey(query) === codeKey(pick.offer.number)) return true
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
