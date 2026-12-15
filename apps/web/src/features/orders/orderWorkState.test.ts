import { describe, expect, it } from 'vitest'
import { keepWorkPosition, needsSeparateStage, orderWorkState } from './orderWorkState'

const stock = { source_type:'warehouse', product_id:'part', item_status:'pending' }
const ready = { ...stock, item_status:'arrived' }
const waiting = { ...stock, source_type:'supplier', item_status:'ordered' }
const order = { status:'new',items:[stock] }

describe('order work in the list',()=>{
  it.each(['lead','quoted','completed','archived','canceled','unknown'])('never offers work in %s',status=>{
    expect(orderWorkState({...order,status})).toBeNull()
  })
  it('requires a physical line, synchronised order and no previous issue',()=>{
    expect(orderWorkState({...order,lan_sync:{state:'cached'}})).toBeNull()
    expect(orderWorkState({...order,sale_id:'sale'})).toBeNull()
    for(const line of [{item_type:'service'},{product_id:null},{item_status:'canceled'},{is_draft_note:true}])
      expect(orderWorkState({...order,items:[{...stock,...line}]})).toBeNull()
    for(const item_status of ['handed','returned'])
      expect(orderWorkState({...order,items:[stock,{...stock,item_status}]})).toBeNull()
  })
  it('prioritises picking, then allows three arrivals out of four to be issued',()=>{
    expect(orderWorkState({...order,items:[ready,stock,waiting]})).toEqual({label:'Зібрати',ready:1,count:3,pending:1})
    expect(orderWorkState({...order,items:[waiting]})?.label).toBe('Чекаємо')
    expect(orderWorkState({...order,items:[{...waiting,product_id:null}]})?.label).toBe('Чекаємо')
    expect(orderWorkState({...order,items:[{...waiting,product_id:null,item_status:'arrived'}]})?.label).toBe('Без картки')
    expect(orderWorkState({...order,items:[ready,ready,ready,waiting,{...stock,item_type:'service'},{...stock,item_status:'canceled'}]}))
      .toEqual({label:'Видати частину',ready:3,count:4,pending:0})
    expect(orderWorkState({...order,items:[ready]})?.label).toBe('До видачі')
  })
  it('only retains an extra stage for distinct tasks',()=>{
    expect(needsSeparateStage(order)).toBe(false)
    expect(needsSeparateStage({...order,items:[ready,waiting]})).toBe(false)
    expect(needsSeparateStage({...order,items:[ready,{...waiting,product_id:null}]})).toBe(false)
    expect(needsSeparateStage({...order,items:[ready,{...waiting,item_status:'pending'}]})).toBe(true)
    expect(needsSeparateStage({...order,status:'called'})).toBe(true)
  })
  it('keeps the open row in place without reinstating missing rows or mutating the query result',()=>{
    const rows=[{id:'changed',version:3},{id:'b'},{id:'c'}]
    const moved=keepWorkPosition(rows,{id:'changed',index:2})
    expect(moved.map(o=>o.id)).toEqual(['b','c','changed'])
    expect(moved[2]).toBe(rows[0])
    expect(keepWorkPosition(rows,{id:'gone',index:2})).toBe(rows)
    expect(keepWorkPosition(rows,null)).toBe(rows)
  })
})
