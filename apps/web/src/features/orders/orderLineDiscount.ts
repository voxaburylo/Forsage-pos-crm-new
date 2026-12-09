import { posLineAmounts } from '../pos/posMoney'
import { orderNumber } from './orderUx'
import type { OrderLine } from './OrderLineRow'

/** New quotes use the cashier's pricing rules per unit. Saved prices are already net. */
export function discountableLine(row: OrderLine, cardPct?: number) {
  return cardPct !== undefined && !row.id && row.item_type !== 'service' &&
    !['canceled', 'returned', 'handed'].includes(row.item_status ?? '')
}

export function validDiscount(value?: string) {
  return !value?.trim() || (/^\d{1,3}([.,]\d{1,2})?$/.test(value.trim()) && orderNumber(value) <= 100)
}

export function orderLinePrice(row: OrderLine, cardPct?: number): OrderLine {
  if (!discountableLine(row, cardPct) || !validDiscount(row.discount_input)) return row
  const pct = row.discount_input?.trim() ? orderNumber(row.discount_input) : cardPct
  const unitPrice = Math.round(orderNumber(row.sell_price) * 100)
  if (!pct || !(unitPrice > 0)) return row
  const { total } = posLineAmounts({
    unitPrice, qty: 1, discount: 0, discountPct: pct,
    purchasePrice: Math.round(orderNumber(row.buy_price ?? '0') * 100),
  })
  return total === unitPrice ? row : { ...row, sell_price: String(total / 100) }
}
