import type { LocalDatabase } from '../../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../../db/localTypes'

/**
 * Об'єднання двох карток одного клієнта (22.12.2026, слово власника «роби»).
 * Дублі з'являлись через різне написання телефону; борг, рахунок і бонуси розбивались між картками.
 * Усе, що належало дублікату, переходить до основної картки:
 *  - чеки, замовлення, повернення, резерви, рух рахунку й бонусів, записи руху боргу;
 *  - авто (те саме за VIN не дублюється);
 *  - борг, кошти рахунку й бонуси додаються до основної;
 *  - картка-дублікат стає видаленою з нульовими залишками.
 * Основна картка зберігає своє ім'я, телефон, знижку й режим бонусів; порожні пошту й штрихкод картки бере з дубліката.
 * Одна транзакція; сервер отримує одну подію customer.merged і повторює те саме у своїй копії.
 */
export interface MergeCustomersInput { tenant_id?: string; primary_id: string; duplicate_id: string; user_id?: string | null }
export interface MergeCustomersHooks {
  addOutbox: (tenantId: string, aggregateType: string, aggregateId: string, operationType: string, payload: unknown, timestamp: string) => unknown
  addAudit: (tenantId: string, userId: string, action: string, entityType: string, entityId: string, after: unknown, timestamp: string) => void
}

const POINTER_TABLES = ['sales', 'customer_orders', 'customer_returns', 'stock_reserves', 'customer_deposit_transactions', 'bonus_transactions'] as const

export function mergeCustomers(db: LocalDatabase, input: MergeCustomersInput, hooks: MergeCustomersHooks) {
  const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
  const primaryId = String(input.primary_id ?? ''), duplicateId = String(input.duplicate_id ?? '')
  if (!primaryId || !duplicateId) throw new Error('Виберіть дві картки клієнта')
  if (primaryId === duplicateId) throw new Error('Це та сама картка клієнта')
  return db.transaction(() => {
    const read = (id: string) => db.prepare('SELECT * FROM customers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL').get(id, tenantId) as any
    const primary = read(primaryId), duplicate = read(duplicateId)
    if (!primary) throw new Error('Основну картку клієнта не знайдено')
    if (!duplicate) throw new Error('Картку-дублікат не знайдено або її вже об’єднано')
    const amounts = [primary.debt_balance, primary.bonus_balance, primary.deposit_balance, duplicate.debt_balance, duplicate.bonus_balance, duplicate.deposit_balance]
      .map(value => Number(value ?? 0))
    if (amounts.some(value => !Number.isSafeInteger(value) || value < 0)) throw new Error('Залишки клієнта некоректні. Спершу звірте картки — нічого не змінено.')
    const timestamp = new Date().toISOString()
    const moved: Record<string, number> = {}
    for (const table of POINTER_TABLES) {
      const result = db.prepare(`UPDATE ${table} SET customer_id = ? WHERE tenant_id = ? AND customer_id = ?`).run(primaryId, tenantId, duplicateId) as { changes: number | bigint }
      moved[table] = Number(result.changes)
    }
    // Рух боргу читається із записів каси за карткою клієнта — щоб історія не зникла, записи дубліката стають записами основної.
    const audit = db.prepare("UPDATE audit_log SET entity_id = ? WHERE tenant_id = ? AND entity_type = 'customer' AND entity_id = ?")
      .run(primaryId, tenantId, duplicateId) as { changes: number | bigint }
    moved.audit_log = Number(audit.changes)

    const vins = new Set((db.prepare("SELECT upper(vin) AS vin FROM customer_vehicles WHERE tenant_id = ? AND customer_id = ? AND deleted_at IS NULL AND COALESCE(vin, '') <> ''")
      .all(tenantId, primaryId) as Array<{ vin: string }>).map(row => row.vin))
    const vehicles = db.prepare('SELECT id, vin FROM customer_vehicles WHERE tenant_id = ? AND customer_id = ? AND deleted_at IS NULL').all(tenantId, duplicateId) as Array<{ id: string; vin: string | null }>
    const movedVehicles: string[] = [], droppedVehicles: string[] = []
    for (const vehicle of vehicles) {
      const vin = String(vehicle.vin ?? '').trim().toUpperCase()
      if (vin && vins.has(vin)) {
        db.prepare('UPDATE customer_vehicles SET deleted_at = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(timestamp, timestamp, timestamp, vehicle.id, tenantId)
        droppedVehicles.push(vehicle.id)
      } else {
        db.prepare('UPDATE customer_vehicles SET customer_id = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(primaryId, timestamp, timestamp, vehicle.id, tenantId)
        movedVehicles.push(vehicle.id)
        if (vin) vins.add(vin)
      }
    }

    const balances = {
      debt_balance: Number(primary.debt_balance ?? 0) + Number(duplicate.debt_balance ?? 0),
      bonus_balance: Number(primary.bonus_balance ?? 0) + Number(duplicate.bonus_balance ?? 0),
      deposit_balance: Number(primary.deposit_balance ?? 0) + Number(duplicate.deposit_balance ?? 0),
    }
    const email = primary.email || duplicate.email || null
    const cardBarcode = primary.card_barcode || duplicate.card_barcode || null
    // Спершу звільняємо штрихкод картки в дубліката: він унікальний серед живих карток.
    db.prepare(`UPDATE customers SET debt_balance = 0, bonus_balance = 0, deposit_balance = 0, card_barcode = NULL,
      deleted_at = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`).run(timestamp, timestamp, timestamp, duplicateId, tenantId)
    db.prepare(`UPDATE customers SET debt_balance = ?, bonus_balance = ?, deposit_balance = ?, email = ?, card_barcode = ?,
      dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`)
      .run(balances.debt_balance, balances.bonus_balance, balances.deposit_balance, email, cardBarcode, timestamp, timestamp, primaryId, tenantId)

    const payload = {
      primary_id: primaryId, duplicate_id: duplicateId, ...balances, email, card_barcode: cardBarcode,
      moved_vehicle_ids: movedVehicles, dropped_vehicle_ids: droppedVehicles,
      duplicate: { full_name: duplicate.full_name ?? null, phone: duplicate.phone ?? null,
        debt_balance: Number(duplicate.debt_balance ?? 0), bonus_balance: Number(duplicate.bonus_balance ?? 0), deposit_balance: Number(duplicate.deposit_balance ?? 0) },
      merged_by: input.user_id ?? null, merged_at: timestamp,
    }
    hooks.addOutbox(tenantId, 'customer', primaryId, 'customer.merged', payload, timestamp)
    hooks.addAudit(tenantId, input.user_id ?? 'local', 'customer.merged', 'customer', primaryId, { ...payload, moved }, timestamp)
    return { data: { ...read(primaryId), moved } }
  })
}
