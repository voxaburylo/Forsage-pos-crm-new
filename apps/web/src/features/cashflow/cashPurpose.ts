import type { CashOperation } from '@/types/cashOperation'

const SOURCE: Record<string, Record<string, string>> = {
  in: { change_fund: 'Розмін у касу', owner_funds: 'Власні кошти власника', cashbox: 'Готівка в касу', other: 'Інше внесення' },
  out: { cashbox: 'Виручка з каси', owner_funds: 'Повернення власнику', other: 'Інша видача' },
}

/** Звідки чи для чого гроші — те, що касир вибрав у вікні «Готівкова операція», або вид виплати (п. 27). */
export function cashPurpose(operation: Pick<CashOperation, 'type' | 'kind' | 'source'>): string {
  if (operation.kind === 'salary_payout') return operation.source === 'owner_funds' ? 'Зарплата коштами власника' : 'Зарплата'
  if (operation.kind === 'supplier_payment') return 'Оплата постачальнику'
  return SOURCE[operation.type]?.[operation.source ?? ''] ?? '—'
}
