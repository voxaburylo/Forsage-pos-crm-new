import { api } from '@/lib/api'
import type { Product } from '@/types/product'
import { lookupFactoryBarcode, type FactoryArticle } from '@/features/inventory/factoryBarcode'
import { brandMatches } from '@/features/orders/articleQuery'
import { MAKER_CODES } from '@/features/orders/makerCodes'
import { codeKey } from '@/features/orders/orderAvailabilityModel'
import { gluedNumber } from '@/features/orders/orderArticleLookup'
import { sameSupplierName } from '@/features/orders/orderSupplierRank'
import type { LineItem } from './invoiceFormModel'

/**
 * Скан у приході, коли такого штрихкоду в наших картках немає (26.12.2026, слово власника: «якщо ми приходимо товар і
 * скануємо його, і в Autotechnics є штрих-код, то назву і ціну підтягує з Autotechnics по API»).
 * Назву й артикул дає прайс (одразу, і без інтернету), ціну — окремим запитом: головний ПК питає Автотехнікс напряму.
 */
export const BARCODE_FILL_SUPPLIER = 'Автотехнікс'

export type BarcodeFound =
  | { kind: 'none' }
  /** Один штрихкод у кількох товарів — не вгадуємо. */
  | { kind: 'many'; numbers: string[] }
  | { kind: 'one'; article: FactoryArticle; productIds: string[] }

export async function findBarcodeItem(code: string): Promise<BarcodeFound> {
  const keys = await lookupFactoryBarcode(code)
  const articles = keys?.articles.filter(article => sameSupplierName(article.supplier, BARCODE_FILL_SUPPLIER)) ?? []
  if (!keys || !articles.length) return { kind: 'none' }
  if (articles.length > 1) return { kind: 'many', numbers: articles.map(article => article.number) }
  return { kind: 'one', article: articles[0], productIds: keys.productIds }
}

const plain = (value: string) => value.normalize('NFKC').toLocaleLowerCase('uk-UA').replace(/[^\p{L}\p{N}]/gu, '')

/** Назва за правилом власника — «Назва + артикул» (з виробником), щоб товар знаходився пошуком. Нічого не повторюємо. */
export function barcodeRow(article: Pick<FactoryArticle, 'number' | 'brand' | 'name'>): Pick<LineItem, 'product_name' | 'sku'> {
  let name = article.name.trim()
  for (const part of [article.brand, article.number]) if (part && !plain(name).includes(plain(part))) name = (name + ' ' + part.trim()).trim()
  return { product_name: name, sku: article.number.trim() }
}

/** Номер стоїть в артикулі картки або в її назві окремими словами («802 462» — двома): W67 не бере W67/1. */
function hasNumber(product: Product, number: string): boolean {
  if (codeKey(product.sku) === number) return true
  // Артикул у картці буває з кодом виробника, як у накладній Автотехнікса: «AJ 24018400».
  const words = [product.sku, product.name].flatMap(text => [...String(text ?? '').split(/\s+/).map(codeKey).filter(Boolean), ''])
  return words.some((word, start) => {
    if (gluedNumber(word, number)) return true
    let joined = ''
    for (const next of words.slice(start, start + 4)) { if (!next) return false; if ((joined += next) === number) return true }
    return false
  })
}

/** Виробник видно з картки: у полі бренду або словом у назві. Той самий номер іншого виробника — інший товар. */
function hasMaker(product: Product, maker: string): boolean {
  if (product.brand?.name) return brandMatches(product.brand.name, [maker])
  const words = (product.sku + ' ' + product.name).split(/[^\p{L}\p{N}-]+/u)
  // Код виробника Автотехнікса («AJ», «LK») — лише за таблицею, і лише окремим словом.
  if (words.some(word => Object.prototype.hasOwnProperty.call(MAKER_CODES, codeKey(word)) && brandMatches(maker, [codeKey(word)]))) return true
  return codeKey(product.name).includes(maker) || words.some(word => codeKey(word).length >= 3 && brandMatches(word, [maker]))
}

/** Наша картка з цим самим номером і виробником, хоч штрихкод у ній інший: другу таку саму не створюємо. */
export function ownCardFor(article: Pick<FactoryArticle, 'number' | 'brand'>, products: readonly Product[]): Product | null {
  const number = codeKey(article.number), maker = codeKey(article.brand)
  if (number.length < 3 || !maker) return null
  const hits = products.filter(product => hasNumber(product, number) && hasMaker(product, maker))
  return hits.find(product => codeKey(product.sku) === number) ?? hits[0] ?? null
}

/**
 * Картка з цим номером, у якій виробника не видно або він інший: можливо, той самий товар. Не вибираємо самі, лише
 * попереджаємо, щоб не завести другу картку. Короткі й суто цифрові номери не рахуємо — збіг випадковий.
 */
export function similarCard(article: Pick<FactoryArticle, 'number'>, products: readonly Product[]): Product | null {
  const number = codeKey(article.number)
  return number.length >= 5 && /\p{L}/u.test(number) && /\d/.test(number) ? products.find(product => hasNumber(product, number)) ?? null : null
}

export interface BarcodePrice { purchase: number; retail: number }

/** Ціна товару за штрихкодом; null — невідома або закупку цьому працівникові не показують. */
export async function barcodePrice(code: string): Promise<BarcodePrice | null> {
  try {
    const answer = await api.get<{ data: { offers: Array<{ purchase_price?: number; retail_price?: number }> } | null }>(
      '/api/v1/supplier-offers/barcode-price?q=' + encodeURIComponent(code), { silent: true, timeoutMs: 10_000 })
    const offers = answer.data?.offers ?? []
    const purchase = Number(offers[0]?.purchase_price), retail = Number(offers[0]?.retail_price)
    if (offers.length !== 1 || !Number.isSafeInteger(purchase) || purchase <= 0) return null
    return { purchase, retail: Number.isSafeInteger(retail) && retail >= purchase ? retail : 0 }
  } catch { return null }
}

/** Ціну ставимо лише в порожнє: набране людиною, поки ми питали, лишається. */
export function withBarcodePrice(item: LineItem, code: string, price: BarcodePrice): LineItem {
  if (item.product_id || item.barcode !== code || item.purchase_price > 0) return item
  return { ...item, purchase_price: price.purchase, total: Math.round(item.qty * price.purchase), retail_price: item.retail_price > 0 ? item.retail_price : price.retail }
}
