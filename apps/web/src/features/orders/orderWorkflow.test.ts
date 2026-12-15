import { describe, expect, it } from 'vitest'
import { allItemsReadyToIssue, allowedOrderStatusTransitions, canIssueOrderFromPos, canManuallyChangeOrderStatus, isUnpricedOrder, missingIssueProducts } from './orderWorkflow'

describe('order workflow', () => {
  it('keeps advances available only before pricing, including old new-status drafts', () => {
    for (const status of ['lead', 'quoted', 'new']) expect(isUnpricedOrder({ status, total_amount: 0, items: [] })).toBe(true)
    for (const status of ['ready', 'completed', 'canceled']) expect(isUnpricedOrder({ status, total_amount: 0, items: [] })).toBe(false)
    expect(isUnpricedOrder({ status: 'lead', total_amount: 1000, items: [] })).toBe(false)
    expect(isUnpricedOrder({ status: 'lead', total_amount: 0, items: [{ item_status: 'canceled', sell_price: 0 }] })).toBe(false)
    expect(isUnpricedOrder({ status: 'lead', total_amount: 0, items: [{ item_status: 'pending', sell_price: 0, core_deposit_amount: 100 }] })).toBe(false)
  })
  it('does not allow manually skipping item-driven readiness', () => {
    expect(canManuallyChangeOrderStatus('new', 'ready')).toBe(false)
    expect(canManuallyChangeOrderStatus('new', 'ordered')).toBe(true)
    expect(allowedOrderStatusTransitions('completed')).toEqual([])
  })

  it('allows issue only for a prepared order', () => {
    expect(canIssueOrderFromPos({
      status: 'ready',
      items: [{ item_status: 'arrived', product_id: 'p' }, { item_status: 'canceled' }],
    })).toBe(true)
    expect(canIssueOrderFromPos({
      status: 'ordered',
      items: [{ item_status: 'arrived' }],
    })).toBe(false)
    expect(canIssueOrderFromPos({ status: 'ready', items: [{ item_status: 'ordered' }] })).toBe(false)
  })

  it('requires a linked product for every line being issued, regardless of arrived or ready status', () => {
    const ok = { item_status: 'arrived', product_id: 'ok' }
    for (const product_id of [null, undefined, '', '  ']) {
      const supplier = { item_status: 'arrived', source_type: 'supplier', product_id }
      const shelf = { item_status: 'pending', source_type: 'warehouse', product_id }
      for (const status of ['ready', 'called', 'no_answer']) {
        const order = { status, items: [ok, supplier, shelf, { item_status: 'canceled' }] }
        expect(missingIssueProducts(order)).toBe(2)
        expect(allItemsReadyToIssue(order)).toBe(false)
        expect(canIssueOrderFromPos(order)).toBe(false)
        expect(canIssueOrderFromPos({ status, items: [ok, { item_status: 'returned' }] })).toBe(true)
      }
    }
    expect(missingIssueProducts({ status: 'ordered', items: [{ item_status: 'ordered', product_id: null }] })).toBe(0)
  })
})
