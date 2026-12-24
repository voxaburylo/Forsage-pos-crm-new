import type { LocalDatabase } from '../db/localDatabase'

/** Джерело оплати «аванс постачальника»: гроші вже заплачено раніше, нових не беруть. */
export const SUPPLIER_ADVANCE = 'supplier_advance' as const

const SQL = `
  SELECT supplier_id, SUM(amount) AS amount FROM (
    SELECT supplier_id, paid_amount AS amount FROM supply_invoices
      WHERE tenant_id = @tenant AND status = 'cancelled' AND deleted_at IS NULL AND supplier_id IS NOT NULL
    UNION ALL
    SELECT supplier_id, -amount FROM supplier_payments
      WHERE tenant_id = @tenant AND fund_source = 'supplier_advance' AND deleted_at IS NULL AND supplier_id IS NOT NULL
  )`

/** Рішення власника 24.12.2026 («варіант А»): власник скасовує оплачену накладну, а її оплата лишається за постачальником.
 * Окремої суми авансу ніде не зберігаємо: це оплати скасованих накладних мінус те, що вже зараховано в інші накладні.
 * Скасували накладну, закриту авансом, — її оплата повертається в аванс тією ж формулою. */
export function supplierAdvance(db: LocalDatabase, tenant: string, supplierId: string | null | undefined): number {
  if (!supplierId) return 0
  const row = db.prepare(SQL + ' WHERE supplier_id = @supplier').get({ tenant, supplier: supplierId }) as { amount: number | null } | undefined
  return Number(row?.amount ?? 0)
}

export function listSupplierAdvances(db: LocalDatabase, tenant: string): Array<{ supplier_id: string; amount: number }> {
  return (db.prepare(SQL + ' GROUP BY supplier_id HAVING SUM(amount) <> 0 ORDER BY supplier_id').all({ tenant }) as any[])
    .map(row => ({ supplier_id: String(row.supplier_id), amount: Number(row.amount) }))
}

export function assertSupplierAdvance(db: LocalDatabase, tenant: string, supplierId: string | null, amount: number): void {
  const available = supplierAdvance(db, tenant, supplierId)
  if (amount > available) throw new Error('Авансу в постачальника менше, ніж потрібно: є ' + (Math.max(0, available) / 100).toFixed(2) + ' грн. Оновіть накладну.')
}
