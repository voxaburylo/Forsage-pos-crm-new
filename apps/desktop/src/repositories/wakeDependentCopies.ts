import type { LocalDatabase } from '../db/localDatabase'

type Confirmation = { tenant_id: string; aggregate_id: string; operation_type: string }
type Delayed = { sequence: number; tenant_id: string; payload_json: string; last_error: string; operation_type: string }

/**
 * A 402 outage can exhaust the fast retries before the server sees any card.
 * Once its prerequisite is acknowledged, let the normal sender retry the same
 * document. Never change the payload, status, operation ID or attempt count.
 */
export function wakeDependentCopies(db: LocalDatabase, confirmed: readonly Confirmation[]): void {
  const cards = new Set<string>(), shifts = new Set<string>()
  for (const row of confirmed) {
    const key = row.tenant_id + ':' + row.aggregate_id
    if (row.operation_type === 'product.upsert') cards.add(key)
    if (row.operation_type === 'shift.opened') shifts.add(key)
  }
  if (!cards.size && !shifts.size) return
  const delayed = db.prepare(`SELECT sequence, tenant_id, operation_type, payload_json, last_error
    FROM sync_outbox WHERE status = 'failed' AND next_attempt_at IS NOT NULL AND (
      (operation_type = 'supplier_invoice.created' AND last_error LIKE 'Спочатку передайте картки всіх товарів приходу%')
      OR (operation_type IN ('sale.completed', 'cash_operation.created', 'supplier_invoice.created')
        AND (last_error LIKE 'Спочатку потрібно передати копію касової зміни%'
          OR last_error LIKE 'Спочатку потрібна копія первісної касової зміни%'))
    )`).all() as unknown as Delayed[]
  if (!delayed.length) return
  const wake = db.prepare("UPDATE sync_outbox SET next_attempt_at = NULL WHERE sequence = ? AND tenant_id = ? AND status = 'failed'")
  let outstanding: Set<string> | undefined
  for (const row of delayed) {
    const prefix = row.tenant_id + ':'
    let payload: { items?: { product_id?: unknown }[]; shift_id?: unknown } | null
    try { payload = JSON.parse(row.payload_json) } catch { continue }
    if (row.last_error.startsWith('Спочатку передайте картки')) {
      if (!Array.isArray(payload?.items) || !payload.items.length || payload.items.some(item => typeof item?.product_id !== 'string' || !item.product_id)) continue
      const keys = payload.items.map(item => prefix + String(item.product_id))
      if (!keys.some(key => cards.has(key))) continue
      outstanding ??= new Set(db.prepare(`SELECT tenant_id, aggregate_id FROM sync_outbox
        WHERE status IN ('pending','failed') AND operation_type = 'product.upsert'`).all()
        .map(item => String(item.tenant_id) + ':' + String(item.aggregate_id)))
      if (keys.some(key => outstanding!.has(key))) continue
    } else if (typeof payload?.shift_id !== 'string' || !shifts.has(prefix + payload.shift_id)) continue
    wake.run(row.sequence, row.tenant_id)
  }
}
