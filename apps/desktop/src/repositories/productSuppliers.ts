import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../db/localTypes'

/**
 * У кого купували товар (11.12.2026, слово власника: «якщо замовлення прийшло із сайту, я маю бачити, якого
 * постачальника це товар»). Лише читання: проведені накладні каси, остання закупка в кожного постачальника.
 * Нічого не рахує й не змінює — постачальник, дата й ціна з останньої проведеної накладної.
 */
export interface ProductSupplierRow {
  product_id: string
  supplier_id: string
  supplier_name: string
  /** Закупівельна ціна останньої накладної цього постачальника, копійки. */
  purchase_price: number
  received_at: string
}

/** Щонайбільше стільки товарів за один запит — замовлення більшим не буває, а зайве база не читає. */
export const PRODUCT_SUPPLIERS_MAX_PRODUCTS = 60
/** Скільки постачальників показувати на товар: останній і ще два попередні. */
export const PRODUCT_SUPPLIERS_PER_PRODUCT = 3

export function productSupplierIds(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const ids = new Set<string>()
  for (const value of input) {
    if (typeof value !== 'string') continue
    const id = value.trim()
    if (id && id.length <= 64) ids.add(id)
    if (ids.size >= PRODUCT_SUPPLIERS_MAX_PRODUCTS) break
  }
  return [...ids]
}

export function productSuppliers(db: LocalDatabase, input: unknown, tenantId = DEFAULT_TENANT_ID): ProductSupplierRow[] {
  const ids = productSupplierIds(input)
  if (!ids.length) return []
  const rows = db.prepare(`
    SELECT i.product_id, s.supplier_id, sup.name AS supplier_name, i.purchase_price,
           COALESCE(s.posted_at, s.created_at) AS received_at
      FROM supply_invoice_items i
      JOIN supply_invoices s ON s.id = i.invoice_id AND s.tenant_id = i.tenant_id
      JOIN suppliers sup ON sup.id = s.supplier_id AND sup.tenant_id = s.tenant_id AND sup.deleted_at IS NULL
     WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status = 'posted'
       AND i.product_id IN (${ids.map(() => '?').join(', ')})
     ORDER BY i.product_id, received_at DESC, i.id`).all(tenantId, ...ids) as unknown as ProductSupplierRow[]
  const result: ProductSupplierRow[] = []
  const seen = new Map<string, Set<string>>()
  for (const row of rows) {
    const suppliers = seen.get(row.product_id) ?? new Set<string>()
    seen.set(row.product_id, suppliers)
    // Рядки йдуть від найновішої накладної: перший рядок постачальника — його остання закупка.
    if (suppliers.has(row.supplier_id) || suppliers.size >= PRODUCT_SUPPLIERS_PER_PRODUCT) continue
    suppliers.add(row.supplier_id)
    result.push({ product_id: row.product_id, supplier_id: row.supplier_id, supplier_name: row.supplier_name,
      purchase_price: Number(row.purchase_price) || 0, received_at: row.received_at })
  }
  return result
}
