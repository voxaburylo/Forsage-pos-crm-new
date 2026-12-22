import { formatMoney } from '@/lib/utils'

export interface MergeCandidate {
  id: string; full_name: string | null; phone: string | null
  debt_balance?: number | null; deposit_balance?: number | null; bonus_balance?: number | null
}

/** Що перейде до основної картки — рядками для підтвердження. Суми показуємо лише ненульові. */
export function mergeSummary(duplicate: MergeCandidate): string[] {
  const lines = ['Чеки, замовлення, повернення й авто перейдуть до основної картки.']
  const money: Array<[string, number]> = [['Борг', Number(duplicate.debt_balance ?? 0)], ['Кошти на рахунку', Number(duplicate.deposit_balance ?? 0)], ['Бонуси', Number(duplicate.bonus_balance ?? 0)]]
  for (const [label, amount] of money) if (amount > 0) lines.push(`${label} ${formatMoney(amount)} додасться до основної картки.`)
  lines.push('Ім’я, телефон і знижка лишаються від основної картки.')
  return lines
}
