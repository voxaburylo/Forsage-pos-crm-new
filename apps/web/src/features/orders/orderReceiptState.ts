import { orderDue, orderPaidAmount, orderPayable, type MoneyOrder } from './orderMoney'

/**
 * Підпис під сумою у квитанції замовлення (11.12.2026, перевірка вкладки «Замовлення», помилка 6).
 *
 * Було: «ОПЛАЧЕНО ПОВНІСТЮ» друкувалось щоразу, коли залишок нуль, — а скасоване замовлення нічого не винне, тож
 * скасоване неоплачене виходило з написом «оплачено». Те саме — замовлення без цін, за яке нічого не внесено.
 */
export type ReceiptPaidState = 'canceled' | 'due' | 'paid' | 'none'

export function receiptPaidState(order: MoneyOrder): ReceiptPaidState {
  if (order.status === 'canceled') return 'canceled'
  if (orderDue(order) > 0) return 'due'
  return orderPayable(order) > 0 && orderPaidAmount(order) > 0 ? 'paid' : 'none'
}
