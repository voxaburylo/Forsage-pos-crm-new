import type { EnrichedCustomerOrder as Order, EnrichedOrderItem as Item } from './pickingApi'
import { PICKING_STATUSES } from './pickingApi'
import { isPickLine } from './pickLine'
import { findPickLine, type PickScan } from './pickingCount'

export function pickingOpen(order: Order) {
  return PICKING_STATUSES.includes(order.status) && !order.sale_id && !order.lan_sync && Boolean(order.updated_at)
    && !order.items.some(item => item.is_draft_note || item.item_status === 'handed' || item.item_status === 'returned')
}

export function activePickItem(item: Item) {
  return !['canceled', 'returned', 'handed'].includes(item.item_status)
}

/** Готовність до фізичної збірки відрізняється від доступності зарезервованого товару для видачі. */
export function pickingSummary(order: Order) {
  const goods = order.items.filter(item => activePickItem(item) && item.item_type !== 'service')
  const picked = goods.filter(item => item.item_status === 'arrived' && item.product_id).length
  return {
    picked, total: goods.length,
    canStore: pickingOpen(order) && (picked > 0 || goods.some(item => (item.partial_received_qty ?? 0) > 0)),
    ready: pickingOpen(order) && goods.length > 0 && picked === goods.length,
    hasStock: goods.some(item => isPickLine(item) && item.product_id),
  }
}

export function samePickItem(first: Item, second: Item) {
  return first.id === second.id && first.product_id === second.product_id && first.sku === second.sku &&
    first.qty === second.qty && first.item_status === second.item_status && first.source_type === second.source_type &&
    first.item_type === second.item_type && first.can_undo_arrival === second.can_undo_arrival &&
    first.partial_received_qty === second.partial_received_qty
}

/** Штрихкод іншої картки не можна трактувати як артикул позиції замовлення. Однакові деталі
 * у двох рядках збираємо послідовно, різні деталі з однаковим кодом не вгадуємо. */
export function inlineScan(items: Item[], scanned: string, productIds: string[], articles: string[] = []): PickScan | { kind: 'ambiguous' } {
  const ids = new Set(productIds)
  if (ids.size > 1) return { kind: 'ambiguous' }
  const rows = items.filter(item => isPickLine(item) && item.product_id &&
    ['pending', 'arrived', 'handed'].includes(item.item_status) && (!ids.size || ids.has(item.product_id)))
  const hits = rows.filter(item => findPickLine([item], scanned, productIds, articles).kind !== 'unknown')
  if (new Set(hits.map(item => item.product_id)).size > 1) return { kind: 'ambiguous' }
  return findPickLine(hits, scanned, productIds, articles)
}
