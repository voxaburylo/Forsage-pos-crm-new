import { isQuickDraft, type DraftCandidate } from './draftAge'
import type { Product } from '@/types/product'
import { kopecksToHryvnia } from '@/types/product'

// Contact outcomes do not move a ready order back to the supply queue.
export const READY_ORDER_STATUSES = ['ready', 'arrived', 'called', 'no_answer']
export const WORK_ORDER_STATUSES = ['new', 'in_progress', 'ordered']
export const isReadyOrderStatus = (status: string) => READY_ORDER_STATUSES.includes(status)
export const isWorkOrderStatus = (status: string) => WORK_ORDER_STATUSES.includes(status)
/** «До видачі»: усе готове або частина вже приїхала і лежить (23.12.2026 — раніше такі були лише в «В роботі»). */
export const inReadyList = (order: { status: string; items?: ReadonlyArray<{ item_status?: string | null }> }) => isReadyOrderStatus(order.status)
  || (isWorkOrderStatus(order.status) && Boolean(order.items?.some(item => item.item_status === 'arrived')))
export const canUseOrderCash = (role: string | undefined) => ['owner', 'admin', 'cashier'].includes(role ?? '')

export function orderEditPath(order: DraftCandidate & { id: string }): string {
  return isQuickDraft(order) ? `/quotes/${order.id}` : `/orders/${order.id}/edit`
}

export function availableStock(product: Pick<Product, 'qty_available' | 'qty_on_hand'>): number {
  return Math.max(0, Number(product.qty_available ?? product.qty_on_hand) || 0)
}

export function stockFirst<T extends Pick<Product, 'qty_available' | 'qty_on_hand'>>(products: T[]): T[] {
  // Preserve the catalogue's relevance order within each availability group.
  return [...products].sort((a, b) => Number(availableStock(b) > 0) - Number(availableStock(a) > 0))
}

export function replaceOrderProduct<T extends { qty: string; sell_price: string; product_id?: string | null }>(row: T, product: Product) {
  // Searching the same reserved product may report zero available stock: it is
  // already reserved by this order. Reselecting it must not turn it into a backorder.
  if (row.product_id === product.id) return row
  const stock = availableStock(product)
  return {
    ...row, source_manual: false, article_warning: '', photo_data_url: '', supplier_hint: '', name_manual: false, sell_auto: false, sell_manual: true,
    product_id: product.id, core_deposit_amount: product.requires_core_return ? product.core_deposit_amount : undefined, name: product.name, sku: product.sku ?? '', stock,
    buy_price: kopecksToHryvnia(product.purchase_price ?? 0), supplier_id: '', expected_date: '',
    item_status: 'pending' as const,
    source_type: stock >= orderNumber(row.qty) || product.is_service ? 'warehouse' as const : 'supplier' as const,
    item_type: product.is_service ? 'service' as const : 'product' as const,
  }
}

export function orderNumber(value: string): number {
  return Number(value.trim().replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'))
}

type MergeLine = {
  qty: string; product_id?: string | null; car_key?: string; item_status?: string; id?: string
  sell_price?: string; discount_input?: string; supplier_id?: string; source_type?: string
}

export function sameOrderTerms(a: MergeLine, b: MergeLine): boolean {
  return (a.car_key ?? null) === (b.car_key ?? null)
    && (!a.item_status || a.item_status === 'pending') && (!b.item_status || b.item_status === 'pending')
    && (a.discount_input?.trim() ?? '') === (b.discount_input?.trim() ?? '')
    && (a.sell_price == null || b.sell_price == null || orderNumber(a.sell_price) === orderNumber(b.sell_price))
    && (a.supplier_id || '') === (b.supplier_id || '')
    && (!a.source_type || !b.source_type || a.source_type === b.source_type)
}

// Replace only this row. A persisted line must keep its identity and reservation.
export function applyCardToLine<T extends MergeLine>(rows: readonly T[], index: number, next: T): T[] {
  const previous = rows[index]
  if (!previous || (previous.item_status && previous.item_status !== 'pending')) return [...rows]
  const twin = previous.id || !next.product_id ? -1 : rows.findIndex((item, at) =>
    at !== index && item.product_id === next.product_id && sameOrderTerms(item, next))
  if (twin < 0) return rows.map((item, at) => at === index ? next : item)
  return rows.map((item, at) => at === twin ? { ...item, qty: combinedOrderQty(item.qty, previous.qty) } : item)
    .filter((_, at) => at !== index)
}

export function combinedOrderQty(left: string, right: string): string {
  const qty = (orderNumber(left) || 0) + (orderNumber(right) || 0)
  const milli = Math.round(qty * 1000)
  return String(Math.abs(qty * 1000 - milli) < 0.000001 ? milli / 1000 : qty)
}

export function validateOrderRows(rows: Array<{ name: string; qty: string; sell_price: string; buy_price?: string; stock?: number; source_type?: string; item_type?: string; item_status?: string }>): string | null {
  for (const [index, row] of rows.entries()) {
    const prefix = `Рядок ${index + 1} «${row.name.trim()}»:`
    const qty = orderNumber(row.qty)
    if (!/^(?:\d+|\d{1,3}(?:[\s\u00a0\u202f]\d{3})+)(?:[.,]\d{1,3})?$/.test(row.qty.trim()) || !Number.isFinite(qty) || qty <= 0) return `${prefix} вкажіть кількість більше нуля, до трьох знаків після коми`
    for (const [label, value] of [['продажу', row.sell_price], ['закупки', row.buy_price ?? '0']]) {
      if (!/^(?:\d+|\d{1,3}(?:[\s\u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(value.trim()) || !Number.isFinite(orderNumber(value))) {
        return `${prefix} перевірте ціну ${label}, до двох знаків після коми`
      }
    }
    if (row.item_type !== 'service' && !['canceled', 'returned', 'handed'].includes(row.item_status ?? '')
      && Math.round(orderNumber(row.sell_price) * 100) < Math.round(orderNumber(row.buy_price ?? '0') * 100)) {
      return `${prefix} ціна продажу зі знижкою нижча за закупку. Змініть ціну або знижку.`
    }
    if (row.source_type === 'warehouse' && row.item_type !== 'service' && row.stock !== undefined && qty > row.stock) {
      return `${prefix} доступно ${row.stock}, потрібно ${qty}. Зменшіть кількість або виберіть «Під замовлення».`
    }
  }
  return null
}
