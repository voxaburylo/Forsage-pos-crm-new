import type { LocalDatabase } from '../../db/localDatabase'
import { cashSum } from '../cashBalance'

export type ShiftMoneyByMethod = { cash: number; card: number; transfer: number; account: number; debt: number }

type ReportShift = { id: string; cashier_id: string; opened_at: string; closed_at: string | null }
type RefundRow = {
  id: string; sale_id: string; shift_id: string | null; cash_shift_id: string | null
  event_shift_ids: string; interval_shift_ids: string; known_link_shift_ids: string
  refund_method: string; refund_kopecks: number; split_cash: number
  bank_remainder: number; bank_method: 'card' | 'transfer' | null
}

/**
 * 26.12.2026 (власник: «А якщо перевод був на картку»): клієнт переказав гроші на картку, їх повернули на картку, а звіт
 * зміни віднімав повернення від «Термінала» — спосіб записувався лише для чеків із боргом. Тепер спосіб беремо з оплат
 * самого чека (або замовлення): був переказ і не було термінала — це повернення переказу. Було і те, й те — як раніше,
 * термінал: звідки саме повернули, каса не знає. Рахується під час читання, тож виправляє й уже записані повернення.
 */
function paidByTransferOnly(db: LocalDatabase, tenantId: string, saleId: string): boolean {
  const methods = new Set((db.prepare(`
    SELECT method FROM sale_payments WHERE tenant_id = ? AND sale_id = ? AND amount > 0 AND deleted_at IS NULL
    UNION SELECT p.method FROM order_payments p JOIN customer_orders o ON o.id = p.order_id AND o.tenant_id = p.tenant_id
      WHERE o.tenant_id = ? AND o.sale_id = ? AND p.amount > 0 AND p.deleted_at IS NULL
  `).all(tenantId, saleId, tenantId, saleId) as Array<{ method: string }>).map(row => row.method))
  if (methods.size) return methods.has('transfer') && !methods.has('card')
  // Старі чеки без рядків оплати — за підсумковими стовпцями.
  const sale = db.prepare('SELECT COALESCE(card_amount, 0) AS card, COALESCE(transfer_amount, 0) AS transfer FROM sales WHERE tenant_id = ? AND id = ?')
    .get(tenantId, saleId) as { card: number; transfer: number } | undefined
  return !!sale && Number(sale.transfer) > 0 && Number(sale.card) <= 0
}

/** Read-only compatibility for returns written before shift_id was persisted.
 * Exact links outrank time. Conflicting links or overlapping shifts are never guessed.
 * Do not use the original sale's shift: a refund may happen days later.
 */
