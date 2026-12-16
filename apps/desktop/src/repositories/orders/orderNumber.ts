import type { LocalDatabase } from '../../db/localDatabase'

/**
 * Номер нового замовлення.
 * 05.12.2026 (перевірка математики): лічильник local_sequences почав з 1 поверх старих червневих замовлень,
 * і номери №3–6 повторились. Тепер номер завжди більший за найбільший номер у базі
 * (видалені теж враховуються — їх номер не повторюємо). Наявні повтори не змінюються.
 */
export function nextOrderNumber(db: LocalDatabase, tenantId: string, timestamp: string): number {
  const scope = `${tenantId}:order`
  // SQLite stores numeric strings in this INTEGER column as numbers. Imported
  // text references sort above all numbers and must not become the counter.
  const top = db.prepare(`
    SELECT COALESCE(MAX(order_number), 0) AS value FROM customer_orders
    WHERE tenant_id = ? AND typeof(order_number) = 'integer'
  `).get(tenantId) as { value: number } | undefined
  const maxUsed = Math.max(0, Math.floor(Number(top?.value ?? 0)))
  const row = db.prepare(`
    INSERT INTO local_sequences(scope, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(scope) DO UPDATE SET value = MAX(value, ?) + 1, updated_at = excluded.updated_at
    RETURNING value
  `).get(scope, maxUsed + 1, timestamp, maxUsed) as { value: number } | undefined
  return Number(row?.value ?? maxUsed + 1)
}
