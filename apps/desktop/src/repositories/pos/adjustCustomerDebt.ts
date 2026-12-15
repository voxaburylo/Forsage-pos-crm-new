import { randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../../db/localTypes'
import { activeSession } from '../../security/activeSession'
import { isDesktopChannelAllowed } from '../../security/desktopAuthorization'
import { idempotentMutation } from '../idempotentMutation'
import { debtCorrectionHolds } from './debtReceipts'

export interface DebtAdjustmentInput {
  operation_id: string
  customer_id: string
  expected_debt: number
  debt_balance: number
  reason: string
  user_id: string
  tenant_id?: string
}

const amountValid = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647
const failed = () => new Error('Коригування не збережено. Перевірте картку клієнта.')

/** A correction records a verified balance. No tender, sale, shift, deposit or cash movement is involved. */
export function adjustCustomerDebt(db: LocalDatabase, input: DebtAdjustmentInput) {
  const { customer_id: customer, user_id: user, expected_debt: before, debt_balance: after, operation_id: request } = input
  const tenant = input.tenant_id ?? DEFAULT_TENANT_ID
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  if (typeof request !== 'string' || !/^\S{1,128}$/.test(request)) throw new Error('Повторно відкрийте коригування боргу.')
  if (typeof customer !== 'string' || !customer.trim() || typeof user !== 'string' || !user.trim())
    throw new Error('Перевірте клієнта та працівника.')
  if (!reason || reason.length > 500 || reason.includes('\0')) throw new Error('Вкажіть причину коригування до 500 символів.')
  if (!amountValid(before) || !amountValid(after)) throw new Error('Перевірте суму боргу. Вкажіть невід’ємну суму з точністю до копійки.')
  if (before === after) throw new Error('Сума боргу не змінилася.')

  return db.transaction(() => {
    // Check the current staff record even for a retry after the user was demoted.
    const actor = activeSession(db, {id: user, tenant_id: tenant})
    if (!actor || !isDesktopChannelAllowed('desktop:pos:adjust-debt', actor.role))
      throw new Error('Коригувати борг може лише власник або адміністратор.')
    const change = { customer_id: customer, created_by: user, expected_debt: before,
      amount: after - before, balance_after: after, reason }
    const timestamp = new Date().toISOString(), event = randomUUID()
    const previous = JSON.stringify({debt_balance:before})
    let json: string
    const result = idempotentMutation(db, 'customer-adjustment:' + tenant, request, change, () => {
      const debt_holds = after < before ? debtCorrectionHolds(db,tenant,customer,after) : undefined
      json = JSON.stringify({...change, created_at: timestamp, debt_holds})
      const updated = db.prepare(`UPDATE customers SET debt_balance=?,dirty_at=?,updated_at=?
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL AND debt_balance=?`)
        .run(after,timestamp,timestamp,customer,tenant,before)
      if (updated.changes !== 1) throw new Error('Борг клієнта змінився або картку видалено. Відкрийте картку знову та звірте суму.')
      const logged = db.prepare(`INSERT INTO audit_log(event_id,tenant_id,device_id,user_id,action,entity_type,entity_id,before_json,after_json,created_at)
        VALUES(?,?,?,?,'customer.debt_adjusted','customer',?,?,?,?)`).run(event,tenant,db.deviceId,user,customer,previous,json,timestamp)
      const queued = db.prepare(`INSERT INTO sync_outbox(operation_id,tenant_id,device_id,aggregate_type,aggregate_id,operation_type,payload_json,status,created_at)
        VALUES(?,?,?,'customer',?,'customer.debt_adjusted',?,'pending',?)`).run(event,tenant,db.deviceId,customer,json,timestamp)
      if (logged.changes !== 1 || queued.changes !== 1) throw failed()
      return {data:{id:customer,debt_balance:after}}
    }, () => () => {
      const verified = db.prepare(`SELECT 1 FROM customers c JOIN audit_log a ON a.tenant_id=c.tenant_id AND a.entity_id=c.id
        JOIN sync_outbox o ON o.tenant_id=c.tenant_id AND o.aggregate_id=c.id AND o.operation_id=a.event_id
        WHERE c.id=? AND c.tenant_id=? AND c.debt_balance=? AND c.deleted_at IS NULL AND c.dirty_at=?
          AND a.event_id=? AND a.device_id=? AND a.user_id=? AND a.action='customer.debt_adjusted' AND a.entity_type='customer'
          AND a.before_json=? AND a.after_json=? AND a.created_at=?
          AND o.operation_type=a.action AND o.device_id=a.device_id AND o.aggregate_type=a.entity_type
          AND o.payload_json=a.after_json AND o.status='pending' AND o.created_at=a.created_at`)
        .get(customer,tenant,after,timestamp,event,db.deviceId,user,previous,json,timestamp)
      if (!verified) throw failed()
    })
    const live = db.prepare('SELECT debt_balance FROM customers WHERE tenant_id=? AND id=? AND deleted_at IS NULL').get(tenant,customer) as {debt_balance:number}|undefined
    if (live?.debt_balance !== result.data.debt_balance)
      throw Error('Попередню операцію вже проведено. Баланс змінився. Звірте історію перед новою дією.')
    return result
  })
}
