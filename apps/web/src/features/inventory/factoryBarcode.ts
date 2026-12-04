import { api } from '@/lib/api'

/**
 * 04.12.2026, слово власника: «Підвʼяжи штрихкоди до товарів. Це зручно, коли прийшло замовлення, — збирати замовлення
 * за штрихкодами».
 *
 * Сканер читає заводський штрихкод з коробки. У нашої картки на наклейці внутрішній код (у товару лише один штрихкод —
 * правило власника від 03.12), а в позиції «під замовлення» картки часто взагалі немає — лише артикул постачальника.
 * Тому, коли прямого збігу немає, питаємо сервер: який товар постачальника (Омега, Автотехнікс) має цей штрихкод.
 * Його номер звіряємо з артикулом позиції, а привʼязані до номера картки — з карткою позиції.
 * Без інтернету відповіді немає — тоді, як і раніше, «такого товару не чекає жодне замовлення».
 */
export interface FactoryArticle { number: string; number_code: string; brand: string | null; name: string; supplier: string }
export interface FactoryBarcodeAnswer { barcode: string; articles: FactoryArticle[]; product_ids: string[] }

/** Те, що додатково шукати в позиціях: картки й ключі артикулів (без знаків, як на сервері). */
export interface FactoryKeys { productIds: string[]; articleCodes: string[]; via: string }

/** Заводський штрихкод — 8–14 цифр; пробіли й дефіси не рахуються. */
export function looksLikeFactoryBarcode(scanned: string): boolean {
  return /^[0-9]{8,14}$/.test(scanned.replace(/[\s-]/g, ''))
}

/** Що показати людині: «за заводським штрихкодом: W 79 MANN-FILTER (Омега)». */
export function factoryVia(articles: readonly FactoryArticle[]): string {
  const first = articles[0]
  if (!first) return ''
  const more = articles.length > 1 ? ` і ще ${articles.length - 1}` : ''
  return `за заводським штрихкодом: ${[first.number, first.brand].filter(Boolean).join(' ')}${first.supplier ? ` (${first.supplier})` : ''}${more}`
}

export function factoryKeysOf(answer: FactoryBarcodeAnswer | null): FactoryKeys | null {
  if (!answer || (!answer.articles.length && !answer.product_ids.length)) return null
  return { productIds: answer.product_ids, articleCodes: [...new Set(answer.articles.map(article => article.number_code))], via: factoryVia(answer.articles) }
}

// Ящик із 10 однаковими коробками — 10 сканів одного коду: сервер питаємо раз. Помилку не запамʼятовуємо.
const known = new Map<string, FactoryBarcodeAnswer | null>()

export async function lookupFactoryBarcode(scanned: string): Promise<FactoryKeys | null> {
  if (!looksLikeFactoryBarcode(scanned)) return null
  const barcode = scanned.replace(/[\s-]/g, '')
  if (!known.has(barcode)) {
    try {
      const answer = await api.get<{ data: FactoryBarcodeAnswer | null }>('/api/v1/supplier-offers/by-barcode?q=' + encodeURIComponent(barcode), { silent: true, timeoutMs: 6_000 })
      known.set(barcode, answer.data ?? null)
    } catch {
      return null
    }
  }
  return factoryKeysOf(known.get(barcode) ?? null)
}
