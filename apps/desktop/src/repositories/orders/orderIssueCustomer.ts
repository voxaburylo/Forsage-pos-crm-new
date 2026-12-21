import type { LocalDatabase } from '../../db/localDatabase'
import { accrueCashback } from '../cashbackAccrual'

/**
 * Гроші клієнта при видачі замовлення (винесено з orderRepository.ts 21.12.2026 — файл понад 1 500 рядків).
 * Викликати всередині транзакції видачі.
 */

/** Видача в борг: борг клієнта збільшується на недоплачене. */
export function addIssueDebt(db: LocalDatabase, tenantId: string, customerId: string | null | undefined, debtAmount: number, timestamp: string): void {
  if (debtAmount <= 0) return
  const customer = db.prepare(`SELECT COALESCE(debt_balance, 0) AS debt_balance FROM customers
    WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1`).get(customerId ?? '', tenantId) as { debt_balance: number } | undefined
  if (!customer) throw new Error('Клієнта замовлення не знайдено — видачу в борг не проведено')
  const debtAfter = Number(customer.debt_balance ?? 0) + debtAmount
  if (!Number.isSafeInteger(debtAfter)) throw new Error('Борг клієнта завеликий')
  db.prepare('UPDATE customers SET debt_balance = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
    .run(debtAfter, timestamp, timestamp, customerId ?? '', tenantId)
}

/** Бонуси «Накопичення» за видане замовлення — те саме правило, що в чеку. */
export const accrueIssueCashback = accrueCashback
