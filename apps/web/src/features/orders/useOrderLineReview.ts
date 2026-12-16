import { useCallback, useMemo, type Dispatch, type SetStateAction } from 'react'
import type { OrderLine } from './OrderLineRow'
import { codeKey } from './orderAvailabilityModel'
import { orderLinePrice } from './orderLineDiscount'
import { orderLineAmounts } from './orderMoney'
import { orderNumber } from './orderUx'

export interface LineBeforeChange {
  sku: string
  name: string
  product?: string | null
  purchase: number
  total: number
}

function lineTotal(priced: OrderLine) {
  const unit = Math.round((orderNumber(priced.sell_price) || 0) * 100)
  return orderLineAmounts(unit, orderNumber(priced.qty) || 0, priced.core_deposit_amount).total
}

const purchase = (row: OrderLine) => Math.round(orderNumber(row.buy_price ?? '0') * 100)
const editable = (row: OrderLine) => row.item_type !== 'service' && (!row.item_status || row.item_status === 'pending')

// Стара ціна для порівняння зберігається тільки в бланку. При редагуванні
// по одній цифрі, очищенні поля і відповіді пошуку вона має бути тією самою.
export function retainLinePrices(previous: OrderLine[], next: OrderLine[], cardPct?: number) {
  if (previous === next || !previous.length) return next
  const byKey = new Map(previous.map(row => [row.id ?? row.local_key, row]))
  return next.map(row => {
    const key = row.id ?? row.local_key
    const before = key && byKey.get(key)
    if (!before || before === row || row.before_change || !editable(before)) return row
    if (before.before_change) return { ...row, before_change: before.before_change }
    if (!before.name.trim() || !(orderNumber(before.sell_price) > 0)) return row
    if (!before.id && before.sku === row.sku && before.product_id === row.product_id &&
        before.buy_price === row.buy_price && before.name === row.name) return row
    return { ...row, before_change: {
      sku: before.sku, name: before.name, product: before.product_id, purchase: purchase(before),
      total: lineTotal(orderLinePrice(before, cardPct)),
    } }
  })
}

export function lineChange(priced: OrderLine, showPurchase: boolean) {
  const before = priced.before_change
  if (!before || !editable(priced) || !priced.name.trim() || !(orderNumber(priced.qty) > 0) ||
      !(orderNumber(priced.sell_price) > 0)) return null
  const productChanged = !!before.product && !!priced.product_id && before.product !== priced.product_id
  const skuChanged = !!before.sku && !!priced.sku && codeKey(before.sku) !== codeKey(priced.sku)
  const buy = purchase(priced)
  const costChanged = showPurchase && before.purchase > 0 && buy > 0 && buy !== before.purchase
  if (!productChanged && !skuChanged && !costChanged) return null
  return {
    replacement: skuChanged ? [before.sku, priced.sku] : productChanged ? [before.name, priced.name] : null,
    cost: costChanged ? [before.purchase, buy] : null,
    delta: lineTotal(priced) - before.total,
  }
}

// Знижка на замовлення й аванс віднімаються один раз, навіть коли замін кілька.
export function dueChange(rows: OrderLine[], showPurchase: boolean, total: number, discount: number, paid: number) {
  const delta = rows.reduce((sum, row) => sum + (lineChange(row, showPurchase)?.delta ?? 0), 0)
  return Math.max(0, total - discount - paid) - Math.max(0, total - delta - discount - paid)
}

export function useOrderLineReview(items: OrderLine[], write: Dispatch<SetStateAction<OrderLine[]>>, cardPct?: number) {
  const setItems = useCallback<Dispatch<SetStateAction<OrderLine[]>>>(update => write(previous => {
    const next = typeof update === 'function' ? update(previous) : update
    return retainLinePrices(previous, next, cardPct)
  }), [write, cardPct])
  const pricedItems = useMemo(() => items.map(row => orderLinePrice(row, cardPct)), [items, cardPct])
  const totalKop = useMemo(() => pricedItems.reduce((sum, row) => {
    if (!row.name.trim() || row.item_status === 'canceled' || row.item_status === 'returned') return sum
    return sum + lineTotal(row)
  }, 0), [pricedItems])
  return { setItems, pricedItems, totalKop }
}
