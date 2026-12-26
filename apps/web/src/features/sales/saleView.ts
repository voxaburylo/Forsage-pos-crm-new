import type { Sale, SaleItem } from '@/types/sale'
import { formatMoney } from '@/lib/utils'
import { PAY_LABEL } from '@/features/pos/paymentNames'
import { catalogLanguageTokenGroups, normalizeCatalogLanguage } from '../../../../desktop/src/lib/catalogLanguageSearch'
import { saleLineLabel } from './saleLineLabel'

/** Стан чека словами; частково повернений чек раніше лишався «Виконано» (26.12.2026, п. 8). */
export function saleStatus(sale: Pick<Sale, 'status' | 'returned_total' | 'returns'>): { label: string; color: 'green' | 'red' | 'orange' | 'gray' } {
  if (sale.status === 'returned') return { label: 'Повернено', color: 'red' }
  if (sale.status === 'completed') {
    return (sale.returned_total ?? 0) > 0 || sale.returns?.length ? { label: 'Повернено частково', color: 'orange' } : { label: 'Виконано', color: 'green' }
  }
  return { label: sale.status === 'suspended' ? 'Відкладено' : sale.status === 'cancelled' || sale.status === 'voided' ? 'Скасовано' : 'Не завершено', color: 'gray' }
}

/** Друкувати копію можна лише справжнього продажу: чек, який відкладали, покупкою не був (п. 5). */
export const isRealSale = (sale: Pick<Sale, 'status'>) => sale.status === 'completed' || sale.status === 'returned'

/** Суми змішаної оплати: «Готівка 600,00 ₴», «Переказ 400,00 ₴» (п. 7). Для одного способу — порожньо. */
export function salePaymentParts(sale: Pick<Sale, 'cash_amount' | 'card_amount' | 'transfer_amount' | 'debt_amount'>): Array<{ label: string; amount: number }> {
  const parts = ([['cash', sale.cash_amount], ['card', sale.card_amount], ['transfer', sale.transfer_amount], ['debt', sale.debt_amount]] as const)
    .filter(([, amount]) => Number(amount) > 0).map(([method, amount]) => ({ label: PAY_LABEL[method], amount: Number(amount) }))
  return parts.length > 1 ? parts : []
}

export const paymentPartsText = (sale: Parameters<typeof salePaymentParts>[0]) =>
  salePaymentParts(sale).map(part => `${part.label} ${formatMoney(part.amount)}`).join(' + ')

/** Скільки слів запиту є в позиції — українською й російською однаково, як у самому пошуку. */
function matches(item: SaleItem, groups: string[][]): number {
  const text = normalizeCatalogLanguage([item.product?.name, item.description, item.product?.sku, item.sku].filter(Boolean).join(' '))
  return groups.filter(group => group.some(word => text.includes(word))).length
}

/** Товари чека для списку: спершу той, за яким шукали; решта — кількістю (п. 15). */
export function saleGoods(items: SaleItem[] | undefined, query = ''): { first: string; more: number } | null {
  if (!items?.length) return null
  const groups = catalogLanguageTokenGroups(query)
  const best = groups.length ? items.reduce((top, item) => matches(item, groups) > matches(top, groups) ? item : top, items[0]) : items[0]
  return { first: saleLineLabel(best) + (best.qty !== 1 ? ` × ${best.qty}` : ''), more: items.length - 1 }
}
