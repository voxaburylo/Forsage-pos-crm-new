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
export interface FactoryKeys { productIds: string[]; articleCodes: string[]; via: string; barcode: string; articles: FactoryArticle[] }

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
  return { productIds: answer.product_ids, articleCodes: [...new Set(answer.articles.map(article => article.number_code))], via: factoryVia(answer.articles),
    barcode: answer.barcode, articles: answer.articles }
}

const articleKey = (value: unknown) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')

/**
 * 04.12.2026 (власник: «внутрішні коди нам не потрібні»): позицію знайдено за заводським кодом, а в її картці
 * внутрішній чи порожній штрихкод або артикул — записуємо заводський код і артикул виробника. Ті самі правила, що в
 * добовому проході головного ПК (supplierCardCodeImport.ts): справжнє не чіпаємо, старий цифровий артикул — у кроси.
 * Збірку не затримує й не зупиняє: невдача (код у іншої картки, немає звʼязку) — мовчки, наступний скан чи доба повторять.
 */
export function factoryCodeForItem(item: { product_id: string | null; sku: string | null }, keys: FactoryKeys): { number: string | null; barcode: string } | null {
  if (!item.product_id) return null
  const byArticle = keys.articles.find(article => articleKey(article.number_code) === articleKey(item.sku))
  const linked = keys.productIds.includes(item.product_id)
  // Привʼязана картка з кількома різними номерами — артикул не вибираємо, лише код.
  const number = byArticle?.number ?? (linked && keys.articleCodes.length === 1 ? keys.articles[0]?.number ?? null : null)
  return byArticle || linked ? { number, barcode: keys.barcode } : null
}

export async function rememberFactoryCode(item: { product_id: string | null; sku: string | null }, keys: FactoryKeys): Promise<void> {
  const codes = factoryCodeForItem(item, keys)
  if (!codes || !item.product_id) return
  try {
    const [{ productApi }, { cardCodeChange, OLD_SKU_SOURCE }] = await Promise.all([import('@/features/products/productApi'), import('@/features/products/supplierCardCodeImport')])
    const card = (await productApi.get(item.product_id)).data as { sku?: string | null; barcode?: string | null } | null
    const change = card ? cardCodeChange({ sku: card.sku ?? null, barcode: card.barcode ?? null }, codes) : null
    if (!change) return
    if (change.barcode) await productApi.update(item.product_id, { barcode: change.barcode }).catch(() => undefined)
    if (change.sku) {
      await productApi.update(item.product_id, { sku: change.sku })
      if (change.oldSku) await productApi.addCrossNumbers(item.product_id, [{ number: change.oldSku, brand: null }], OLD_SKU_SOURCE).catch(() => undefined)
    }
  } catch { /* наступний скан чи добовий прохід повторять */ }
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
