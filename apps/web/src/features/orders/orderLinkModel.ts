import { availableStock, type Product } from '@/types/product'
import type { CustomerOrder } from './orderApi'
import type { EnrichedOrderItem } from '@/features/inventory/pickingApi'
import { ACTIVE_ORDER_STATUSES } from './orderStatus'

export type LinkOrder = Pick<CustomerOrder,'id'|'order_number'|'kp_number'|'updated_at'|'status'|'sale_id'|'lan_sync'>
export type LinkItem = Omit<EnrichedOrderItem,'storage_bin'>
export type OrderLinkProps = {
  order: LinkOrder
  item: LinkItem
  disabled: boolean
  onRefresh: () => Promise<void>
  onBusy?: (value:boolean) => void
}
export function canLinkItem(order: LinkOrder, item: LinkItem) {
  return !order.sale_id && !order.lan_sync && ACTIVE_ORDER_STATUSES.split(',').includes(order.status) &&
    !item.product_id && item.source_type==='supplier' && !item.is_draft_note && item.item_type!=='service' &&
    ['pending','ordered','arrived'].includes(item.item_status) && (!item.order_id || item.order_id===order.id)
}

export function packageLines(order: LinkOrder & {items:LinkItem[]}) {
  if (!order.updated_at || order.items.some(i=>i.item_status==='handed' || i.item_status==='returned' || i.is_draft_note)) return []
  return order.items.filter(item=>item.item_status==='arrived' && canLinkItem(order,item))
}

function code(value?: string|null) {
  return (value ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'')
}
export function sameSku(left?:string|null,right?:string|null) {
  return !!code(left) && code(left)===code(right)
}

export function exactCard(product: Product, query: string) {
  if (sameSku(product.sku,query)) return 'Точний артикул'
  if ([product.barcode,...(product.additional_barcodes ?? [])].some(v=>sameSku(v,query))) return 'Штрихкод'
  return ''
}

export function linkCandidates(products: Product[], query: string) {
  return products.filter(p=>p.id && p.is_active && !p.is_service)
    .sort((a,b)=>Number(!!exactCard(b,query))-Number(!!exactCard(a,query)))
}

export function waitingRequired(item: LinkItem, product: Product|null) {
  return item.item_status==='arrived' && (!product || availableStock(product)<item.qty)
}

export function linkInput(order: LinkOrder, item: LinkItem, product: Product|null, sku: string, confirmed: boolean) {
  if (!canLinkItem(order,item) || !order.updated_at) throw Error('Оновіть замовлення та звірте позицію.')
  if (product && (!product.id || !product.is_active || product.is_service || !product.updated_at ||
      !Number.isFinite(availableStock(product)))) throw Error('Оновіть картку товару та повторіть вибір.')
  const waiting=waitingRequired(item,product)
  if (waiting && !confirmed) throw Error('Підтвердьте очікування накладної.')
  const version={expected_updated_at:order.updated_at,...(waiting?{allow_waiting:true}:{})}
  return product ? {...version,product_id:product.id,expected_product_updated_at:product.updated_at}
    : {...version,create:true as const,...(sku.trim()?{sku:sku.trim()}:{})}
}
