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
]

/** Чому картку зараз не можна видалити, або null. */
export function productBusyReason(db: LocalDatabase, tenantId: string, productId: string): string | null {
  for (const [sql, reason] of BUSY_CHECKS) if (db.prepare(sql).get(tenantId, productId)) return reason
  // 21.12.2026 (QA А-нове 1–2): позиція, яку вже видали чи скасували, і чернетки (lead, quoted — без броні) не тримають
  // картку; у відмові — номер замовлення, щоб його можна було знайти.
  const order = db.prepare(`SELECT d.order_number AS n, d.id FROM customer_order_items i
    JOIN customer_orders d ON d.id = i.order_id AND d.tenant_id = i.tenant_id
    WHERE i.tenant_id = ? AND i.product_id = ? AND i.deleted_at IS NULL AND d.deleted_at IS NULL
      AND d.status NOT IN ('completed','cancelled','canceled','issued','archived','lead','quoted')
      AND COALESCE(i.item_status, '') NOT IN ('handed','canceled','cancelled')
    LIMIT 1`).get(tenantId, productId) as { n: number | string | null; id: string } | undefined
  if (order) return 'товар є у відкритому замовленні №' + (order.n ?? String(order.id).slice(0, 8))
  return null
}

/** Бронь на картці не дає зробити її послугою чи неактивною (21.12.2026, QA склад В3). */
export function assertProductNotReserved(db: LocalDatabase, tenantId: string, productId: string): void {
  const reserved = db.prepare(`SELECT 1 FROM stock_reserves WHERE tenant_id=? AND product_id=? AND deleted_at IS NULL AND released_at IS NULL LIMIT 1`)
    .get(tenantId, productId)
  if (reserved) throw new Error('На товар є бронь у замовленні — спершу зніміть її, потім робіть картку послугою чи неактивною.')
}
