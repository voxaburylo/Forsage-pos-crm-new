/**
 * 22.12.2026 (слово власника «роби»): об'єднання двох карток одного клієнта, зроблене на касі.
 * Каса головна: вона вже перенесла чеки, замовлення, авто й залишки та надіслала підсумок.
 * Сервер повторює те саме у своїй копії: усе, що посилалось на дублікат, тепер посилається на основну картку,
 * залишки основної — як на касі, дублікат — видалений із нульовими залишками.
 * Повтор тієї самої події нічого не змінює (дублікат уже видалений).
 */
import { runTransaction } from '../../db/pg.js'
import { AppError } from '../../middleware/errorHandler.js'
import { isUuid } from './syncCore.js'
import type { SyncOutboxOperation } from './syncCore.js'

const kopecks = (value: unknown, label: string): number => {
  const amount = Number(value)
  if (!Number.isSafeInteger(amount) || amount < 0) throw new AppError('SYNC_CUSTOMER_MERGE_INVALID', `Некоректний залишок клієнта: ${label}`, 400)
  return amount
}
const ids = (value: unknown): string[] => (Array.isArray(value) ? value : []).map(String).filter(isUuid)

export async function applyCustomerMerged(tenantId: string, operation: SyncOutboxOperation): Promise<void> {
  const payload = operation.payload ?? {}
  const primaryId = String(payload.primary_id ?? operation.aggregate_id ?? '').toLowerCase()
  const duplicateId = String(payload.duplicate_id ?? '').toLowerCase()
  if (!isUuid(primaryId) || !isUuid(duplicateId) || primaryId === duplicateId) {
    throw new AppError('SYNC_CUSTOMER_MERGE_INVALID', 'Некоректні дані об’єднання клієнтів', 400)
  }
  const debt = kopecks(payload.debt_balance, 'борг'), bonus = kopecks(payload.bonus_balance, 'бонуси'), deposit = kopecks(payload.deposit_balance, 'рахунок')
  const appliedAt = operation.applied_at ?? operation.created_at
  await runTransaction(async (client) => {
    const rows = await client.query(
      'SELECT id, deleted_at FROM customers WHERE tenant_id = $1 AND id = ANY($2::uuid[]) ORDER BY id FOR UPDATE',
      [tenantId, [primaryId, duplicateId]],
    )
    const primary = rows.rows.find(row => String(row.id).toLowerCase() === primaryId)
    const duplicate = rows.rows.find(row => String(row.id).toLowerCase() === duplicateId)
    if (!primary || primary.deleted_at) throw new AppError('SYNC_CUSTOMER_MERGE_PRIMARY_MISSING', 'Основної картки клієнта немає на сервері', 409)
    if (!duplicate || duplicate.deleted_at) return

    // Авто: ті, що каса прибрала як повтор за VIN, — видалені; решта переходять разом з усім іншим.
    const dropped = ids(payload.dropped_vehicle_ids)
    if (dropped.length) {
      await client.query(
        'UPDATE customer_cars SET deleted_at = $3, updated_at = $3 WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL',
        [tenantId, dropped, appliedAt],
      )
    }
    // Усі таблиці копії, де запис належить клієнтові (чеки, замовлення, повернення, рух рахунку й бонусів, авто, нотатки…).
    const tables = await client.query(
      `SELECT c.table_name FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema = 'public' AND c.column_name = 'customer_id'
          AND EXISTS (SELECT 1 FROM information_schema.columns x
                       WHERE x.table_schema = 'public' AND x.table_name = c.table_name AND x.column_name = 'tenant_id')
        ORDER BY c.table_name`,
    )
    for (const row of tables.rows) {
      const table = String(row.table_name)
      if (!/^[a-z_][a-z0-9_]*$/.test(table)) continue
      await client.query(`UPDATE public."${table}" SET customer_id = $2 WHERE tenant_id = $1 AND customer_id = $3`, [tenantId, primaryId, duplicateId])
    }
    await client.query(
      `UPDATE customers SET debt_balance = 0, bonus_balance = 0, deposit_balance = 0, card_barcode = NULL, deleted_at = $3, updated_at = $3
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, duplicateId, appliedAt],
    )
    await client.query(
      `UPDATE customers SET debt_balance = $3, bonus_balance = $4, deposit_balance = $5,
              email = COALESCE(NULLIF(email, ''), $6), card_barcode = COALESCE(NULLIF(card_barcode, ''), $7), updated_at = $8
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, primaryId, debt, bonus, deposit, payload.email || null, payload.card_barcode || null, appliedAt],
    )
  })
}
