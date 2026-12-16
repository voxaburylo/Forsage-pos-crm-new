import { describe, expect, it } from 'vitest'
import { orderArrivalNotice } from './orderArrivalNotice'

const arrived = { product_id:'part', item_status: 'arrived', source_type: 'supplier' }
const incoming = { item_status: 'ordered', source_type: 'supplier' }
const stock = { product_id:'stock', item_status: 'pending', source_type: 'warehouse' }
const order = { order_number: 27, status: 'ready', items: [arrived], customer: { full_name: 'Олена' } }

describe('arrival messages use open order items independently of the recorded call', () => {
  it.each(['ready', 'arrived', 'called', 'no_answer', 'ordered'])('matches actual arrival for %s', status => {
    const complete = orderArrivalNotice({ ...order, status, items: [arrived, {...stock,item_status:'arrived'}] })
    expect(orderArrivalNotice({ ...order, status, items: [arrived, stock] })?.complete).toBe(false)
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

  it('uses picked stock but not a reservation when the supplier is late',()=>{
    const picked={...stock,item_status:'arrived',qty:1,sell_price:10000}
    const notice=orderArrivalNotice({...order,total_amount:20000,items:[picked,{...incoming,qty:1,sell_price:10000}]})
    expect(notice?.message).toContain('готова в магазині')
    expect(notice?.message).toContain('До сплати зараз — 100 грн')
    expect(notice?.message.match(/Форсаж/g)).toHaveLength(1)
  })

  it('reports received units on one incomplete line without quoting a price or promising collection',()=>{
    const line={...incoming,qty:4,sell_price:12000,partial_received_qty:3}
    const input={...order,status:'ordered',total_amount:48000,items:[line]}
    const result=orderArrivalNotice(input)
    expect(result?.complete).toBe(false)
    expect(result?.message).toContain('Отримали 3 з 4.')
    expect(result?.message).not.toMatch(/грн|сплати|забирати|Готово/)
    for(const qty of [0,-1,4,7,NaN,Infinity]) {
      expect(orderArrivalNotice({...input,items:[{...line,partial_received_qty:qty}]})).toBeNull()
    }
    for(const item of [{...line,source_type:'warehouse'},{...line,item_status:'canceled'}]) {
      expect(orderArrivalNotice({...input,items:[item]})).toBeNull()
    }
  })

  it('quotes the three available parts and uses the advance only once', () => {
    const part={...arrived,qty:1,sell_price:80000}
    const result=orderArrivalNotice({...order,total_amount:320000,total_paid:50000,prepayment:50000,
      items:[part,part,part,{...part,...incoming},{...part,item_status:'canceled'}]})
    expect(result?.message).toContain('Готово 3 з 4 поз.')
    expect(result?.message).toContain('За готові позиції — 2 400 грн')
    expect(result?.message).toContain('Внесено за замовлення — 500 грн')
    expect(result?.message).toContain('До сплати зараз — 1 900 грн')
  })
  it('rounds the discount on goods as on the till and does not quote unverified totals',()=>{
    const items=[{...arrived,qty:2,sell_price:60000,core_deposit_amount:1000},{...incoming,sell_price:80000,qty:1}]
    const input={...order,items,total_amount:202000,discount_amount:1001,total_paid:20000}
    expect(orderArrivalNotice(input)?.message).toContain('До сплати зараз — 1 013,99 грн')
    expect(orderArrivalNotice({...input,prepayment:130000})?.message).toContain('До сплати зараз — 0 грн')
    expect(orderArrivalNotice({...input,total_amount:201999})?.message).not.toContain('грн')
  })
  it('uses the handwritten contact, not a phone, and never includes internal costs',()=>{
    const result=orderArrivalNotice({...order,customer:null,vehicle_info:{draft_contact:{name:'Олег',phone:'0001112222'}},
      total_amount:20000,total_paid:20000,items:[{...arrived,qty:2,sell_price:10000}]})
    expect(result?.message).toContain('Добрий день, Олег!')
    expect(result?.message).toContain('До сплати зараз — 0 грн')
    expect(result?.message).not.toContain('0001112222')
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
