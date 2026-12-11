import { runTransaction } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'

export interface ArrivedOrderItem {
  id: string
  order_id: string
  product_id: string | null
}

/**
 * Marks order items as arrived only after every requested id has been proved to
 * belong to the same tenant. The lock, validation and update are one database
 * transaction, so a mixed-tenant request can never be partially applied.
 */
export async function markOrderItemsArrived(input: {
  tenant_id: string
  item_ids: string[]
}): Promise<ArrivedOrderItem[]> {
  const itemIds = [...new Set(input.item_ids)]
  if (itemIds.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Оберіть хоча б одну позицію', 422)
  }

  return runTransaction(async (client) => {
    const found = await client.query<ArrivedOrderItem>(
      `SELECT i.id, i.order_id, i.product_id
       FROM customer_order_items i
       JOIN customer_orders o ON o.id = i.order_id
       WHERE i.id = ANY($1::uuid[])
         AND o.tenant_id = $2
         AND o.deleted_at IS NULL
       FOR UPDATE OF i`,
      [itemIds, input.tenant_id],
    )

    if (found.rowCount !== itemIds.length) {
      throw new AppError(
        'ORDER_ITEMS_NOT_FOUND',
        'Одна або кілька позицій не знайдені у вашому магазині',
        404,
      )
    }

    const updated = await client.query<ArrivedOrderItem>(
      `UPDATE customer_order_items i
       SET item_status = 'arrived'
       FROM customer_orders o
       WHERE i.id = ANY($1::uuid[])
         AND i.order_id = o.id
         AND o.tenant_id = $2
         AND o.deleted_at IS NULL
         AND i.item_status IN ('pending', 'ordered')
         AND o.status NOT IN ('completed', 'canceled', 'archived')
       RETURNING i.id, i.order_id, i.product_id`,
      [itemIds, input.tenant_id],
    )

    // 11.12.2026: як і каса (orderBulkArrival.ts) — уже видане, скасоване, повернене чи прибуле не чіпаємо, позиції
    // закритого замовлення пропускаємо. Раніше видана позиція знову ставала «прибуло».
    if (updated.rows.length === 0) return []
    const orderIds = [...new Set(updated.rows.map((item) => item.order_id))]
    await client.query(
      `UPDATE customer_orders
       SET updated_at = NOW()
       WHERE tenant_id = $2 AND id = ANY($1::uuid[])`,
      [orderIds, input.tenant_id],
    )
    return updated.rows
  })
}
