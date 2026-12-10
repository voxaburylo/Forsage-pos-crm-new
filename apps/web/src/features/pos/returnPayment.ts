import type { RefundMethod, SaleForReturn } from '@/types/return'

export type ReturnDebt = NonNullable<SaleForReturn['sale']['refund_debt']>

export function initialRefundMethod(debt?: ReturnDebt): RefundMethod {
  if (debt?.limit) return 'debt_reduction'
  return debt?.bank_method ? 'terminal' : 'cash'
}

export function fiscalRefundPayment(method: RefundMethod, bank: ReturnDebt['bank_method'], total: number) {
  return {
    cash: method === 'cash' ? total : 0,
    card: method === 'terminal' && bank !== 'transfer' ? total : 0,
    ...(method === 'terminal' && bank === 'transfer' ? { bank: total } : {}),
    check_total: total,
  }
}
