import { describe, expect, it } from 'vitest'
import { orderArrivalNotice } from './orderArrivalNotice'

const arrived = { product_id:'part', item_status: 'arrived', source_type: 'supplier' }
const incoming = { item_status: 'ordered', source_type: 'supplier' }
const stock = { product_id:'stock', item_status: 'pending', source_type: 'warehouse' }
const order = { order_number: 27, status: 'ready', items: [arrived], customer: { full_name: 'Олена' } }

describe('arrival messages use open order items independently of the recorded call', () => {
  it.each(['ready', 'arrived', 'called', 'no_answer', 'ordered'])('matches actual arrival for %s', status => {
    const complete = orderArrivalNotice({ ...order, status, items: [arrived, stock] })
    expect(complete?.complete).toBe(true)
    expect(complete?.message).toContain('Добрий день, Олена! Ваше замовлення № 27 прибуло')
    const partial = orderArrivalNotice({ ...order, status, items: [arrived, incoming] })
    expect(partial?.complete).toBe(false)
    expect(partial?.message).toContain('Частина вашого замовлення № 27 прибула')
    expect(orderArrivalNotice({ ...order, status, items: [stock, incoming] })).toBeNull()
    expect(orderArrivalNotice({ ...order, status, items: [incoming] })).toBeNull()
  })

  it('excludes canceled, returned, handed and note lines, and omits a missing order number', () => {
    const inactive = [
      { item_status: 'canceled' }, { item_status: 'returned' }, { item_status: 'handed' },
      { ...incoming, is_draft_note: true },
    ]
    expect(orderArrivalNotice({ ...order, items: inactive })).toBeNull()
    const notice = orderArrivalNotice({ ...order, customer: { full_name: '+380 96 123 45 67' }, order_number: null, items: [...inactive, arrived] })
    expect(notice?.complete).toBe(true)
    expect(notice?.message).not.toContain('№')
    expect(notice?.message).toContain('Добрий день! Ваше замовлення прибуло')
  })

  it('suppresses arrival when there are no goods, pending synchronization, drafts and terminal orders', () => {
    expect(orderArrivalNotice({ ...order, items: [{...arrived,product_id:null}] })).toBeNull()
    expect(orderArrivalNotice({ ...order, items: [] })).toBeNull()
    expect(orderArrivalNotice({ ...order, items: [{ ...stock, item_type: 'service' }] })).toBeNull()
    expect(orderArrivalNotice({ ...order, lan_sync: { state: 'pending' } })).toBeNull()
    for (const status of ['lead', 'quoted', 'completed', 'canceled', 'archived']) {
      expect(orderArrivalNotice({ ...order, status })).toBeNull()
    }
  })
})
