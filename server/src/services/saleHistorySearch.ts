import type { SaleListQuery } from '../validators/saleSchema.js'
import { saleNumberEnding, saleSearchAlternatives, type SaleSearchWord } from '../lib/saleSearchText.js'

// Sources retain their original barcode provenance when live indexes move to a
// canonical card. to_jsonb keeps this compatible with schemas without specs.
const barcodeHistory = (specs: string) => `CASE WHEN jsonb_typeof(${specs}->'cleanup_barcodes')='array'
  AND jsonb_typeof(${specs}->'merged_into_product_id')='string'
  AND length(trim(${specs}->>'merged_into_product_id'))>0
  THEN ${specs}->'cleanup_barcodes' ELSE '[]'::jsonb END`
const sourceBarcodeHistory = barcodeHistory("to_jsonb(p)->'specs'")

/** Усе, за чим шукають позицію, малими літерами; поля — з нового рядка, щоб артикул не склеювався з назвою. */
const lineText = (alias: string) => `lower(COALESCE(to_jsonb(${alias})->>'description','') || chr(10) || COALESCE(to_jsonb(${alias})->>'sku','') || chr(10) ||
  COALESCE(p.name,'') || chr(10) || COALESCE(p.sku,'') || chr(10) || COALESCE(p.barcode,'') || chr(10) ||
  COALESCE((SELECT string_agg(pb.barcode,chr(10)) FROM product_barcodes pb WHERE pb.product_id=${alias}.product_id AND pb.tenant_id=s.tenant_id AND to_jsonb(pb)->>'deleted_at' IS NULL),'') || chr(10) ||
  COALESCE((SELECT string_agg(hb.code #>> '{}',chr(10)) FROM jsonb_array_elements(${barcodeHistory('h.specs')}) hb(code) WHERE jsonb_typeof(hb.code)='string'),''))`

/** OFFSET 0 — навмисно: без нього Postgres підставляє вираз у кожну перевірку й рахує текст рядка заново для кожної
 * форми слова (хмара, 26.12.2026: «масло» — 4,7 с замість 0,9 с). */
const lineTextJoin = (alias: string) => `LATERAL (SELECT to_jsonb(p)->'specs' specs OFFSET 0) h, LATERAL (SELECT ${lineText(alias)} line_text OFFSET 0) x`

// Телефон записано і як «+380…», і як «0…» — порівнюємо в одному вигляді (на касі — customerPhoneKey).
const phoneDigits = "regexp_replace(COALESCE(c.phone,''),'[^0-9]','','g')"
const phoneKey = `(CASE WHEN length(${phoneDigits})=10 AND ${phoneDigits} LIKE '0%' THEN '38' || ${phoneDigits}
  WHEN length(${phoneDigits})=9 AND ${phoneDigits} NOT LIKE '0%' THEN '380' || ${phoneDigits} ELSE ${phoneDigits} END)`

/** Товари чека для рядка журналу; колонки, яких немає в старій схемі, — через to_jsonb. */
const saleLines = `COALESCE((SELECT jsonb_agg(jsonb_build_object('id',si.id,'product_id',si.product_id,'description',to_jsonb(si)->>'description','sku',to_jsonb(si)->>'sku',
    'qty',si.qty,'unit_price',si.unit_price,'total',si.total,
    'product',CASE WHEN pr.id IS NULL THEN NULL ELSE jsonb_build_object('id',pr.id,'sku',pr.sku,'name',pr.name,'unit',to_jsonb(pr)->>'unit') END) ORDER BY to_jsonb(si)->>'created_at',si.id)
  FROM sale_items si LEFT JOIN products pr ON pr.id=si.product_id AND pr.tenant_id=si.tenant_id
  WHERE si.sale_id=p.id AND si.tenant_id=p.tenant_id AND to_jsonb(si)->>'deleted_at' IS NULL),'[]'::jsonb)`
const returnedTotal = `COALESCE((SELECT sum((to_jsonb(r)->>'refund_kopecks')::bigint) FROM returns r WHERE r.sale_id=p.id AND r.tenant_id=p.tenant_id
  AND r.status='completed' AND to_jsonb(r)->>'deleted_at' IS NULL),0)`