export function readShiftRefunds(db: LocalDatabase, tenantId: string, shift: ReportShift) {
  const until = shift.closed_at ?? new Date().toISOString()
  const rows = db.prepare(`
    WITH event_links AS (
      SELECT aggregate_id,
             json_extract(CASE WHEN json_valid(payload_json) THEN payload_json ELSE '{}' END, '$.shift_id') AS shift_id
      FROM sync_outbox
      WHERE tenant_id = ? AND aggregate_type = 'customer_return' AND operation_type = 'return.created'
    )
    SELECT r.id, r.sale_id, r.shift_id, r.refund_method, r.refund_kopecks, c.shift_id AS cash_shift_id,
           r.bank_remainder, r.bank_method,
           CASE WHEN c.type = 'cash_out' AND r.refund_method = 'debt_reduction' THEN c.amount ELSE 0 END AS split_cash,
           (SELECT json_group_array(e.shift_id) FROM event_links e
            WHERE e.aggregate_id = r.id AND typeof(e.shift_id) = 'text' AND length(trim(e.shift_id)) > 0) AS event_shift_ids,
           (SELECT json_group_array(s.id) FROM shifts s
            WHERE s.tenant_id = r.tenant_id AND (s.id = r.shift_id OR s.id = c.shift_id
              OR s.id IN (SELECT e.shift_id FROM event_links e WHERE e.aggregate_id = r.id))) AS known_link_shift_ids,
           (SELECT json_group_array(s.id) FROM shifts s
            WHERE s.tenant_id = r.tenant_id AND s.cashier_id = r.approved_by
              AND s.deleted_at IS NULL AND s.status IN ('open', 'closed')
              AND julianday(r.created_at) >= julianday(s.opened_at)
              AND julianday(r.created_at) <= julianday(COALESCE(s.closed_at, ?))) AS interval_shift_ids
    FROM customer_returns r
    LEFT JOIN cash_operations c ON c.id = r.id AND c.tenant_id = r.tenant_id
      AND (c.type = 'return_cash' OR (c.type = 'cash_out' AND r.refund_method = 'debt_reduction')) AND c.deleted_at IS NULL
    WHERE r.tenant_id = ? AND r.deleted_at IS NULL AND r.status = 'completed'
      AND (
        r.shift_id = ? OR c.shift_id = ?
        OR r.id IN (SELECT aggregate_id FROM event_links WHERE shift_id = ?)
        OR (r.approved_by = ?
          AND julianday(r.created_at) >= julianday(?)
          AND julianday(r.created_at) <= julianday(?))
      )
  `).all(tenantId, until, tenantId, shift.id, shift.id, shift.id, shift.cashier_id, shift.opened_at, until) as RefundRow[]

  const byMethod: ShiftMoneyByMethod = { cash: 0, card: 0, transfer: 0, account: 0, debt: 0 }
  const methods: Record<string, keyof ShiftMoneyByMethod> = {
    cash: 'cash', terminal: 'card', credit: 'account', debt_reduction: 'debt',
  }
  let total = 0, unassignedCount = 0
  for (const row of rows) {
    const exact = new Set<string>([row.shift_id, row.cash_shift_id, ...JSON.parse(row.event_shift_ids)]
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
    const knownLinks = new Set<string>(JSON.parse(row.known_link_shift_ids))
    if ([...exact].some(id => !knownLinks.has(id))) {
      unassignedCount += 1
      continue
    }
    const intervals = new Set<string>(JSON.parse(row.interval_shift_ids))
    const evidence = exact.size ? exact : intervals
    if (evidence.size === 1 && !evidence.has(shift.id)) continue
    if (evidence.size !== 1 || !evidence.has(shift.id)) {
      unassignedCount += 1
      continue
    }
    const bucket = row.refund_method === 'terminal' && (row.bank_method ?? (paidByTransferOnly(db, tenantId, row.sale_id) ? 'transfer' : 'card')) === 'transfer'
      ? 'transfer' : Object.hasOwn(methods, row.refund_method) ? methods[row.refund_method] : undefined
    const amount = Number(row.refund_kopecks)
    if (!bucket || !Number.isSafeInteger(amount) || amount < 0) {
      unassignedCount += 1
      continue
    }
    const split = Number(row.split_cash)
    if (!Number.isSafeInteger(split) || split < 0 || split > amount) { unassignedCount++; continue }
    const bank = Number(row.bank_remainder)
    if (!Number.isSafeInteger(bank) || bank < 0 || bank > amount ||
      (bank > 0 && (split || bucket !== 'debt' || (row.bank_method !== 'card' && row.bank_method !== 'transfer')))) {
      unassignedCount++
      continue
    }
    if (bank && row.bank_method) byMethod[row.bank_method] = cashSum(byMethod[row.bank_method], bank)
    byMethod[bucket] = cashSum(byMethod[bucket], amount - split - bank)
    byMethod.cash = cashSum(byMethod.cash, split)
    total = cashSum(total, amount)
  }
  // Reducing an unpaid debt changes net sales, not money already received.
  return { total, byMethod, paymentRefunded: total - byMethod.debt, unassignedCount }
}
