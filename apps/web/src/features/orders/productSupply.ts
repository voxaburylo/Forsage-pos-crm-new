import { formatDate, formatMoney } from '@/lib/utils'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { lineSourceOptions, type LineSourceOption } from './orderLineSources'
import { codeKey } from './orderAvailabilityModel'
import { isInternalSku } from './orderSearchRows'
import { quoteStamp } from './supplierOfferSearch'

/**
 * Звідки товар (11.12.2026, слово власника: «якщо замовлення прийшло із сайту, я маю бачити, якого постачальника це
 * товар, картка товару має бути доступна»). Два джерела, обидва лише читання:
 *  - «Купували» — остання проведена накладна кожного постачальника (база каси);
 *  - «Зараз є» — у кого з постачальників товар із цим номером є зараз (ті самі правила, що «Де взяти» в бланку).
 * Правила — тут, без екрана, щоб їх перевіряли тести.
 */
export interface BoughtRow { product_id: string; supplier_id: string; supplier_name: string; purchase_price: number; received_at: string }

export interface SupplyItem { product_id: string; name: string; sku?: string | null }

/** Скільки товарів одного замовлення питаємо в постачальників за раз (живий пошук має свої межі запитів). */
export const SUPPLY_MAX_PRODUCTS = 10
/** Стільки товарів за раз читає база каси («купували») — як і сама каса. */
export const BOUGHT_MAX_PRODUCTS = 60

/** Товари замовлення без повторів і без позицій поза каталогом; не більше дозволеного. */
export function supplyItems(items: ReadonlyArray<{ product_id?: string | null; name?: string | null; sku?: string | null }>, max = SUPPLY_MAX_PRODUCTS): SupplyItem[] {
  const seen = new Map<string, SupplyItem>()
  for (const item of items) {
    const id = String(item.product_id ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.set(id, { product_id: id, name: String(item.name ?? ''), sku: item.sku ?? null })
    if (seen.size >= max) break
  }
  return [...seen.values()]
}

/** Номер, за яким питаємо постачальників: внутрішній код з етикетки для них означає інший товар — не питаємо. */
export function supplyNumber(sku: string | null | undefined): string {
  const text = String(sku ?? '').trim()
  return !text || isInternalSku(text) || codeKey(text).length < 3 ? '' : text
}

export function boughtByProduct(rows: readonly BoughtRow[]): Map<string, BoughtRow[]> {
  const map = new Map<string, BoughtRow[]>()
  for (const row of rows) map.set(row.product_id, [...(map.get(row.product_id) ?? []), row])
  return map
}

/** «Омега 01.12.2026 · закупка 25,50 грн; GPL 01.11.2026». Закупку бачить лише той, кому дозволено. */
export function boughtText(rows: readonly BoughtRow[], showPurchase: boolean): string {
  return rows.map(row => [
    row.supplier_name + (row.received_at ? ' ' + formatDate(row.received_at) : ''),
    showPurchase && row.purchase_price > 0 ? 'закупка ' + formatMoney(row.purchase_price) : '',
  ].filter(Boolean).join(' · ')).join('; ')
}

const qtyText = (qty: number) => Number.isInteger(qty) ? String(qty) : qty.toFixed(2)

/** У кого товар є зараз: один пункт на постачальника (його найдешевший склад) — як «Де взяти» в бланку. */
export function availableNow(item: Pick<SupplyItem, 'name' | 'sku'>, offers: readonly SupplierOffer[]): LineSourceOption[] {
  const number = supplyNumber(item.sku)
  return number ? lineSourceOptions({ name: item.name, sku: number }, offers) : []
}

/** «Омега 5 шт · закупка 24 грн; GPL 2 шт». */
export function availableText(options: readonly LineSourceOption[], showPurchase: boolean): string {
  return options.map(option => [
    option.supplier + ' ' + qtyText(option.qty) + ' шт',
    showPurchase && option.buy ? 'закупка ' + formatMoney(option.buy) : '',
    quoteStamp(option.copy_at),
  ].filter(Boolean).join(' · ')).join('; ')
}
