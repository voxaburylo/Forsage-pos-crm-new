import type { RefundMethod, SaleForReturn } from '@/types/return'

export type ReturnDebt = NonNullable<SaleForReturn['sale']['refund_debt']>

/** cashLeft — скільки за чек ще можна повернути готівкою (каса, 21.12.2026); 0 — чек сплачено карткою чи переказом. */
export function initialRefundMethod(debt?: ReturnDebt, cashLeft?: number | null): RefundMethod {
  if (debt?.limit) return 'debt_reduction'
  if (debt?.bank_method) return 'terminal'
  return cashLeft === 0 ? 'terminal' : 'cash'
}

/**
 * 26.12.2026 (огляд каси, п. 20): лише ті способи, які каса справді прийме. Чек без клієнта, сплачений переказом, пропонував
 * і готівку, і борг, і рахунок — відмова приходила аж після «Оформити».
 */
export function refundMethods(input: { offset: number; bank?: ReturnDebt['bank_method']; hasCustomer: boolean; cashLeft?: number | null; total: number }): RefundMethod[] {
  if (input.offset) return ['debt_reduction']
  const cashOk = !input.bank && (input.cashLeft == null || (input.cashLeft > 0 && input.total <= input.cashLeft))
  return [
    ...(cashOk ? ['cash' as const] : []),
    'terminal',
    ...(input.hasCustomer && !input.bank ? ['debt_reduction' as const] : []),
    ...(input.hasCustomer ? ['credit' as const] : []),
  ]
}

export function fiscalRefundPayment(method: RefundMethod, bank: ReturnDebt['bank_method'], total: number) {
  return {
    cash: method === 'cash' ? total : 0,
    card: method === 'terminal' && bank !== 'transfer' ? total : 0,
    ...(method === 'terminal' && bank === 'transfer' ? { bank: total } : {}),
    check_total: total,
  }
}
