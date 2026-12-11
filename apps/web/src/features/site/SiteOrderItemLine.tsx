import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { ProductSupplyNote } from '@/features/orders/ProductSupplyNote'
import { useProductSupply, type ProductSupply } from '@/features/orders/useProductSupply'
import { useStaffRights } from '@/lib/staffRights'
import { isUuid, type SiteOrderItem } from './siteGateway'

/**
 * Позиція замовлення сайту (11.12.2026, слово власника: «якщо замовлення прийшло із сайту, я маю бачити, якого
 * постачальника це товар, картка товару має бути доступна»). Товар із каталогу програми: назва відкриває картку товару,
 * під нею — залишок, у кого купували й у кого товар є зараз. Товар не з програми (шини сайту) — як і раніше, текстом.
 */

/** Товари замовлення сайту, що є в каталозі програми, — для запиту «звідки товар». */
export function siteOrderSupplyItems(items: readonly SiteOrderItem[] | null | undefined): Array<{ product_id: string; name: string }> {
  return (items ?? []).filter(item => isUuid(item.program_product_id))
    .map(item => ({ product_id: String(item.program_product_id), name: String(item.title ?? '') }))
}

export function useSiteOrderSupply(items: readonly SiteOrderItem[] | null | undefined): Map<string, ProductSupply> {
  const wanted = useMemo(() => siteOrderSupplyItems(items), [items])
  // Артикула в замовленні сайту немає — читаємо картку: з неї артикул для постачальників і наш залишок.
  return useProductSupply(wanted, { withCard: true })
}

export function SiteOrderItemLine({ item, supply }: { item: SiteOrderItem; supply: ReadonlyMap<string, ProductSupply> }) {
  const showPurchase = useStaffRights().purchase_prices
  if (!isUuid(item.program_product_id)) {
    return <span className="min-w-0 break-words">{item.title}<span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">не з програми</span></span>
  }
  const known = supply.get(item.program_product_id)
  const sku = known?.card?.sku
  return (
    <span className="min-w-0 flex-1 break-words" data-site-order-item={item.program_product_id}>
      <Link to={`/products/${item.program_product_id}`} className="font-medium text-gray-900 underline decoration-gray-300 underline-offset-2 hover:decoration-gray-700"
        title="Відкрити картку товару" data-site-order-product-link>{item.title}</Link>
      {sku && <span className="ml-2 rounded border border-gray-100 bg-white px-1.5 py-0.5 font-mono text-xs text-gray-500">{sku}</span>}
      <ProductSupplyNote supply={known} showPurchase={showPurchase} className="mt-0.5" />
    </span>
  )
}
