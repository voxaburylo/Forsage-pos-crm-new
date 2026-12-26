import type { LocalDatabase } from '../../db/localDatabase'

/**
 * Скасування помилкової видачі зарплати (26.12.2026, рішення власника: «лише власник і лише поки зміна відкрита»).
 * Гроші повертаються в залишок каси, а заробіток знову показується як невиданий. Нараховану ставку скасування не чіпає.
 */
export function cancellableDailyPayout(owner: boolean): void {
  if (!owner) throw new Error('Видачу зарплати може скасувати лише власник')
}

/** Внесок власника, записаний разом із цією виплатою (insertSalary пише обидва рухи одним моментом). */
export function ownerContributionOf(db: LocalDatabase, tenantId: string, payment: Record<string, any>): string | null {
  if (!payment.cash_operation_id) return null
  const rows = db.prepare(`
    SELECT contribution.id FROM cash_operations payout
    JOIN cash_operations contribution ON contribution.tenant_id = payout.tenant_id AND contribution.shift_id = payout.shift_id
      AND contribution.type = 'cash_in' AND contribution.source = 'owner_funds' AND contribution.deleted_at IS NULL
      AND contribution.amount = payout.amount AND contribution.employee_id = payout.employee_id
      AND contribution.work_date = payout.work_date AND contribution.created_at = payout.created_at
    WHERE payout.id = ? AND payout.tenant_id = ? AND payout.type = 'salary_payout' AND payout.source = 'owner_funds'
  `).all(payment.cash_operation_id, tenantId) as Array<{ id: string }>
  const paidByOwner = db.prepare("SELECT id FROM cash_operations WHERE id = ? AND tenant_id = ? AND source = 'owner_funds'").get(payment.cash_operation_id, tenantId)
  if (paidByOwner && rows.length !== 1) throw new Error('Не знайдено внесок власника за цією виплатою. Операцію не скасовано.')
  return rows[0]?.id ?? null
}
