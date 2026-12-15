import { customerApi } from '@/features/customers/customerApi'
import { formatMoney } from '@/lib/utils'

export type DebtApproval = {
  customerId: string | null
  amount: number
  balance?: number
  limit?: number
  confirmed?: boolean
}

export type DebtTerms = { balance:number; limit:number | null }

export async function orderDebtApproval(customerId:string | null, amount:number, question?:string): Promise<DebtApproval | null> {
  if (!amount) return {customerId, amount:0}
  if (!customerId) throw Error('Виберіть клієнта для видачі в борг.')
  const {data} = await customerApi.get(customerId)
  const terms = (data as {debt_terms?:DebtTerms}).debt_terms
  const balance = Number(data.debt_balance)
  const limit = terms?.limit
  if (data.id !== customerId || data.debt_balance == null || !Number.isSafeInteger(balance) ||
      balance < 0 || terms?.balance !== balance || limit == null || !Number.isSafeInteger(limit) || limit < 0)
    throw Error('Не вдалося звірити борг і ліміт. Перевірте з’єднання та версію головної каси.')
  const after = balance + amount
  const over = limit > 0 && after > limit
  const summary = 'Загальний борг стане ' + formatMoney(after) + (over ? ' — понад ліміт ' + formatMoney(limit) : '')
  if ((question || over) && !window.confirm([question || 'Видати в борг на ' + formatMoney(amount) + '?', summary].join('\n\n'))) return null
  return {customerId, amount, balance, limit, confirmed:over}
}
