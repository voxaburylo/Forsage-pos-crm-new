import { pool } from '../db/pg.js'

/**
 * 29.11.2026, власник (скрин «Сайт → Каталог»): «у товарах має бути зрозуміло, що за постачальник і на якому складі
 * який залишок». У рядку товару постачальника — склади з кількістю й строком; у рядку нашого товару — від кого
 * останній прихід. Окремий модуль, щоб siteCatalogService не розростався.
 */
export type StockLine = { warehouse: string; qty: number; days: number | null }
export type WarehouseInfo = { code: string; name: string; days_to_ship: number | null; is_active: boolean }

/**
 * Залишки товару постачальника по складах: лише склади з товаром, увімкнені, більші залишки першими.
 * stock у прайсі — масив { w: код складу, q: кількість }.
 */
export function stockLines(stock: unknown, warehouses: ReadonlyMap<string, WarehouseInfo> | undefined): StockLine[] {
  if (!Array.isArray(stock)) return []
  const lines: StockLine[] = []
  for (const item of stock) {
    const code = String((item as { w?: unknown })?.w ?? '').trim()
    const qty = Number((item as { q?: unknown })?.q) || 0
    if (!code || qty <= 0) continue
    const info = warehouses?.get(code)
    if (info && !info.is_active) continue
    lines.push({ warehouse: info?.name ?? code, qty, days: info?.days_to_ship ?? null })
  }
  return lines.sort((a, b) => b.qty - a.qty || a.warehouse.localeCompare(b.warehouse, 'uk'))
}

/** Найкоротший строк відправки серед складів, де товар є (null — постачальник строку не дав). */
export function shortestDays(lines: readonly StockLine[]): number | null {
  const days = lines.map(line => line.days).filter((value): value is number => typeof value === 'number')
  return days.length ? Math.min(...days) : null
}

/** Склади підключень, що є на сторінці: connection_id → (код → склад). Один запит на сторінку. */
export async function loadWarehouses(connectionIds: readonly string[]): Promise<Map<string, Map<string, WarehouseInfo>>> {
  const result = new Map<string, Map<string, WarehouseInfo>>()
  const ids = [...new Set(connectionIds)].filter(Boolean)
  if (!ids.length) return result
  const { rows } = await pool.query('SELECT connection_id::text AS connection_id, code, name, days_to_ship, is_active FROM supplier_warehouses WHERE connection_id = ANY($1::uuid[])', [ids])
  for (const row of rows as Array<WarehouseInfo & { connection_id: string }>) {
    const byCode = result.get(row.connection_id) ?? new Map<string, WarehouseInfo>()
    byCode.set(String(row.code), { code: String(row.code), name: String(row.name), days_to_ship: row.days_to_ship ?? null, is_active: Boolean(row.is_active) })
    result.set(row.connection_id, byCode)
  }
  return result
}

/** Від кого й коли останній проведений прихід наших товарів сторінки (накладні каси, що дійшли до хмари). */
export async function loadLastSuppliers(tenantId: string, productIds: readonly string[]): Promise<Map<string, { supplier: string | null; received_at: string | null }>> {
  const result = new Map<string, { supplier: string | null; received_at: string | null }>()
  const ids = [...new Set(productIds)].filter(Boolean)
  if (!ids.length) return result
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (i.product_id) i.product_id::text AS product_id, s.name AS supplier, inv.posted_at
       FROM supply_invoice_items i
       JOIN supply_invoices inv ON inv.id = i.invoice_id AND inv.status = 'posted' AND inv.deleted_at IS NULL
       LEFT JOIN suppliers s ON s.id = inv.supplier_id
      WHERE i.tenant_id = $1 AND i.product_id = ANY($2::uuid[])
      ORDER BY i.product_id, inv.posted_at DESC NULLS LAST`, [tenantId, ids])
  for (const row of rows as Array<{ product_id: string; supplier: string | null; posted_at: Date | string | null }>) {
    const at = row.posted_at instanceof Date ? row.posted_at.toISOString() : row.posted_at
    result.set(row.product_id, { supplier: row.supplier ?? null, received_at: at ?? null })
  }
  return result
}
