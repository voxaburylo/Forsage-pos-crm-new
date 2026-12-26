import { formatMoney } from '@/lib/utils'

/**
 * Назви способів оплати на касі — одні в оплаті, чеках, журналі й боргах (26.12.2026, огляд каси, п. 32: в оплаті було
 * «Термінал», а в чеках той самий спосіб звався «Картка», поруч із «Переказом на карту»).
 */
export const PAY_LABEL: Record<string, string> = {
  cash: 'Готівка', card: 'Термінал', transfer: 'Переказ', debt: 'Борг', mixed: 'Змішана',
}

/** Друга частина змішаної оплати: переказ на карту (типово — так платять частіше) або термінал. */
export type SplitRest = 'transfer' | 'card'

export interface SplitAmounts {
  cash_amount: number
  card_amount: number
  transfer_amount: number
}

/** Готівка + решта одним способом. Суми завжди дають повну суму чека. */
export function splitAmounts(total: number, cash: number, rest: SplitRest): SplitAmounts {
  const other = Math.max(0, total - cash)
  return { cash_amount: cash, card_amount: rest === 'card' ? other : 0, transfer_amount: rest === 'transfer' ? other : 0 }
}

/**
 * Що видно касиру після продажу (п. 13): сума, спосіб і решта. Раніше показувався лише номер чека на дві з половиною секунди —
 * решту доводилось пам'ятати з вікна, яке вже закрилось.
 */
export function saleDoneText(sale: { number: string; total: number; method: string; split?: SplitAmounts; change?: number }): string {
  const parts = [`Продано на ${formatMoney(sale.total)}`]
  if (sale.method === 'mixed' && sale.split) {
    parts.push(`готівка ${formatMoney(sale.split.cash_amount)} + ${sale.split.card_amount > 0
      ? 'термінал ' + formatMoney(sale.split.card_amount) : 'переказ ' + formatMoney(sale.split.transfer_amount)}`)
  } else parts.push((PAY_LABEL[sale.method] ?? sale.method).toLowerCase())
  if (sale.change && sale.change > 0) parts.push(`решта ${formatMoney(sale.change)}`)
  parts.push('чек #' + sale.number)
  return parts.join(' · ')
}
