import { formatMoney } from '@/lib/utils'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import type { OrderSearchRow } from './orderSearchRows'

/**
 * Закупка поруч із ціною продажу в замовленнях (05.12.2026, пакет 169, слово власника: «по замовленнях менеджер має
 * бачити ціну закупки й ціну продажу»).
 *
 * Було: у пошуку бланка закупку видно лише у спливній підказці плашки постачальника, у картці збереженого замовлення —
 * ніде. Тепер вона стоїть другим рядком під ціною продажу — тим, кому власник дозволив («Бачить закупівельні ціни»;
 * менеджеру й касиру ввімкнено, доки власник не вимкне). Правила — тут, без екрана, щоб їх перевіряли тести.
 */

const positive = (value: unknown): number | null => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.round(number) : null
}

/** Найдешевший товар постачальника, який є в наявності (той, чию ціну показує рядок «від …»). */
export function cheapestOffer(offers: readonly SupplierOffer[]): SupplierOffer | null {
  return [...offers].filter(offer => offer.total_qty > 0 && offer.retail_price > 0).sort((a, b) => a.retail_price - b.retail_price)[0] ?? null
}

/**
 * Закупка до ціни, яку показує рядок пошуку: у нашої картки — закупка картки, у товару постачальника — закупка
 * найдешевшого з тих, що є. Невідома — null (тоді нічого не пишемо).
 */
export function rowPurchase(row: Pick<OrderSearchRow, 'kind' | 'ours' | 'offers'>): number | null {
  if (row.kind === 'ours' && row.ours) return positive(row.ours.product?.purchase_price)
  return positive(cheapestOffer(row.offers)?.purchase_price)
}

/** Закупка найдешевшого постачальника — до підпису «у постач. від …» у рядку нашої картки. */
export function supplierFromPurchase(row: Pick<OrderSearchRow, 'offers'>): number | null {
  return positive(cheapestOffer(row.offers)?.purchase_price)
}

/**
 * Підпис закупки позиції збереженого замовлення. Закупку не внесли — так і пишемо («закупка не вказана»), щоб менеджер
 * бачив, що її треба вписати (у замовленнях до 05.12.2026 її часто не вносили). У послуги закупки немає — нічого.
 */
export function itemPurchaseText(item: { buy_price?: number | null; item_type?: string }, show: boolean): string {
  if (!show || item.item_type === 'service') return ''
  return purchaseText(item.buy_price, true) || 'закупка не вказана'
}

/**
 * 05.12.2026 (пакет 170, рекомендація 6): «Оформити замовлення» не проходить, поки в позиції «під замовлення» немає
 * закупки — інакше в картці потім «закупка не вказана» і не видно, чи заробили. Чернетку зберегти можна; послуги,
 * складські позиції й скасовані не перевіряємо; хто закупку не бачить — того не зупиняємо (вписати її він не може).
 */
type PriceLine = { name: string; buy_price?: string; source_type?: string; item_type?: string; item_status?: string }

export function missingPurchase(row:PriceLine):boolean {
  if (!row.name.trim() || row.source_type!=='supplier' || row.item_type==='service' ||
      ['canceled','returned','handed'].includes(row.item_status ?? '')) return false
  const buy=Number(String(row.buy_price ?? '0').replace(/\s/g,'').replace(',','.'))
  return !Number.isFinite(buy) || buy<=0
}

export function missingPurchaseError(rows: ReadonlyArray<PriceLine>, canSeePurchase: boolean): string | null {
  if (!canSeePurchase) return null
  for (const [index, row] of rows.entries()) {
    if (missingPurchase(row)) return `Рядок ${index + 1} «${row.name.trim()}»: вкажіть закупку або виберіть постачальника. Чернетку можна зберегти й без неї.`
  }
  return null
}

/** «закупка 380,00 ₴» — або порожньо, коли закупку не показуємо чи вона невідома. */
export function purchaseText(kopecks: number | null | undefined, show: boolean): string {
  const value = positive(kopecks)
  return show && value ? 'закупка ' + formatMoney(value) : ''
}
