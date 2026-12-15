import type { Customer, PaginatedCustomers } from '@/types/customer'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'

export type Debtor = Pick<Customer, 'id' | 'full_name' | 'phone' | 'debt_balance' | 'card_barcode' | 'client_status'>
export type DebtAction = 'pay' | 'adjust' | 'add'
export type DebtSelection = { customer: Debtor; action: DebtAction; match?: string }
export const debtRoles = ['owner', 'admin', 'cashier', 'manager']
export const changedDebt = 'Борг змінився. Закрийте вікно й перевірте актуальну суму.'
export const maxDebt = 2_147_483_647

export function debtEntry(action: DebtAction, current: number, text: string, reason: string) {
  const cents = parseMoneyInput(text)
  const editing = action !== 'pay'
  if (!Number.isSafeInteger(current) || current < 0 || (current === 0 && action !== 'add')) return { error: changedDebt }
  if (cents == null || cents > maxDebt) return { error: cents != null ? 'Завелика сума.' : moneyFormatHint }
  if (action === 'add' && (cents === 0 || cents > maxDebt - current)) return { error: 'Перевірте суму нового боргу.' }
  if (!editing && cents === 0) return { error: 'Вкажіть суму понад 0 грн.' }
  if (!editing && cents > current) return { error: 'Сума перевищує борг клієнта.' }
  if (action === 'adjust' && cents === current) return { error: 'Введіть новий залишок боргу.' }
  const balance = action === 'add' ? current + cents : editing ? cents : current - cents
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

type DebtorHit = { customer: Debtor; match?: string; exact?: boolean }

const normalizedPhone = (text: string) => text.replace(/\D/g, '').replace(/^(?:0038|38|8)(?=0\d{9}$)/, '')
const cardKey = (code: string) => code.replace(/\s/g,'').toLocaleLowerCase('uk-UA')

/** Compare all pages before applying the debt order. A phone may be part of another customer's card. */
export function findDebtors(customers: readonly Debtor[], input: string): DebtorHit[] {
  const q = input.trim().toLocaleLowerCase('uk-UA')
  if (!q) return customers.map(customer=>({customer}))
  const card = cardKey(q)
  const phone = /^[+\d ().-]+$/.test(q) ? normalizedPhone(q) : ''
  const fullPhone = /^0\d{9}$/.test(phone)
  const amount = parseMoneyInput(q)
  const exact: DebtorHit[] = []
  const other: DebtorHit[] = []
  for (const customer of customers) {
    const barcode = cardKey(customer.card_barcode ?? '')
    const stored = customer.phone?.replace(/\D/g,'') ?? ''
    const cardLabel = 'Картка ··' + barcode.slice(-4).toUpperCase()
    const cardHit = barcode === card
    const phoneHit = fullPhone && normalizedPhone(stored) === phone
    if (cardHit || phoneHit) {
      exact.push({customer,exact:true,match:cardHit && phoneHit ? cardLabel+' і телефон' : cardHit ? cardLabel : 'Телефон'})
    } else if (barcode.includes(card)) {
      other.push({customer,match:'Частина номера · '+cardLabel})
    } else if (phone && stored.includes(phone)) {
      other.push({customer,match:'Частина телефону'})
    } else if (customer.full_name?.toLocaleLowerCase('uk-UA').includes(q)
      || (customer.client_status==='sto' && ['сто','sto'].includes(q)) || amount===customer.debt_balance) {
      other.push({customer})
    }
  }
  return exact.length ? exact : other
}

export function debtorMatches(c: Debtor, input: string) {
  return findDebtors([c],input).length > 0
}
