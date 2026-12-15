import { runTransaction } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'

/** The same guard applies to the legacy desktop route and a delayed sync
 * request. Lock the supplier before checking the tenant's current documents. */
export function deleteSupplierSafely(tenant: string, id: string, at: string, replay = false) {
  return runTransaction(async client => {
    const supplier = await client.query('SELECT deleted_at FROM suppliers WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [id, tenant])
    if (!supplier.rowCount || supplier.rows[0].deleted_at) {
      if (replay) return
      throw new AppError('NOT_FOUND', 'Постачальника не знайдено', 404)
    }
    const open = await client.query(`
      SELECT id FROM supply_invoices
      WHERE supplier_id=$1 AND tenant_id=$2 AND deleted_at IS NULL
        AND (status='draft' OR (status='posted' AND total<>COALESCE(paid_amount,0))) LIMIT 1
    `, [id, tenant])
    if (open.rowCount) throw new AppError('SUPPLIER_OPEN_INVOICE',
      'Постачальника не видалено. Звірте чернетки та неоплачені накладні.', 409)
    await client.query('UPDATE suppliers SET deleted_at=$3, is_active=false, updated_at=$3 WHERE id=$1 AND tenant_id=$2', [id, tenant, at])
  })
}
