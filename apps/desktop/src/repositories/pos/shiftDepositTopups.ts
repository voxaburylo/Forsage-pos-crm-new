import type { LocalDatabase } from '../../db/localDatabase'

/**
 * Поповнення рахунків клієнтів у зміні за способом оплати (21.12.2026, перевірка QA Б4).
 * Готівка вже є в «Внесення в касу» (cash_in), а картка й переказ раніше не потрапляли у звіт зовсім —
 * касир не бачив, скільки має сходитися з терміналом. Це не виторг: гроші лягають на рахунок клієнта.
 */
export function shiftDepositTopups(db: LocalDatabase, tenantId: string, shiftId: string): { cash: number; card: number; transfer: number } {
  const rows = db.prepare(`
    SELECT method, COALESCE(SUM(amount), 0) AS amount FROM customer_deposit_transactions
    WHERE tenant_id = ? AND shift_id = ? AND amount > 0 AND deleted_at IS NULL
      AND method IN ('cash', 'card', 'transfer')
    GROUP BY method
  `).all(tenantId, shiftId) as Array<{ method: 'cash' | 'card' | 'transfer'; amount: number }>
  const result = { cash: 0, card: 0, transfer: 0 }
  for (const row of rows) result[row.method] = Number(row.amount)
  return result
}

/**
 * Видачі з рахунків клієнтів у зміні за способом (22.12.2026, перевірка QA Е2). Готівка вже є в «Видача з каси»
 * (cash_out); видача карткою чи переказом раніше не потрапляла у звіт зміни зовсім. Суми — додатні числа.
 */
export function shiftDepositPayouts(db: LocalDatabase, tenantId: string, shiftId: string): { cash: number; card: number; transfer: number } {
  const rows = db.prepare(`
    SELECT method, COALESCE(SUM(-amount), 0) AS amount FROM customer_deposit_transactions
    WHERE tenant_id = ? AND shift_id = ? AND amount < 0 AND deleted_at IS NULL
      AND method IN ('cash', 'card', 'transfer')
    GROUP BY method
  `).all(tenantId, shiftId) as Array<{ method: 'cash' | 'card' | 'transfer'; amount: number }>
  const result = { cash: 0, card: 0, transfer: 0 }
  for (const row of rows) result[row.method] = Number(row.amount)
  return result
}
