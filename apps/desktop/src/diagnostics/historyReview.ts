import type { LocalDatabase } from '../db/localDatabase'
import { inventoryRecounts } from '../repositories/inventoryRecounts'
import type { NightlyFinding } from './nightlyCheck'

export function historyReview(db: LocalDatabase, tenant: string): NightlyFinding[] {
  const findings: NightlyFinding[] = []
  // A refund or a later debt payment can legitimately be in a different shift from the receipt.
  const conflicts = db.prepare(`
    WITH operations AS (
      SELECT c.shift_id, c.created_at, COALESCE(r.sale_number,c.type) AS label,
        CASE WHEN c.type='sale_cash' THEN r.shift_id END AS expected
      FROM cash_operations c LEFT JOIN sales r ON r.id=c.sale_id AND r.tenant_id=c.tenant_id AND r.deleted_at IS NULL
      WHERE c.tenant_id=? AND c.deleted_at IS NULL AND c.shift_id IS NOT NULL
      UNION ALL
      SELECT p.shift_id, p.created_at, 'зам. №' || COALESCE(o.order_number, '—'), NULL
      FROM order_payments p LEFT JOIN customer_orders o ON o.id=p.order_id AND o.tenant_id=p.tenant_id
      WHERE p.tenant_id=? AND p.deleted_at IS NULL AND p.shift_id IS NOT NULL
    )
    SELECT x.label, substr(x.created_at,1,10) AS day, CASE
      WHEN s.id IS NULL THEN 'зміну не знайдено'
      WHEN julianday(x.created_at) < julianday(s.opened_at) OR julianday(x.created_at) > julianday(s.closed_at) THEN 'поза зміною'
      WHEN x.expected <> x.shift_id THEN 'інша зміна чека'
    END AS issue
    FROM operations x LEFT JOIN shifts s ON s.tenant_id=? AND s.id=x.shift_id AND s.deleted_at IS NULL
    WHERE issue IS NOT NULL ORDER BY x.created_at DESC
  `).all(tenant, tenant, tenant) as Array<{label:string; day:string; issue:string}>
  if (conflicts.length) findings.push({
    code: 'nightly-shift-links', severity: 'warning', title: 'Звірте операції з касовими змінами', count: conflicts.length,
    detail: `Операцій: ${conflicts.length}. ` + conflicts.slice(0, 6).map(r => `${r.day} · ${r.label} — ${r.issue}`).join('; ')
      + '. Перевірте первинні документи та звіти змін. Повторно гроші не проводьте.',
  })
  const stale = inventoryRecounts(db, tenant)
  if (stale.length) findings.push({
    code: 'nightly-open-inventory', severity: 'warning', title: 'Потрібен повторний підрахунок у ревізії', count: stale.length,
    detail: `Позицій після руху товару: ${stale.length}. ` + stale.slice(0, 6).map(r => `${r.session_name} · ${r.sku ?? 'картку не знайдено'}`).join('; ')
      + '. Перед завершенням ревізії введіть фактичну кількість знову.',
  })
  return findings
}

// Suggest a manual review only. Never use this looser key to merge or select a product.
export function reviewName(name: string) {
  const key = name.toLocaleLowerCase().replace(/\s+/g, ' ').trim()
  return /\d+\s*ah\b.*\d+\s*a\s+[rl]\+\s*\(l\d+\)$/.test(key) ? key.replace(/\s*\(l\d+\)$/, '') : key
}
