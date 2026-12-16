import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { OrderSplitLinks } from './OrderSplitLinks'
import { invoiceNotice } from './InvoiceArrivalText'
import type { CustomerOrder } from './orderApi'

describe('split order navigation',()=>{
  it('renders both adjacent orders and omits empty or self links',()=>{
    const origin={id:'first',order_number:115,status:'completed' as const}
    const rest={id:'last',order_number:119,status:'new' as const}
    const text=renderToStaticMarkup(<MemoryRouter><OrderSplitLinks order={{id:'middle',split_origin:origin,split_rest:rest}}/></MemoryRouter>)
    expect(text).toContain('З замовлення №115')
    expect(text).toContain('Залишок №119')
    expect(text).toContain('href="/orders/first"')
    expect(text).toContain('href="/orders/last"')
    expect(renderToStaticMarkup(<OrderSplitLinks order={{id:'first',split_origin:origin}}/>)).toBe('')
  })
  it('checks the recipient and the order version before offering invoice text',()=>{
    const target={order_id:'one',customer_phone:'0001234567',updated_at:'v1'}
    const order={id:'one',order_number:111,updated_at:'v1',status:'ready',customer:{phone:'+380001234567',full_name:'Олег'},
      total_amount:45000,prepayment:12000,items:[{item_status:'arrived',product_id:'one',qty:1,sell_price:45000}]} as CustomerOrder
    const notice=invoiceNotice(order,target)
    expect(notice?.text).toContain('До сплати зараз — 330 грн')
    expect(decodeURIComponent(notice!.links!.sms)).toContain(notice!.text)
    expect(invoiceNotice(order,{...target,order_id:'x'})).toBeNull()
    expect(invoiceNotice(order,{...target,updated_at:'v0'})).toBeNull()
    expect(invoiceNotice(order,{...target,customer_phone:'0001234568'})).toBeNull()
  })
})
