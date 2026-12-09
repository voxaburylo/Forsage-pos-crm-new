import { articleQuery, brandMatches } from './articleQuery'
import type { PriceCopyStore, StoredOffer } from './priceCopyStore'
import { namedStock } from './stockNames'

/**
 * Пошук товару постачальника за артикулом у копії прайсів на головному ПК — коли сервер недоступний (04.12.2026).
 * Ті самі правила й той самий вигляд відповіді, що в сервера (supplierApiService.searchOffers): точний номер, далі ті,
 * що з нього починаються; названий виробник — першим; склади — від найшвидшого. Закупку — лише тим, кому її показує сервер.
 *
 * Чого тут немає (потрібен інтернет): живий пошук Автотехнікса, аналоги за кросами, опис товару.
 */
export const COPY_OFFER_LIMIT = 30
export const PURCHASE_ROLES: readonly string[] = ['owner', 'admin', 'manager']

export interface CopyOffer {
  supplier: string; supplier_id: string | null; external_id: string; number: string; brand: string | null; name: string; image_url: string | null
  retail_price: number; purchase_price?: number; total_qty: number; product_id: string | null
  stock: Array<{ warehouse: string; city: string | null; qty: number; days_to_ship: number | null; active: boolean }>
  updated_at: string; description: null; category_name: null
  /** 07.12.2026 (пакет 181): рядок щойно отримано від постачальника головним ПК (supplierDirect/liveSearch.ts), а не з копії. */
  live?: true
}

export function searchCopy(store: Pick<PriceCopyStore, 'byNumber' | 'warehouses'>, query: string, withPurchase: boolean, copiedAt: string): CopyOffer[] {
  const { needles, brands } = articleQuery(query)
  if (!needles.length) return []
  let rows: StoredOffer[] = []
  for (const needle of needles) {
    rows = store.byNumber(needle, COPY_OFFER_LIMIT)
    if (rows.length) break
  }
  if (!rows.length) return []
  if (brands.length) rows = [...rows.filter(row => brandMatches(row.brand, brands)), ...rows.filter(row => !brandMatches(row.brand, brands))]
  return formatCopyRows(store, rows, withPurchase, copiedAt)
}

export function formatCopyRows(store: Pick<PriceCopyStore, 'warehouses'>, rows: StoredOffer[], withPurchase: boolean, copiedAt: string): CopyOffer[] {
  if (!rows.length) return []
  const byKey = new Map(store.warehouses().map(warehouse => [warehouse.connection_id + '|' + warehouse.code, warehouse]))
  return rows.map(row => {
    // 05.12.2026: склад — назвою, однакові назви — одним рядком (stockNames.ts).
    const stock = namedStock(row.stock, code => byKey.get(row.connection_id + '|' + code))
    return { supplier: row.supplier, supplier_id: row.supplier_id, external_id: row.external_id, number: row.number, brand: row.brand, name: row.name, image_url: row.image_url,
      retail_price: row.retail_price, ...(withPurchase ? { purchase_price: row.purchase_price } : {}),
      total_qty: row.total_qty, product_id: row.product_id, stock, updated_at: row.recorded_at ?? copiedAt, description: null, category_name: null }
  })
}
