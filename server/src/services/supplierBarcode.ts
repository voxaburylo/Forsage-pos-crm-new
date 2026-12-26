import { pool } from '../db/pg.js'
import { code } from './supplierApiService.js'
import { brandMatches } from './supplierArticleQuery.js'

/**
 * 04.12.2026, слово власника: «Підвʼяжи штрихкоди до товарів. Це зручно, коли прийшло замовлення, — збирати замовлення
 * за штрихкодами».
 *
 * На коробці — заводський штрихкод, а в замовленні — артикул постачальника, і нашої картки в такої позиції часто немає.
 * Пару «штрихкод ↔ артикул + бренд» дають прайси постачальників: Омега, Автотехнікс (GPL штрихкодів не дає). Тут за
 * відсканованим кодом знаходимо номери товарів у базі постачальників. Збірка зіставляє ці номери з артикулом позиції.
 *
 * Наші картки не змінюються. Правило власника від 03.12: у товару лише ОДИН штрихкод, а на наклейках — внутрішній код
 * картки. Тому заводський код «привʼязується» через базу постачальників, а не дописується в картку.
 *
 * Обмін між постачальниками: товар Омеги зі штрихкодом і той самий номер того самого бренду в Автотехнікса — один
 * товар. Тому картки шукаємо за номером і брендом у товарах УСІХ постачальників, а не лише того, хто дав штрихкод.
 */

/** Заводський штрихкод — 8–14 цифр (EAN-8, UPC, EAN-13, ITF-14). Пробіли й дефіси сканер чи людина могли додати. */
export function factoryBarcode(scanned: unknown): string | null {
  const digits = String(scanned ?? '').replace(/[\s-]/g, '')
  return /^[0-9]{8,14}$/.test(digits) ? digits : null
}

export interface BarcodeArticle { number: string; number_code: string; brand: string | null; name: string; supplier: string }
export interface BarcodeAnswer { barcode: string; articles: BarcodeArticle[]; product_ids: string[] }

const ARTICLES_LIMIT = 20

type Query = (text: string, values: unknown[]) => Promise<{ rows: any[] }>

/**
 * Що відомо про заводський штрихкод. Пошук іде вже наявним триграмним індексом (idx_supplier_offers_search_trgm —
 * у ньому є й штрихкод), точний збіг перевіряється окремою умовою: замір на справжній базі 04.12 — 6 мс.
 */
export async function articlesByBarcode(tenantId: string, scanned: unknown, query: Query = (text, values) => pool.query(text, values)): Promise<BarcodeAnswer | null> {
  const barcode = factoryBarcode(scanned)
  if (!barcode) return null
  const found = (await query(
    `SELECT o.number, o.number_code, o.brand, COALESCE(o.custom_name, o.name) AS name, o.product_id, c.name AS supplier
       FROM supplier_offers o JOIN supplier_api_connections c ON c.id = o.connection_id
      WHERE o.tenant_id = $1
        AND lower(COALESCE(o.custom_name, o.name) || ' ' || COALESCE(o.number, '') || ' ' || COALESCE(o.custom_barcode, o.barcode, '')) LIKE '%' || $2 || '%'
        AND COALESCE(o.custom_barcode, o.barcode) = $2
      LIMIT ${ARTICLES_LIMIT}`, [tenantId, barcode])).rows
  const articles: BarcodeArticle[] = []
  const seen = new Set<string>()
  for (const row of found) {
    const numberCode = String(row.number_code || code(row.number))
    if (!numberCode) continue
    const key = numberCode + '|' + code(row.brand)
    if (seen.has(key)) continue
    seen.add(key)
    articles.push({ number: String(row.number ?? ''), number_code: numberCode, brand: row.brand ?? null, name: String(row.name ?? ''), supplier: String(row.supplier ?? '') })
  }
  const productIds = new Set<string>(found.map(row => row.product_id).filter(Boolean))
  if (articles.length) {
    // Той самий номер у будь-якого постачальника, привʼязаний до нашої картки, — за умови, що бренд той самий
    // (номер «123» у двох виробників — різні товари). Індекс (tenant_id, number_code).
    const linked = (await query(
      `SELECT number_code, brand, product_id FROM supplier_offers
        WHERE tenant_id = $1 AND number_code = ANY($2::text[]) AND product_id IS NOT NULL
        LIMIT 200`, [tenantId, [...new Set(articles.map(article => article.number_code))]])).rows
    for (const row of linked) {
      const sameBrand = articles.some(article => article.number_code === row.number_code
        && (!article.brand || !row.brand || brandMatches(row.brand, [code(article.brand)])))
      if (sameBrand) productIds.add(String(row.product_id))
    }
  }
  return { barcode, articles, product_ids: [...productIds] }
}

/**
 * 26.12.2026 (власник: «якщо… в Autotechnics є штрих-код, то назву і ціну підтягує з Autotechnics по API»): штрихкод →
 * номер у базі → живий пошук за номером (він сам питає Автотехнікс). Те саме на касі — supplierDirect/barcodePrice.ts.
 */
const BARCODE_PRICE_SUPPLIER = 'Автотехнікс'
interface PricedOffer { supplier: string; external_id: string; number: string; brand: string | null; name: string; retail_price: number; purchase_price?: number }

export async function barcodePrice(tenantId: string, scanned: unknown, search: (number: string) => Promise<PricedOffer[]>, query?: Query) {
  const answer = await articlesByBarcode(tenantId, scanned, query)
  const articles = answer?.articles.filter(article => article.supplier === BARCODE_PRICE_SUPPLIER) ?? []
  if (!answer || !articles.length) return null
  // Кілька товарів з одним штрихкодом — без ціни: вибирає людина.
  if (articles.length > 1) return { barcode: answer.barcode, offers: articles.map(({ supplier, number, brand, name }) => ({ supplier, number, brand, name, external_id: number, retail_price: 0, live: false })) }
  const [article] = articles
  const found = (await search(article.number)).filter(offer => offer.supplier === article.supplier && code(offer.number) === article.number_code
    && code(offer.brand) === code(article.brand))
  if (found.length !== 1) return { barcode: answer.barcode, offers: [] }
  const { supplier, external_id, number, brand, name, retail_price, purchase_price } = found[0]
  return { barcode: answer.barcode, offers: [{ supplier, external_id, number, brand, name, retail_price, ...(purchase_price === undefined ? {} : { purchase_price }), live: true }] }
}
