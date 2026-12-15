export const codeConflictMessage = 'Код відповідає кільком товарам. Виберіть потрібний товар зі списку.'

export function isProductCodeConflict(error: unknown) {
  return error instanceof Error && ('code' in error && error.code === 'AMBIGUOUS_PRODUCT_CODE'
    || error.message.includes('Код відповідає кільком товарам'))
}

/** IndexedDB may return one card from several indexes. */
export function uniqueScannedProduct<T extends { id: string; is_active?: boolean | number; deleted_at?: unknown }>(items: T[]): T | null {
  const live = items.filter(p => p.is_active !== false && p.is_active !== 0 && !p.deleted_at)
  const distinct = new Map(live.map(p => [p.id, p]))
  if (distinct.size > 1) throw new Error(codeConflictMessage)
  return distinct.values().next().value ?? null
}

export function conflictingProducts(query: string, items: { id: string; sku: string; barcode?: string | null; additional_barcodes?: string[] | null }[]) {
  const code = query.trim()
  if (!code) return false
  const compact = code.replace(/[\s\-._/]+/g, '') || code
  const matches = items.filter(item => [item.sku, item.barcode, ...item.additional_barcodes ?? []]
    .some(key => key === code || key === compact))
  return new Set(matches.map(item => item.id)).size > 1
}
