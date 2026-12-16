import { expect,it } from 'vitest'
import { afterLineCancellation } from './orderLineCancellation.js'
const header={status:'ordered',total_amount:109600,prepayment:20000,total_paid:20000,discount_amount:1000}
const line={id:'a',qty:2,core_deposit_amount:50,sell_price:36500,item_status:'ordered',source_type:'supplier'}
const rest={...line,id:'b',qty:1,core_deposit_amount:0,item_status:'arrived'}
it('keeps the active goods only and recomputes status once on cancellation',()=>{
  expect(afterLineCancellation(header,[line,rest,{...line,id:'c',item_status:'canceled'}],'a')).toEqual({status:'ready',total:36500})
})
it('refuses a stale review, last line, overpayment and duplicate cancellation',()=>{
  for (const update of [{prepayment:36500},{total_paid:36500},{discount_amount:40000},{total_amount:108500}])
    expect(()=>afterLineCancellation({...header,...update},[line,rest],'a')).toThrow()
  expect(()=>afterLineCancellation({...header,total_amount:73100},[line],'a')).toThrow()
  expect(()=>afterLineCancellation(header,[{...line,item_status:'canceled'},rest],'a')).toThrow()
})
