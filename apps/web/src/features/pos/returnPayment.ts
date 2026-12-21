import type { RefundMethod, SaleForReturn } from '@/types/return'

export type ReturnDebt = NonNullable<SaleForReturn['sale']['refund_debt']>

/** cashLeft — скільки за чек ще можна повернути готівкою (каса, 21.12.2026); 0 — чек сплачено карткою чи переказом. */
export function initialRefundMethod(debt?: ReturnDebt, cashLeft?: number | null): RefundMethod {
  if (debt?.limit) return 'debt_reduction'
  if (debt?.bank_method) return 'terminal'
  return cashLeft === 0 ? 'terminal' : 'cash'
}

export function fiscalRefundPayment(method: RefundMethod, bank: ReturnDebt['bank_method'], total: number) {
  return {
    cash: method === 'cash' ? total : 0,
    card: method === 'terminal' && bank !== 'transfer' ? total : 0,
    ...(method === 'terminal' && bank === 'transfer' ? { bank: total } : {}),
    check_total: total,
  }
}
