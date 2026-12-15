import { orderPaidAmount, type MoneyOrder } from './orderMoney'
import { formatMoney } from '@/lib/utils'

export function paymentHint(role: string | undefined) {
  return role === 'manager'
    ? 'Після збереження відкрийте замовлення. Якщо маєте право приймати оплату, внесіть передоплату в картці. Інакше зверніться до касира.'
    : 'Після збереження знайдіть замовлення на касі за номером, телефоном або карткою клієнта.'
}

export function cancellationText(order: MoneyOrder) {
  const paid = orderPaidAmount(order)
  return paid > 0 ? 'Внесено ' + formatMoney(paid) + '. Кошти повернуться на рахунок клієнта, бонуси — на бонусний баланс. Готівка зараз не видається.'
    : 'Замовлення буде скасовано, а резерв товару — звільнено.'
}

export type ManagerAccess = 'sale' | 'deposit' | 'handover' | null
export function managerSettlementAction(access: ManagerAccess, paid: boolean, arrived: boolean) {
  if (access === 'handover' || access === null) return null
  if (paid) return access === 'sale' && arrived ? 'Видача · оплачено' : null
  return access === 'deposit' || !arrived ? 'Оплата' : 'Оплата й видача'
}
