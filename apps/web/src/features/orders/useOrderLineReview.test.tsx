import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { OrderLine } from './OrderLineRow'
import { OrderLineChange } from './OrderLineChange'
import { orderLinePrice } from './orderLineDiscount'
import { dueChange, lineChange, retainLinePrices } from './useOrderLineReview'

const line: OrderLine = { id: 'one', sku: 'W79', name: 'Фільтр', qty: '2', buy_price: '210',
  sell_price: '350', supplier_id: 'omega', source_type: 'supplier', sell_manual: true, buy_manual: true }

describe('Order line preview before saving', () => {
  it('keeps the agreed sale and supplier through multiple edits and local recovery', () => {
    const cleared = retainLinePrices([line], [{ ...line, buy_price: '' }])
    expect(lineChange(cleared[0], true)).toBeNull()
    const [cheaper] = retainLinePrices(cleared, [{ ...cleared[0], buy_price: '198,55' }])
    const restored = JSON.parse(JSON.stringify(cheaper))
    expect(restored).toMatchObject({ sell_price: '350', buy_price: '198,55', supplier_id: 'omega' })
    expect(lineChange(restored, true)).toEqual({ replacement: null, cost: [21000, 19855], delta: 0 })
    expect(renderToStaticMarkup(<OrderLineChange row={restored} showPurchase />)).toContain('Сума для клієнта без змін')
    expect(renderToStaticMarkup(<OrderLineChange row={restored} showPurchase={false} />)).toBe('')
    expect(lineChange({ ...restored, buy_price: '210.00', sku: 'W-79' }, true)).toBeNull()
  })
  it('compares the first SKU to the last despite clearing and reordering, counting deposits once', () => {
    const other = { ...line, id: 'two', sell_price: '199' }
    const [unchanged, cleared] = retainLinePrices([line, other], [other, { ...line, sku: '', name: '' }])
    const [changed] = retainLinePrices([unchanged, cleared], [{ ...cleared, name: 'Інший', sku: 'OC 90', sell_price: '300',
      buy_price: '200', core_deposit_amount: 1000 }])
    expect(lineChange(changed, false)).toEqual({ replacement: ['W79', 'OC 90'], cost: null, delta: -8000 })
    expect(lineChange({ ...changed, item_status: 'returned' }, true)).toBeNull()
    expect(lineChange({ ...changed, item_status: 'canceled' }, true)).toBeNull()
    expect(unchanged).toBe(other)
    expect(dueChange([changed], true, 62000, 1000, 30000)).toBe(-8000)
    expect(dueChange([changed], true, 62000, 1000, 65000)).toBe(-4000)
    expect(dueChange([changed], true, 62000, 1000, 70000)).toBe(0)
  })
  it('shows the net price change after the card discount and leaves unrelated lines alone', () => {
    const first = { ...line, id: undefined, local_key: 'a' }
    const second = { ...first, sku: 'OC 90', sell_price: '300' }
    const [replacement] = retainLinePrices([first], [second], 10)
    expect(lineChange(orderLinePrice(replacement, 10), true)?.delta).toBe(-9000)
    expect(retainLinePrices([first], [{ ...second, local_key: 'b' }], 10)[0].before_change).toBeUndefined()
  })
})
