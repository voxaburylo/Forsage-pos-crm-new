import { articleQuery, brandMatches } from './articleQuery'
import { explicitMaker } from './orderMakerHint'
import { codeKey } from './orderAvailabilityModel'
import type { SupplierOffer, SupplierOfferPick } from './SupplierOfferSuggestions'

/**
 * Який постачальник іде першим у бланку замовлення (05.12.2026, пакет 167; скарга власника: «підтягує все з
 * Автотехнікса, Омегу не дає»).
 *
 * Було: за однакової ціни вирішував строк доставки. Строк стоїть на всіх складах Автотехнікса й лише на одному складі
 * Омеги, тож після сітки націнок (ціни часто збігаються до гривні) першим завжди ставав Автотехнікс. Власник: строки
 * не потрібні («ми їх і так знаємо»). Тепер: найменша ціна, за однакової — Омега, далі — де більше товару.
 */
const PREFERRED = ['омега']

const plain = (value: string | null | undefined) => String(value ?? '').toLocaleLowerCase('uk-UA').replace(/[^\p{L}\p{N}]/gu, '')

export function supplierRank(name: string): number {
  const at = PREFERRED.indexOf(plain(name))
  return at >= 0 ? at : PREFERRED.length
}

const priceOrder = (price: number) => price > 0 ? price : Number.MAX_SAFE_INTEGER

/** Порядок товарів постачальників: ціна → Омега → більший залишок → назва постачальника. */
export function compareOffers(a: SupplierOffer, b: SupplierOffer): number {
  return priceOrder(a.retail_price) - priceOrder(b.retail_price) || supplierRank(a.supplier) - supplierRank(b.supplier)
    || b.total_qty - a.total_qty || a.supplier.localeCompare(b.supplier, 'uk') || a.external_id.localeCompare(b.external_id)
}

/** Склад для рядка: де товару найбільше (строк не вирішує). */
export function bestWarehouse(offer: SupplierOffer): SupplierOffer['stock'][number] | null {
  return [...offer.stock].filter(line => line.qty > 0).sort((a, b) => b.qty - a.qty)[0] ?? null
}

/**
 * Товар постачальника для рядка за номером. Лише товар саме з цим номером: раніше брався перший із залишком, і за
 * номером авто (OE) у рядок ставав чужий аналог. Спершу ті, що є в наявності, серед них — найдешевший.
 */
export function bestOfferPick(query: string, offers: readonly SupplierOffer[], requested = 1): SupplierOfferPick | null {
  const { needles, brands } = articleQuery(query)
  const requestedMaker = explicitMaker(query)
  for (const needle of needles) {
    const exact = offers.filter(offer => codeKey(offer.number) === needle)
    if (!exact.length) continue
    const named = brands.length ? exact.filter(row => brandMatches(row.brand, requestedMaker ? [requestedMaker] : brands)) : []
    if (brands.length && needle !== codeKey(query) && !named.length) continue
    const enough = (row: SupplierOffer) => (bestWarehouse(row)?.qty ?? 0) >= requested
    const offer = (named.length ? named : exact)
      .sort((a, b) => Number(enough(b)) - Number(enough(a)) || Number(b.total_qty > 0) - Number(a.total_qty > 0) || compareOffers(a, b))[0]
    return { offer, warehouse: bestWarehouse(offer) }
  }
  return null
}

/* ── Постачальник підключення й картка постачальника в програмі ───────────────────────────────────────────── */

const ALIASES = [['omega', 'омега'], ['gpl', 'гпл'], ['автотехнікс', 'автотехникс', 'autotechnics', 'autotechnix', 'технікс', 'техникс', 'adua', 'ad'], ['еліт', 'елит', 'elit']]

/** «GPL» у підключенні й «Гпл» у картці — той самий постачальник. */
export function sameSupplierName(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = plain(a), right = plain(b)
  if (!left || !right) return false
  return left === right || ALIASES.some(group => group.includes(left) && group.includes(right))
}
