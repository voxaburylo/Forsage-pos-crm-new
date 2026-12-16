import { describe,it,expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { cancellationAmounts } from './OrderLineCancellation'
import { RefundLinePrice, selectedRefund } from '../pos/RefundLinePrice'

const a={id:'a',name:'Фільтр',sell_price:36500,qty:2,item_status:'ordered',core_deposit_amount:50}
const b={...a,id:'b',qty:1,core_deposit_amount:0}
const order={id:'o',items:[a,b,{...b,id:'c',item_status:'canceled'}],total_amount:109600,
  total_paid:20000,prepayment:20000,discount_amount:1000,updated_at:'v1'}
describe('cancellation before commit',()=>{
  it('removes only the selected line with deposit, accounting for the advance once',()=>{
    expect(cancellationAmounts(order,'a')).toMatchObject({next:35500,paid:20000,due:15500,excess:0})
    expect(cancellationAmounts({...order,total_paid:50000},'a')).toMatchObject({next:35500,excess:14500,due:0})
    expect(cancellationAmounts({...order,items:[b],total_amount:36500},'b')?.last).toBe(true)
    expect(cancellationAmounts({...order,discount_amount:40000},'a')?.invalidDiscount).toBe(true)
  })
  it('rejects stale or completed data',()=>{
    expect(cancellationAmounts(order,'c')).toBeNull()
    for(const update of [{total_amount:109599},{updated_at:undefined},{sale_id:'sale'}]){
      expect(cancellationAmounts({...order,...update},'a')).toBeNull()
    }
  })
})
describe('selected refund follows the receipt',()=>{
  const line={sku:'A1',unit:'шт.',unit_price:40000,qty:1,original_qty:3,available_qty:3,
    refundable_total:109500,available_refund:109500}
  it('shows the actual discounted price and selected total',()=>{
    const html=renderToStaticMarkup(<RefundLinePrice item={{...line,qty:2}}/>)
    expect(html).toMatch(/Зі знижкою.*365,00/)
    expect(html).toMatch(/За вибране.*730,00/)
  })
  it('uses the actual final remainder for uneven discounts and rejects repeat quantities',()=>{
    expect(selectedRefund({...line,refundable_total:1000,available_qty:1,available_refund:334})).toBe(334)
    expect(selectedRefund({...line,available_qty:0})).toBe(0)
    expect(selectedRefund({...line,qty:'4'})).toBe(0)
    expect(selectedRefund({...line,qty:'0,5'})).toBe(18250)
  })
})