/** Read-only receipt search: one snapshot, tenant-scoped EXISTS, no 1000-ID prefilter cap. */
export function saleHistoryQuery(input: SaleListQuery, tenantId: string) {
  const values: unknown[] = [tenantId]
  const bind = (value: unknown) => { values.push(value); return '$' + values.length }
  const where = ["s.tenant_id=$1", "to_jsonb(s)->>'deleted_at' IS NULL"]
  for (const field of ['shift_id', 'customer_id', 'sale_number', 'status'] as const) if (input[field]) where.push(`s.${field}=${bind(input[field])}`)
  /** Слово в тексті (вже малими літерами): як набрано, обома мовами або артикулом без пробілів. */
  const textHas = (text: string, word: SaleSearchWord) => {
    const found = [`strpos(${text},${bind(word.text)})>0`]
    for (const variant of word.variants) found.push(`strpos(translate(${text},'ёґіїє','егиие'),${bind(variant)})>0`)
    if (word.compact) found.push(`strpos(regexp_replace(${text},'[^a-zа-яёґєії0-9' || chr(10) || ']','','g'),${bind(word.compact)})>0`)
    return `(${found.join(' OR ')})`
  }
  const headerHas = (word: SaleSearchWord) => {
    const text = bind(word.text)
    const found = [`strpos(COALESCE(c.phone,''),${text})>0`, textHas("lower(COALESCE(c.full_name,''))", word),
      `strpos(lower(COALESCE(to_jsonb(c)->>'card_barcode','')),${text})>0`,
      `EXISTS(SELECT 1 FROM customer_vehicles v WHERE v.customer_id=c.id AND v.tenant_id=s.tenant_id AND to_jsonb(v)->>'deleted_at' IS NULL AND strpos(lower(v.vin),${text})>0)`,
      `EXISTS(SELECT 1 FROM customer_cars v WHERE v.customer_id=c.id AND v.tenant_id=s.tenant_id AND to_jsonb(v)->>'deleted_at' IS NULL AND strpos(lower(v.vin),${text})>0)`]
    if (word.inNumber) found.push(`strpos(lower(s.sale_number),${text})>0`)
    if (word.phone) found.push(`strpos(${phoneKey},${bind(word.phone)})>0`)
    return `(${found.join(' OR ')})`
  }
  const lineMatch = (alias: string, genericSearch = false) => {
    const checks = [`${alias}.tenant_id=s.tenant_id`, `to_jsonb(${alias})->>'deleted_at' IS NULL`]
    if (!genericSearch && input.product_id) checks.push(`${alias}.product_id=${bind(input.product_id)}::uuid`)
    if (!genericSearch && input.unit_price !== undefined) checks.push(`${alias}.unit_price=${bind(input.unit_price)}`)
    if (!genericSearch && input.product_search?.trim()) checks.push(`(${saleSearchAlternatives(input.product_search).map(words => words.map(word => textHas('x.line_text', word)).join(' AND ')).map(sql => `(${sql})`).join(' OR ')})`)
    if (!genericSearch && input.product_barcode) {
      const code = bind(input.product_barcode.trim())
      checks.push(`(p.barcode=${code} OR p.sku=${code} OR to_jsonb(${alias})->>'sku'=${code} OR EXISTS(SELECT 1 FROM product_barcodes pb WHERE pb.product_id=${alias}.product_id AND pb.tenant_id=s.tenant_id AND to_jsonb(pb)->>'deleted_at' IS NULL AND pb.barcode=${code})
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(${sourceBarcodeHistory}) hb(code) WHERE jsonb_typeof(hb.code)='string' AND hb.code #>> '{}'=${code}))`)
    }
    return checks.join(' AND ')
  }
  // 26.12.2026: відкладений чек, повернутий у касу, — не продаж (на касі так само: pos/sales.ts).
  if (!input.status) where.push("s.status NOT IN ('suspended','cancelled')")
  const hasProduct = !!(input.product_id || input.product_search?.trim() || input.product_barcode || input.unit_price !== undefined)
  if (hasProduct) where.push(`EXISTS(SELECT 1 FROM sale_items si LEFT JOIN products p ON p.id=si.product_id AND p.tenant_id=si.tenant_id, ${lineTextJoin('si')} WHERE si.sale_id=s.id AND ${lineMatch('si')})`)
  if (input.seller_id) where.push(`COALESCE(s.manager_id::text,(SELECT o.manager_id::text FROM customer_orders o WHERE o.sale_id=s.id AND o.tenant_id=s.tenant_id AND to_jsonb(o)->>'deleted_at' IS NULL ORDER BY o.id LIMIT 1),s.cashier_id::text,'__unknown__')=${bind(input.seller_id)}`)
  if (input.search?.trim()) {
    where.push('(' + saleSearchAlternatives(input.search).map(words => {
      const header = words.map(headerHas)
      return `((${header.join(' AND ')}) OR EXISTS(SELECT 1 FROM sale_items si LEFT JOIN products p ON p.id=si.product_id AND p.tenant_id=si.tenant_id,
        ${lineTextJoin('si')} WHERE si.sale_id=s.id AND ${lineMatch('si', true)}
        AND ${words.map((word, index) => `(${header[index]} OR ${textHas('x.line_text', word)})`).join(' AND ')}))`
    }).join(' OR ') + ')')
  }
  const range = (field: string) => {
    const bounds = []
    if (input.date_from) bounds.push(`${field}>=${bind(input.date_from)}::timestamptz`)
    if (input.date_to) bounds.push(`${field}<=${bind(input.date_to)}::timestamptz`)
    if (input.date_to_exclusive) bounds.push(`${field}<${bind(input.date_to_exclusive)}::timestamptz`)
    return bounds.join(' AND ') || 'TRUE'
  }
  if (input.date_from || input.date_to || input.date_to_exclusive) {
    const saleRange = range('COALESCE(s.completed_at,s.created_at)')
    if (input.include_returns === '1') {
      const returnRange = range('r.created_at')
      const returnedProduct = hasProduct ? ` AND EXISTS(SELECT 1 FROM return_items ri JOIN sale_items rsi ON rsi.id=ri.sale_item_id AND rsi.tenant_id=ri.tenant_id LEFT JOIN products p ON p.id=rsi.product_id AND p.tenant_id=rsi.tenant_id, ${lineTextJoin('rsi')} WHERE ri.return_id=r.id AND ri.tenant_id=s.tenant_id AND to_jsonb(ri)->>'deleted_at' IS NULL AND ${lineMatch('rsi')})` : ''
      where.push(`((${saleRange}) OR EXISTS(SELECT 1 FROM returns r WHERE r.sale_id=s.id AND r.tenant_id=s.tenant_id AND r.status='completed' AND to_jsonb(r)->>'deleted_at' IS NULL AND ${returnRange}${returnedProduct}))`)
    } else where.push(saleRange)
  }
  if (input.include_returns === '1') where.push("s.status IN ('completed','returned')")
  const limit = bind(input.per_page), offset = bind((input.page - 1) * input.per_page)
  const ending = saleNumberEnding(input.search)
  const order = (row: string) => `${ending ? `(right(${row}.sale_number,${ending.length})=${bind(ending)}) DESC,` : ''}COALESCE(${row}.completed_at,${row}.created_at) DESC,${row}.id DESC`
  const pageOrder = order('matched'), resultOrder = order('p')
  return { values, text: `WITH matched AS (
    SELECT s.*, CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id',c.id,'phone',c.phone,'full_name',c.full_name) END customer
    FROM sales s LEFT JOIN customers c ON c.id=s.customer_id AND c.tenant_id=s.tenant_id WHERE ${where.join(' AND ')}
  ), page_rows AS (SELECT * FROM matched ORDER BY ${pageOrder} LIMIT ${limit} OFFSET ${offset})
  SELECT (SELECT count(*)::integer FROM matched) total,
    COALESCE((SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object('sale_items',${saleLines},'returned_total',${returnedTotal}) ORDER BY ${resultOrder}) FROM page_rows p),'[]'::jsonb) data` }
}
