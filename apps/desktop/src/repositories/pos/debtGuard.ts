import type { LocalDatabase } from '../../db/localDatabase'

export interface DebtApproval {
  customerId: string | null
  expected_updated_at?: string
  expected_picked_at?: string
  amount: number
  balance?: number
  limit?: number
  confirmed?: boolean
}

export function readDebtTerms(db: LocalDatabase, tenant: string, customerId: string) {
  const row = db.prepare('SELECT debt_balance FROM customers WHERE id=? AND tenant_id=? AND deleted_at IS NULL')
    .get(customerId, tenant) as { debt_balance:number } | undefined
  if (!row) throw Error('Клієнта не знайдено. Звірте картку клієнта.')
  const settings = db.prepare("SELECT value_json FROM app_meta WHERE key='shop_settings'").get() as {value_json:string} | undefined
  let limit = 0
  try { limit = Number(JSON.parse(settings?.value_json ?? '{}').default_debt_limit_kopecks ?? 0) }
  catch { limit = NaN }
  return { balance:row.debt_balance, limit:Number.isSafeInteger(limit) && limit >= 0 ? limit : null }
}

// Приймаємо від інтерфейсу тільки суму, яку бачив касир. Борг завжди обчислюємо заново в транзакції.
export function checkDebt(db: LocalDatabase, tenant: string, customerId: string | null, amount: number, approval?: DebtApproval) {
  const changed = 'Клієнт, сума, борг або ліміт змінилися. Повторно відкрийте розрахунок.'
  if (approval && (approval.customerId !== customerId || approval.amount !== amount)) throw Error(changed)
  if (amount === 0) return
  if (!customerId || !Number.isSafeInteger(amount) || amount < 0) throw Error('Перевірте клієнта та суму боргу.')
  const { balance, limit } = readDebtTerms(db, tenant, customerId)
  if (limit === null || !Number.isSafeInteger(balance) || balance < 0 || !Number.isSafeInteger(balance + amount))
    throw Error('Не вдалося звірити борг або ліміт.')
  if (approval && (approval.balance !== balance || approval.limit !== limit)) throw Error(changed)
  if (limit > 0 && balance + amount > limit && approval?.confirmed !== true)
    throw Error('Підтвердьте перевищення ліміту боргу.')
}
