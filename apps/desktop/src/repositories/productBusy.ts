import type { LocalDatabase } from '../db/localDatabase'

/**
 * 21.12.2026 (перевірка агентами, пункт 4): картку не видаляємо, поки на ній бронь або відкрите замовлення —
 * інакше бронь лишається на видаленому товарі, а замовлення посилається на неіснуючу картку.
 * Ті самі умови, що й перед злиттям дублів (catalogCleanupRepository.ts, blockQueries).
 * Накладні й ревізії з видаленою карткою мають свій захист (їх не проведе — documentBoundarySafety, supplyStockSafety).
 */
const BUSY_CHECKS: ReadonlyArray<readonly [string, string]> = [
  [`SELECT 1 FROM stock_reserves WHERE tenant_id=? AND product_id=? AND deleted_at IS NULL AND released_at IS NULL LIMIT 1`,
    'на товар є бронь — спершу зніміть її в замовленні чи «Резервах замовлень»'],
  [`SELECT 1 FROM customer_order_items i JOIN customer_orders d ON d.id=i.order_id AND d.tenant_id=i.tenant_id WHERE i.tenant_id=? AND i.product_id=? AND i.deleted_at IS NULL AND d.deleted_at IS NULL AND d.status NOT IN ('completed','cancelled','canceled','issued','archived') LIMIT 1`,
    'товар є у відкритому замовленні'],
]

/** Чому картку зараз не можна видалити, або null. */
export function productBusyReason(db: LocalDatabase, tenantId: string, productId: string): string | null {
  for (const [sql, reason] of BUSY_CHECKS) if (db.prepare(sql).get(tenantId, productId)) return reason
  return null
}
