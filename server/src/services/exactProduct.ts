import { db } from '../db/supabase.js'
import { AppError } from '../middleware/errorHandler.js'

export const AMBIGUOUS_CODE = 'Код відповідає кільком товарам. Скан не додано. Виберіть товар зі списку.'

/** Keep projections separate. POS lookup does not expose purchase prices. */
export async function exactProduct(tenant: string, select: string, code: string, barcodeOnly = false) {
  const compact = code.replace(/[\s\-._/]+/g, '')
  const keys = compact && compact !== code ? [code, compact] : [code]
  const products = () => db.from('products').select(select)
    .eq('tenant_id', tenant).is('deleted_at', null).eq('is_active', true)
  // One failure means uniqueness is not proven. Never accept an arbitrary first
  // row or interpret a failed product lookup as a customer scan.
  const [primary, article, indexed, ...extras] = await Promise.all([
    products().in('barcode', keys).limit(2),
    products().in('sku', keys).limit(2),
    db.from('product_barcodes').select('product_id').eq('tenant_id', tenant)
      .in('barcode', keys).is('deleted_at', null),
    ...keys.map(key => products().contains('additional_barcodes', JSON.stringify([key])).limit(2)),
  ])
  for (const result of [primary, article, indexed, ...extras]) {
    if (result.error) throw new AppError('DB_ERROR', result.error.message, 500)
  }
  const barcodes = [...(primary.data ?? []), ...extras.flatMap(result => result.data ?? [])]
  const extraIds = [...new Set((indexed.data ?? []).map(row => row.product_id))].filter(id =>
    !barcodes.some((row: any) => row.id === id))
  if (extraIds.length) {
    const additional = await products().in('id', extraIds).limit(2)
    if (additional.error) throw new AppError('DB_ERROR', additional.error.message, 500)
    barcodes.push(...(additional.data ?? []))
  }
  if (barcodeOnly && !barcodes.length) return null
  const unique = new Map([...barcodes, ...(article.data ?? [])].map((row: any) => [row.id, row]))
  if (unique.size > 1) throw new AppError('AMBIGUOUS_PRODUCT_CODE', AMBIGUOUS_CODE, 409)
  return unique.values().next().value ?? null
}
