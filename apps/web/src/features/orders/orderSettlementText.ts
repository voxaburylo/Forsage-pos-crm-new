import { orderPaidAmount, type MoneyOrder } from './orderMoney'
import { canUseOrderCash } from './orderUx'
import { formatMoney } from '@/lib/utils'

export function paymentHint(role: string | undefined) {
  return role === 'manager'
    ? 'Після збереження відкрийте замовлення. Якщо маєте право приймати оплату, внесіть передоплату в картці. Інакше зверніться до касира.'
    : 'Після збереження внесіть передоплату в картці замовлення на ПК або на касі.'
}

export function cancellationText(order: MoneyOrder) {
  const paid = orderPaidAmount(order)
  return paid > 0 ? 'Внесено ' + formatMoney(paid) + '. Кошти повернуться на рахунок клієнта, бонуси — на бонусний баланс. Готівка зараз не видається.'
    : 'Замовлення буде скасовано, а резерв товару — звільнено.'
}

export type ManagerAccess = 'sale' | 'deposit' | 'handover' | null
type Rights = {order_payments?: boolean; order_issue?: boolean; order_debt?: boolean}

export function settlementAccess(role: string | undefined, rights?: Rights) {
  const till = canUseOrderCash(role)
  const manager = role === 'manager'
  const pay = till || (manager && rights?.order_payments === true)
  const issue = till || (pay && rights?.order_issue === true)
  const debt = till || (pay && rights?.order_debt === true)
  const access: ManagerAccess = issue ? 'sale' : pay ? 'deposit' : manager ? 'handover' : null
  return { access, pay, issue, debt }
}

// Going back from the debt tab, polling and StrictMode must not reopen a dismissed form.
export type OrderShortcut = 'deposit' | 'full' | 'partial'
export function orderShortcut(initial?: OrderShortcut) {
  let next = initial
  return () => {
    const current = next
    next = undefined
    return current
  }
}

export function managerSettlementAction(access: ManagerAccess, paid: boolean, arrived: boolean) {
  if (access === 'handover' || access === null) return null
  if (paid) return access === 'sale' && arrived ? 'Видача · оплачено' : null
  return access === 'deposit' || !arrived ? 'Оплата' : 'Оплата й видача'
}
