import type { LocalDatabase } from '../../db/localDatabase'
import { LocalWarehouseRepository } from '../warehouseRepository'
import { addStockQuantity } from '../stockQuantity'

/** Закрите замовлення бронь не перераховує: її знімають видача чи скасування. */
export const TERMINAL_ORDER_STATUSES = new Set(['completed', 'canceled', 'archived'])
/** Чернетка: замовлення ще не оформлене — без броні товару (рішення власника 27.11.2026, план замовлень, пакет 6). */
export const DRAFT_ORDER_STATUSES = new Set(['lead', 'quoted'])

interface ReserveOrder {
  status: string; customer_id?: string | null; manager_id?: string | null
  items: Array<{ product_id?: string | null; item_status?: string | null; item_type?: string | null; source_type?: string | null; qty: number }>
}

/**
 * Скільки кожного товару має тримати замовлення. Чернетка — нічого (бронь лише після «Оформити замовлення»).
 * Бронюються позиції зі складу і ті, що вже прибули; послуги й скасовані позиції — ні.
 */
export function desiredOrderReserves(order: ReserveOrder, isService: (productId: string) => boolean): Map<string, number> {
  const desired = new Map<string, number>()
  if (DRAFT_ORDER_STATUSES.has(String(order.status))) return desired
  for (const item of order.items) {
    if (!item.product_id || item.item_status === 'canceled' || item.item_type === 'service') continue
    if (item.source_type !== 'warehouse' && item.item_status !== 'arrived') continue
    if (isService(item.product_id)) continue
    desired.set(item.product_id, addStockQuantity(desired.get(item.product_id) ?? 0, item.qty))
  }
  return desired
}

/** Привести бронь замовлення у відповідність до його стану й позицій. Викликати всередині транзакції запису замовлення. */
export function syncOrderReserves(db: LocalDatabase, order: (ReserveOrder & { id: string }) | null, tenantId: string): void {
  if (!order || TERMINAL_ORDER_STATUSES.has(String(order.status))) return
  const serviceQuery = db.prepare('SELECT is_service FROM products WHERE id = ? AND tenant_id = ?')
  const desired = desiredOrderReserves(order, productId => (serviceQuery.get(productId, tenantId) as { is_service: number } | undefined)?.is_service === 1)
  const old = db.prepare(`SELECT id, product_id, qty, expires_at FROM stock_reserves
    WHERE tenant_id = ? AND order_id = ? AND released_at IS NULL AND deleted_at IS NULL`)
    .all(tenantId, order.id) as Array<{ id: string; product_id: string; qty: number; expires_at: string | null }>
  if (old.length === desired.size && old.every(row => !row.expires_at && desired.get(row.product_id) === row.qty)) return
  const warehouse = new LocalWarehouseRepository(db)
  for (const row of old) warehouse.releaseReserve(row.id, tenantId)
  for (const [productId, qty] of desired) {
    warehouse.createReserve({ tenant_id: tenantId, order_id: order.id, product_id: productId,
      qty, customer_id: order.customer_id ?? null, user_id: order.manager_id ?? null })
  }
}
