import type { LocalDatabase } from '../db/localDatabase'

/**
 * 03.12.2026 (слово власника: «У товару може бути лише один штрихкод, додаткових не потрібно. Якщо є ще такий товар — можна
 * написати, що є ще такий товар з таким штрихкодом, назва товару й артикул; ми вручну в товарах знайдемо товар і змінимо
 * в картці штрихкод»).
 *
 * Перевірка штрихкоду під час збереження картки (винесено з catalogRepository.ts):
 *  • код — ОСНОВНИЙ штрихкод іншої картки → відмова з назвою й артикулом тієї картки;
 *  • код лише ДОДАТКОВИЙ в іншій картці (старі коди, які до 03.12 каса лишала при заміні) → такий код більше не є
 *    штрихкодом товару: його забирає картка, яка ставить його основним. Інакше людина бачила б «є ще такий товар», але
 *    в тій картці коду не знайшла б — додаткових коди картка не показує.
 */
export interface BarcodeHolder { id: string; name: string | null; sku: string | null }

export function takenBarcodeMessage(barcode: string, holder: { name?: string | null; sku?: string | null }): string {
  const name = String(holder.name ?? '').trim() || 'без назви'
  const sku = String(holder.sku ?? '').trim()
  return `Є ще такий товар з таким штрихкодом ${barcode}: «${name}»${sku ? `, артикул ${sku}` : ''}. `
    + 'Знайдіть його в «Товарах» і змініть штрихкод у картці.'
}

/** Картка, у якої цей код основний (у полі «Штрихкод» або основним записом у списку кодів). */
export function primaryBarcodeHolder(db: LocalDatabase, tenantId: string, barcode: string, productId: string): BarcodeHolder | null {
  const row = db.prepare(`
    SELECT p.id, p.name, p.sku FROM products p
    WHERE p.tenant_id = ? AND p.barcode = ? AND p.deleted_at IS NULL AND p.id <> ?
    UNION
    SELECT p.id, p.name, p.sku FROM product_barcodes b
    JOIN products p ON p.id = b.product_id AND p.tenant_id = b.tenant_id
    WHERE b.tenant_id = ? AND b.barcode = ? AND b.is_primary = 1 AND b.deleted_at IS NULL
      AND b.product_id <> ? AND p.deleted_at IS NULL
    LIMIT 1
  `).get(tenantId, barcode, productId, tenantId, barcode, productId) as BarcodeHolder | undefined
  return row ?? null
}

/** Живі картки, у яких цей код лише додатковий. */
export function extraBarcodeHolders(db: LocalDatabase, tenantId: string, barcode: string, productId: string): BarcodeHolder[] {
  return db.prepare(`
    SELECT DISTINCT p.id, p.name, p.sku FROM product_barcodes b
    JOIN products p ON p.id = b.product_id AND p.tenant_id = b.tenant_id
    WHERE b.tenant_id = ? AND b.barcode = ? AND b.is_primary = 0 AND b.deleted_at IS NULL
      AND b.product_id <> ? AND p.deleted_at IS NULL AND COALESCE(p.barcode, '') <> b.barcode
  `).all(tenantId, barcode, productId) as unknown as BarcodeHolder[]
}
