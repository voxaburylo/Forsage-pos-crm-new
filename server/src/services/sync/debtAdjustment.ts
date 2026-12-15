import { runTransaction } from '../../db/pg.js'
import { AppError } from '../../middleware/errorHandler.js'
import { isUuid, type SyncOutboxOperation } from './syncCore.js'

const valid = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647

export function validateDebtAdjustment(tenant: string, operation: SyncOutboxOperation) {
  const p = operation.payload ?? {}
  if (operation.operation_type !== 'customer.debt_adjusted' || operation.aggregate_type !== 'customer'
    || operation.tenant_id !== tenant || !isUuid(operation.operation_id) || !isUuid(p.created_by)
    || !isUuid(p.customer_id) || p.customer_id !== operation.aggregate_id
    || !valid(p.expected_debt) || !valid(p.balance_after) || !p.amount || p.amount !== p.balance_after - p.expected_debt
    || (p.debt_holds !== undefined && (!p.debt_holds || typeof p.debt_holds !== 'object' || Array.isArray(p.debt_holds)
      || Object.entries(p.debt_holds).some(([id,amount])=>!isUuid(id) || !valid(amount as number) || !amount)))
    || typeof p.reason !== 'string' || !p.reason.trim() || p.reason.length > 500 || p.reason.includes('\0')
    || typeof p.created_at !== 'string' || !Number.isFinite(Date.parse(p.created_at)))
    throw new AppError('DEBT_ADJUSTMENT_INVALID', 'Перевірте суму та причину коригування боргу.', 422)
  return p
}

/** Only the signed canonical snapshot may change the balance. This event can
 * arrive after additional sales or payments and never replays its delta. */
export async function applyDebtAdjustmentAudit(tenant: string, operation: SyncOutboxOperation) {
  if (!operation.balance_mirrored) throw new AppError('MIRROR_SIGNATURE_REQUIRED', 'Не підтверджено баланс клієнта.', 409)
  const p = validateDebtAdjustment(tenant, operation)
  const details = JSON.stringify({amount:p.amount, balance_before:p.expected_debt, balance_after:p.balance_after, reason:p.reason, debt_holds:p.debt_holds})
  await runTransaction(async client => {
    const customer = await client.query('SELECT id FROM customers WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant,p.customer_id])
    if (!customer.rowCount) throw new AppError('SYNC_CUSTOMER_NOT_FOUND', 'Спочатку передайте картку клієнта.', 409)
    const args = [operation.operation_id,tenant,p.created_by,p.customer_id,details,p.created_at]
    const insert = await client.query(`
      INSERT INTO audit_log(id,tenant_id,user_id,user_name,action,entity_type,entity_id,new_value,created_at)
      VALUES ($1,$2,$3,'Каса','DEBT_ADJUSTMENT','customers',$4,$5::jsonb,$6)
      ON CONFLICT(id) DO NOTHING RETURNING id`, args)
    if (!insert.rowCount) {
      const same = await client.query(`SELECT 1 FROM audit_log WHERE id=$1 AND tenant_id=$2 AND user_id=$3
        AND action='DEBT_ADJUSTMENT' AND entity_type='customers' AND entity_id=$4 AND new_value=$5::jsonb AND created_at=$6`, args)
      if (!same.rowCount) throw new AppError('DEBT_ADJUSTMENT_CONFLICT', 'Повтор коригування містить інші дані.', 409)
      return
    }
    await client.query('UPDATE customers SET updated_at=GREATEST(updated_at,$3::timestamptz) WHERE tenant_id=$1 AND id=$2',
      [tenant,p.customer_id,operation.applied_at ?? operation.created_at])
  })
}
