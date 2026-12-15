import type { CustomerOrderStatus, ItemStatus } from './orderApi'
import { itemReadyToHandOver } from './orderReadiness'

/** No agreed price yet; a paid/discounted priced order is not an open deposit. */
export function isUnpricedOrder(order: { status: string; total_amount: number; items: Array<{ item_status: string; sell_price: number; core_deposit_amount?: number }> }): boolean {
  if (!['lead', 'quoted', 'new'].includes(order.status) || Number(order.total_amount) !== 0) return false
  const active = order.items.filter((item) => !['canceled', 'returned'].includes(item.item_status))
  return (order.items.length === 0 || active.length > 0)
    && active.every((item) => Number(item.sell_price) === 0 && Number(item.core_deposit_amount ?? 0) === 0)
}

const TRANSITIONS: Partial<Record<CustomerOrderStatus, CustomerOrderStatus[]>> = {
  lead: ['new', 'in_progress', 'ordered'],
  quoted: ['new', 'in_progress', 'ordered'],
  new: ['in_progress', 'ordered'],
  in_progress: ['new', 'ordered'],
  ordered: ['new'],
  arrived: ['called', 'no_answer'],
  ready: ['called', 'no_answer'],
  called: ['no_answer', 'ready'],
  no_answer: ['called', 'ready'],
}

export function allowedOrderStatusTransitions(status: CustomerOrderStatus): CustomerOrderStatus[] {
  return TRANSITIONS[status] ?? []
}

export function canManuallyChangeOrderStatus(from: CustomerOrderStatus, to: CustomerOrderStatus): boolean {
  return from === to || allowedOrderStatusTransitions(from).includes(to)
}

type IssueItem = { item_status: ItemStatus | string; source_type?: string | null; product_id?: string | null }

/** «Приїхало» підтверджує доставку, але саме по собі не визначає складську картку. */
export function hasIssueProduct(item: IssueItem): boolean {
  return typeof item.product_id === 'string' && item.product_id.trim().length > 0
}

export function missingIssueProducts(order: { status: string; items?: IssueItem[] }): number {
  return (order.items ?? []).filter(i => itemReadyToHandOver(i, order.status) && !hasIssueProduct(i)).length
}

/**
 * 30.11.2026 (план замовлень, пакет А): усі активні позиції готові до видачі — прибули або лежать на складі під бронню.
 * Одне правило з касою (orderReadiness.ts); раніше складський товар із бронню готовим не вважався.
 */
export function allItemsReadyToIssue(order: { status: string; items?: IssueItem[] }): boolean {
  const active = (order.items ?? []).filter((item) => !['canceled', 'returned'].includes(item.item_status))
  return active.length > 0 && active.every((item) => item.item_status === 'handed' ||
    (hasIssueProduct(item) && itemReadyToHandOver(item, order.status)))
}

export function canIssueOrderFromPos(order: { status: string; items?: IssueItem[] }): boolean {
  if (!['arrived', 'ready', 'called', 'no_answer'].includes(order.status)) return false
  return allItemsReadyToIssue(order)
}
