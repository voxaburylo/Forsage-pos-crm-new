import type { Customer, PaginatedCustomers } from '@/types/customer'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'

export type Debtor = Pick<Customer, 'id' | 'full_name' | 'phone' | 'debt_balance' | 'card_barcode' | 'client_status'>
export type DebtAction = 'pay' | 'adjust'
export type DebtSelection = { customer: Debtor; action: DebtAction }
export const debtRoles = ['owner', 'admin', 'cashier', 'manager']
export const changedDebt = 'Борг змінився. Закрийте вікно й перевірте актуальну суму.'
export const maxDebt = 2_147_483_647

export function debtEntry(action: DebtAction, current: number, text: string, reason: string) {
  const cents = parseMoneyInput(text)
  const editing = action === 'adjust'
  if (!Number.isSafeInteger(current) || current <= 0) return { error: changedDebt }
  if (cents == null || cents > maxDebt) return { error: cents != null ? 'Завелика сума.' : moneyFormatHint }
  if (!editing && cents === 0) return { error: 'Вкажіть суму понад 0 грн.' }
  if (!editing && cents > current) return { error: 'Сума перевищує борг клієнта.' }
  if (editing && cents === current) return { error: 'Введіть новий залишок боргу.' }
  const balance = editing ? cents : current - cents
  if (editing && (!reason.trim() || reason.length > 500)) return { balance, error: 'Вкажіть причину коригування до 500 символів.' }
  return { cents, balance, error: '' }
}

// Never show a partial total or silently drop clients if the list changed between pages.
export async function debtorPages(read: (page: number) => Promise<PaginatedCustomers>, active = () => true) {
  const rows = new Map<string, Debtor>()
  const invalid = 'Не вдалося звірити всіх боржників. Оновіть список.'
  let total: number | undefined
  for (let page = 1; ; page++) {
    const { data, pagination: meta } = await read(page)
    if (!active()) return []
    if (!meta || !Array.isArray(data) || meta.page !== page || !Number.isSafeInteger(meta.total) || meta.total < 0 ||
        !Number.isInteger(meta.total_pages) || meta.total_pages < 0 || (total !== undefined && total !== meta.total)) throw Error(invalid)
    total = meta.total
    for (const customer of data) {
      if (!customer.id || !Number.isSafeInteger(customer.debt_balance) || customer.debt_balance <= 0 || rows.has(customer.id)) throw Error(invalid)
      rows.set(customer.id,customer)
    }
    if (page >= meta.total_pages) break
    if (!data.length || rows.size >= total) throw Error(invalid)
  }
  if (rows.size !== total) throw Error(invalid)
  return [...rows.values()].sort((a,b) => b.debt_balance - a.debt_balance || a.id.localeCompare(b.id))
}

export function debtorMatches(c: Debtor, input: string) {
  const q = input.trim().toLocaleLowerCase('uk-UA')
  const digits = q.replace(/\D/g, '')
  if (!q || c.full_name?.toLocaleLowerCase('uk-UA').includes(q) || c.card_barcode?.toLocaleLowerCase('uk-UA').includes(q)) return true
  if (c.client_status === 'sto' && ['сто','sto'].includes(q)) return true
  if (digits && /^[+\d ()-]+$/.test(q) && c.phone?.replace(/\D/g, '').includes(digits.replace(/^38(?=0\d{9}$)/,''))) return true
  return parseMoneyInput(q) === c.debt_balance
}
