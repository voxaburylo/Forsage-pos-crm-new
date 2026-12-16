import { describe, expect, it } from 'vitest'
import type { EnrichedCustomerOrder as Order } from '@/features/inventory/pickingApi'
import { issueAmounts, issueSelection, issueRemainders, checkIssueSnapshot, issueCount, changeIssueLine, allowIssueChoice } from './inlineIssueModel'

const item = {id:'a',product_id:'p1',name:'Фільтр',item_status:'arrived',source_type:'warehouse',qty:2,sell_price:10000}
const order = {id:'o',customer_id:'c',customer:{id:'c'},status:'ready',updated_at:'v1',total_amount:30000,discount_amount:3000,
  total_paid:0,prepayment:5000,items:[item,{...item,id:'b',qty:1}]} as unknown as Order

describe('issue from an expanded order row',()=>{
  it('requires physical verification of invoice units, scoped to this customer, version and quantity',()=>{
    const i={...order.items[0],source_type:'supplier' as const,item_status:'ordered' as const,partial_received_qty:3,qty:4}
    const current={...order,items:[i]}
    const before=issueSelection(current)
    expect(before.lines).toEqual([])
    expect(issueSelection(current,{a:'3'}).lines).toEqual([])
    const checked=changeIssueLine(before,'a','3')
    const verified=issueSelection(current,checked)
    expect(verified).toMatchObject({error:'',partial:true,splitQty:true,lines:[{id:'a',qty:3,verified_received:3}]})
    expect(issueCount(verified)).toBe('3 з 4 шт.')
    expect(issueSelection(current,changeIssueLine(verified,'a','4')).error).toContain('кількість')
    for(const changed of [{...current,updated_at:'v2'},{...current,customer:{...order.customer!,id:'other'}},
      {...current,items:[{...i,partial_received_qty:2}]},{...current,items:[{...i,product_id:null}]}]){
      expect(issueSelection(changed,checked).lines).toEqual([])
      expect(()=>checkIssueSnapshot(current,changed)).toThrow()
    }
  })
  it('changes only the chosen quantities, never the warehouse or supplier status',()=>{
    const choice=issueSelection(order)
    const split=issueSelection(order,changeIssueLine(choice,'a','1'))
    const single=issueSelection(order,changeIssueLine(split,'b',null))
    expect(single.lines).toEqual([{id:'a',qty:1}])
    expect(issueCount(single)).toBe('1 з 2 поз.')
    expect(single.available).toEqual(order.items)
    expect(issueSelection(order,changeIssueLine(single,'a',null)).error).toContain('Виберіть')
    const only=issueSelection({...order,items:[order.items[0]]})
    expect(allowIssueChoice(only,false)).toBe(false)
    expect(allowIssueChoice(only,true)).toBe(true)
    expect(issueCount(only)).toBe('2 з 2 шт.')
    expect(issueCount(issueSelection(order,{a:'bad'}))).not.toContain('NaN')
  })
  it('keeps split units, omitted lines and invalid edits distinct from picked stock',()=>{
    expect(issueRemainders(issueSelection(order))).toEqual({})
    expect(issueRemainders(issueSelection(order,{a:'1',b:null}))).toEqual({
      a:'Видаємо 1 з 2 шт. · залишиться 1',b:'Не видаємо зараз',
    })
    for(const a of ['', '0','-1','1.5','3','NaN']) {
      expect(issueRemainders(issueSelection(order,{a})).a).toBe('Перевірте кількість')
    }
  })
  it('does not issue a reservation, a waiting supplier item or an unlinked line',()=>{
    for(const override of [{item_status:'pending'},{item_status:'ordered',source_type:'supplier'},{product_id:null}]) {
      const selection = issueSelection({...order,items:[{...item,...override},order.items[1]]} as Order)
      expect(selection.lines).toEqual([{id:'b',qty:1}])
      expect(selection.partial).toBe(true)
    }
  })
  it('keeps a selection when more goods arrive and permits a whole-unit split',()=>{
    expect(issueSelection(order).partial).toBe(false)
    expect(issueSelection(order,{a:'1',b:'1'})).toMatchObject({partial:true,splitQty:true,error:''})
    expect(issueSelection(order,{a:'1'}).lines).toEqual([{id:'a',qty:1}])
    expect(issueSelection({...order,items:order.items.slice().reverse()},{a:'1'}).lines).toEqual([{id:'a',qty:1}])
    for(const invalid of ['', '0','-1','1.5','3']) expect(issueSelection(order,{a:invalid}).error).not.toBe('')
  })
  it('forbids anonymous splits, cached orders and late reissue',()=>{
    expect(issueSelection({...order,customer:null,customer_id:null},{a:'1'}).error).not.toBe('')
    expect(issueSelection({...order,lan_sync:{state:'cached',message:'offline'}}).error).not.toBe('')
    expect(issueSelection({...order,status:'completed'}).error).not.toBe('')
    expect(issueSelection({...order,sale_id:'s1'}).error).not.toBe('')
  })
  it('fails on a stale pick, customer, discount or payment, allows the exact saved payment',()=>{
    const paid = {...order,updated_at:'v2',total_paid:27000}
    expect(()=>checkIssueSnapshot(order,paid,22000)).not.toThrow()
    for(const current of [paid,{...order,updated_at:'v2'},{...order,customer_id:'b'},{...order,discount_amount:1000},
      {...order,items:order.items.map(i=>({...i,item_status:'pending' as const}))},{...order,items:order.items.slice(1)}])
      expect(()=>checkIssueSnapshot(order,current)).toThrow()
    expect(()=>checkIssueSnapshot(order,paid,22500)).toThrow()
  })
  it('default amount is exact. Credit requires a positive difference and available debt terms',()=>{
    expect(issueAmounts(500,0,false,100,null)).toMatchObject({amount:500,debt:0,error:''})
    expect(issueAmounts(500,200,true,100,399)).toMatchObject({amount:200,debt:300,after:400,over:true,error:''})
    expect(issueAmounts(500,200,true,100,400).over).toBe(false)
    expect(issueAmounts(500,0,true,100,0)).toMatchObject({debt:500,over:false,error:''})
    for(const amount of [null,-100,500,600,2.5]) expect(issueAmounts(500,amount,true,100,0).error).not.toBe('')
    expect(issueAmounts(500,100,true,0,null).error).not.toBe('')
  })
})
