import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import type { InvoiceFundSource, SupplierPaymentFundSource } from './invoiceFormModel'

type Part = { amount: number; fund_source: SupplierPaymentFundSource; note: string }
type Plan = { error: string; paid: number; owner: number; parts: Part[] }
function invalid(error: string): Plan { return { error, paid: 0, owner: 0, parts: [] } }

export function invoicePaymentPlan(total: number, full: boolean, amount: string, source: InvoiceFundSource, cash: string): Plan {
  const paid = full ? total : amount.trim() ? parseMoneyInput(amount) : 0
  if (!Number.isSafeInteger(total) || total < 0 || paid === null) return invalid(moneyFormatHint)
  if (paid > total) return invalid('Оплата перевищує суму накладної. Перевірте суму перед проведенням.')
  if (source === 'split_cashbox_owner') {
    const cashbox = cash.trim() ? parseMoneyInput(cash) : 0
    if (cashbox === null) return invalid('З каси. ' + moneyFormatHint)
    if (cashbox > paid) return invalid('Сума з каси перевищує загальну оплату.')
    const owner = paid - cashbox
    const parts: Part[] = []
    if (cashbox) parts.push({ amount: cashbox, fund_source: 'cashbox', note: 'Оплата накладної з каси' })
    if (owner) parts.push({ amount: owner, fund_source: 'owner_funds', note: 'Оплата накладної власними коштами' })
    return { error: '', paid, owner, parts }
  }
  return { error: '', paid, owner: 0, parts: paid ? [{ amount: paid, fund_source: source, note: 'Оплата під час створення накладної' }] : [] }
}

export function invalidInvoicePrice(raw?: string) {
  return raw !== undefined && raw.trim() !== '' && parseMoneyInput(raw) === null
}
