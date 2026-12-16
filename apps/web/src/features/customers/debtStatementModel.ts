import { formatBusinessDate } from '@/lib/businessDate'
import { formatMoney } from '@/lib/utils'

type Row = { title: string; date: string; amount: number }
type Summary = { customer_id?: string; balance?: number; data: unknown[]; has_more: boolean }

export const changedStatement = 'Борг змінився. Оновіть список і звірте суму.'
const invalid = 'Не вдалося звірити склад боргу з касою.'
const numberText = (s: unknown) => typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : ''

/** Only complete, reconciled read snapshots may be copied to a customer. */
export function debtStatement(result: Summary, id: string, balance: number) {
  if (result?.customer_id !== id || !Array.isArray(result.data) || result.has_more !== false) throw Error(invalid)
  if (result.balance !== balance || balance <= 0 || !Number.isSafeInteger(balance)) throw Error(changedStatement)
  const rows: Row[] = []
  const seen = new Set<string>()
  let total = 0
  for (const entry of result.data) {
    const item = entry as Record<string, unknown>
    const amount = item?.amount
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0 || amount > balance - total)
      throw Error(invalid)
    const key = item.kind === 'receipt' ? 'receipt:' + numberText(item.sale_id) : String(item.kind)
    if (seen.has(key)) throw Error(invalid)
    seen.add(key)
    if (item.kind === 'receipt') {
      if (!numberText(item.sale_id) || !numberText(item.sale_number)) throw Error(invalid)
      const order = numberText(item.order_number)
      const title = order ? 'Замовлення №' + order : 'Чек №' + numberText(item.sale_number)
      const issued = numberText(item.issued_at)
      const date = Number.isFinite(Date.parse(issued)) ? formatBusinessDate(issued) : ''
      rows.push({ title, date, amount })
    } else if (item.kind === 'manual' || item.kind === 'unallocated') {
      rows.push({ title: item.kind === 'manual' ? 'Додано вручну' : 'Без розподілу за чеками', date: '', amount })
    } else throw Error(invalid)
    total += amount
  }
  if (total !== balance) throw Error(invalid)
  const text = ['Форсаж — звірка заборгованості',
    ...rows.map(row => row.title + (row.date ? ' від ' + row.date : '') + ' — ' + formatMoney(row.amount)),
    'Загальний борг — ' + formatMoney(balance)].join('\n')
  return {rows, text}
}
