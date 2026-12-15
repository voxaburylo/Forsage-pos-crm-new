import type { LocalDatabase } from '../db/localDatabase'
import type { LocalProduct } from '../db/localTypes'

export const CODE_CONFLICT = 'Код відповідає кільком товарам. Скан не додано. Виберіть товар зі списку.'

export function compactLookupCode(raw: string): string {
  return raw.replace(/[\s\-._/]+/g, '').trim()
}

/** A primary barcode stored in both tables still identifies one product. */
export function exactProductCodes(db: LocalDatabase, tenant: string, code: string) {
  const raw = code.trim()
  if (!raw) return []
  const compact = compactLookupCode(raw) || raw
  return db.prepare(`
    SELECT id, MAX(matched) AS matched FROM (
      SELECT id, NULL AS matched FROM products
      WHERE tenant_id = ? AND sku IN (?, ?) AND deleted_at IS NULL AND is_active = 1
      UNION ALL
      SELECT id, barcode FROM products
      WHERE tenant_id = ? AND barcode IN (?, ?) AND deleted_at IS NULL AND is_active = 1
      UNION ALL
      SELECT p.id, b.barcode FROM product_barcodes b
      JOIN products p ON p.id = b.product_id AND p.tenant_id = b.tenant_id
      WHERE b.tenant_id = ? AND b.barcode IN (?, ?) AND b.deleted_at IS NULL
        AND p.deleted_at IS NULL AND p.is_active = 1
    ) GROUP BY id ORDER BY matched DESC, id
  `).all(tenant, raw, compact, tenant, raw, compact, tenant, raw, compact) as { id: string; matched: string | null }[]
}

export function barcodeProducts(db: LocalDatabase, tenant: string, code: string): LocalProduct[] {
  const matches = exactProductCodes(db, tenant, code)
  if (!matches[0]?.matched) return []
  const rows = db.prepare(`
    SELECT p.id, p.tenant_id, p.sku, p.name, p.barcode, p.brand_id, br.name AS brand_name,
           p.category_id, c.name AS category_name, p.unit, p.purchase_price, p.retail_price,
           p.qty_on_hand, p.reorder_point, p.notes, p.is_active, p.is_service,
           p.requires_core_return, p.core_deposit_amount, p.storage_bin, p.is_favorite,
           p.photo_url, p.specs_json, p.created_at, p.updated_at
    FROM products p
    LEFT JOIN brands br ON br.id = p.brand_id AND br.tenant_id = p.tenant_id AND br.deleted_at IS NULL
    LEFT JOIN categories c ON c.id = p.category_id AND c.tenant_id = p.tenant_id AND c.deleted_at IS NULL
    WHERE p.tenant_id = ? AND p.id IN (SELECT value FROM json_each(?))
      AND p.deleted_at IS NULL AND p.is_active = 1
    ORDER BY p.name, p.id
  `).all(tenant, JSON.stringify(matches.map(m => m.id))) as unknown as LocalProduct[]
  const holders = new Map(matches.map(m => [m.id, m.matched]))
  return rows.map(row => {
    const matched = holders.get(row.id)
    return matched && row.barcode !== matched ? { ...row, matched_barcode: matched } : row
  })
}
