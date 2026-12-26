import type { CopyOffer } from '../supplierCopy/priceCopySearch'

/**
 * Заводський штрихкод → товар Автотехнікса з назвою й ціною — для приходу (26.12.2026).
 *
 * Слово власника: «якщо ми приходимо товар і скануємо його, і в Autotechnics є штрих-код, то назву і ціну підтягує з
 * Autotechnics по API». Метод API шукає лише за номером, а не за штрихкодом. Тому штрихкод знаходимо в прайсі, який
 * головний ПК уже має (там він є), а ціну питаємо в Автотехнікса за номером цього товару. Не відповів чи немає
 * інтернету — ціна з останнього завантаженого прайса.
 *
 * Закупку віддаємо лише тим, кому власник дозволив «Бачить закупівельні ціни»: прихід проводять і касири.
 */
export const BARCODE_PRICE_SUPPLIER = 'Автотехнікс'
export const BARCODE_PRICE_LIVE_MS = 4_000

export interface BarcodeOfferRow { supplier: string; external_id: string; number: string; brand: string | null; name: string; purchase_price: number }
export interface BarcodePriceOffer extends Omit<BarcodeOfferRow, 'purchase_price'> {
  retail_price: number
  purchase_price?: number
  /** true — ціну щойно дав Автотехнікс; false — з останнього прайса на цьому ПК. */
  live: boolean
}

export interface BarcodePriceDeps {
  rows: (barcode: string) => BarcodeOfferRow[]
  /** Живий пошук за номером (із закупкою); null — не вийшло. */
  live: (number: string) => Promise<Pick<CopyOffer, 'external_id' | 'purchase_price'>[] | null>
  retail: (purchase: number) => number
}

/** null — такого штрихкоду в Автотехнікса немає. Кілька товарів з одним штрихкодом віддаємо всі: вибирає людина. */
export async function barcodePrice(barcode: string, withPurchase: boolean, deps: BarcodePriceDeps): Promise<{ barcode: string; offers: BarcodePriceOffer[] } | null> {
  const rows = [...new Map(deps.rows(barcode).filter(row => row.supplier === BARCODE_PRICE_SUPPLIER).map(row => [row.external_id, row])).values()]
  if (!rows.length) return null
  const fresh = rows.length === 1 ? await deps.live(rows[0].number).catch(() => null) : null
  return { barcode, offers: rows.map(row => {
    const price = fresh?.find(offer => offer.external_id === row.external_id)?.purchase_price
    const purchase = price && price > 0 ? price : row.purchase_price
    return { supplier: row.supplier, external_id: row.external_id, number: row.number, brand: row.brand, name: row.name,
      retail_price: deps.retail(purchase), ...(withPurchase ? { purchase_price: purchase } : {}), live: Boolean(price && price > 0) }
  }) }
}
