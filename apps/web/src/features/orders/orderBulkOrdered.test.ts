import { describe, expect, it } from 'vitest'
import { itemsToMarkArrived, itemsToMarkOrdered, markOrdered } from './orderBulkOrdered'

describe('bulk «замовлено постачальнику» from the orders list (owner, 06.12.2026)', () => {
  const order = (id: string, status: string, items: Array<{ id: string; item_status: string; source_type?: string; item_type?: string; is_draft_note?: boolean }>) => ({ id, status, items })

  it('takes only positions that still have to be ordered from a supplier', () => {
    const targets = itemsToMarkOrdered([
      order('a', 'new', [
        { id: 'a1', item_status: 'pending', source_type: 'supplier' },
        { id: 'a2', item_status: 'ordered', source_type: 'supplier' },
        { id: 'a3', item_status: 'pending', source_type: 'warehouse' },
        { id: 'a4', item_status: 'canceled', source_type: 'supplier' },
        { id: 'a5', item_status: 'pending', source_type: 'supplier', is_draft_note: true },
        { id: 'a6', item_status: 'pending', source_type: 'supplier', item_type: 'service' },
      ]),
      order('b', 'ordered', [{ id: 'b1', item_status: 'pending', source_type: 'supplier' }]),
    ])
    expect(targets).toEqual([{ orderId: 'a', itemId: 'a1' }, { orderId: 'b', itemId: 'b1' }])
  })

  it('leaves drafts and closed orders alone', () => {
    const items = [{ id: 'x', item_status: 'pending', source_type: 'supplier' }]
    expect(itemsToMarkOrdered([order('d', 'lead', items), order('q', 'quoted', items), order('c', 'completed', items), order('k', 'canceled', items)])).toEqual([])
  })

  it('one failed position does not stop the rest', async () => {
    const seen: string[] = []
    const result = await markOrdered([{ orderId: 'a', itemId: '1' }, { orderId: 'a', itemId: '2' }, { orderId: 'b', itemId: '3' }], async (_order, item) => {
      seen.push(item)
      if (item === '2') throw new Error('немає звʼязку')
    })
    expect(seen).toEqual(['1', '2', '3'])
    expect(result).toEqual({ updated: 2, failed: 1 })
  })

  it('«Приїхало» takes only positions ordered from a supplier, not drafts or closed orders', () => {
    const items = [
      { id: '1', item_status: 'ordered', source_type: 'supplier' },
      { id: '2', item_status: 'pending', source_type: 'supplier' },
      { id: '3', item_status: 'arrived', source_type: 'supplier' },
      { id: '4', item_status: 'ordered', source_type: 'supplier', is_draft_note: true },
    ]
    expect(itemsToMarkArrived([order('a', 'ordered', items), order('d', 'lead', items), order('c', 'completed', items)])).toEqual([{ orderId: 'a', itemId: '1' }])
  })
})
