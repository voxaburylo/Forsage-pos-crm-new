import { describe, expect, it } from 'vitest'
import { keepWorkPosition, orderWorkState } from './orderWorkState'
import { stageActions } from './OrderStageMenu'
import { rowStage } from './OrderWorkToggle'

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
    expect(orderWorkState({...order,items:[ready,stock,waiting]})).toMatchObject({ready:1,pending:1,waiting:true})
    expect(orderWorkState({...order,items:[waiting]})?.waiting).toBe(true)
    expect(orderWorkState({...order,items:[{...waiting,product_id:null}]})?.waiting).toBe(true)
    expect(orderWorkState({...order,items:[{...waiting,product_id:null,item_status:'arrived'}]})?.missing).toBe(true)
    expect(orderWorkState({...order,items:[ready,ready,ready,waiting,{...stock,item_type:'service'},{...stock,item_status:'canceled'}]}))
      .toMatchObject({ready:3,pending:0,waiting:true})
    expect(orderWorkState({...order,items:[ready]})?.ready).toBe(1)
  })
  it('offers contact outcomes in the same menu only after the goods are verified',()=>{
    const row={id:'o',status:'ready',items:[{...ready,id:'i'}]}
    expect(stageActions(row).map(a=>a.action)).toEqual(['called','no_answer'])
    expect(stageActions({...row,status:'no_answer'}).map(a=>a.action)).toEqual(['called','ready'])
    expect(stageActions({...row,status:'called'}).map(a=>a.action)).toEqual(['no_answer','ready'])
    expect(stageActions({...row,items:[{...stock,id:'i'}]})).toEqual([])
    expect(stageActions({...row,items:[{...ready,id:'i',product_id:null}]})).toEqual([])
    expect(stageActions({...row,items:[...row.items,{...waiting,id:'j'}]}).map(a=>a.action)).toEqual(['arrived'])
    for (const patch of [{sale_id:'issued'},{lan_sync:{state:'cached'}},{status:'completed'},{status:'lead'}])
      expect(stageActions({...row,...patch})).toEqual([])
  })
  it('counts the entire mixed order and shows waiting, arrival, call and history without a second status',()=>{
    const fallback={label:'В роботі',color:'gray'}
    const label=(items:Array<typeof stock>,status='in_progress')=>rowStage({
      id:'o',status,items:items.map((i,n)=>({...i,id:String(n)})),
    },fallback).label
    const arrived={...waiting,item_status:'arrived'}
    expect(label([stock,stock,waiting,arrived])).toBe('Готово 1 з 4')
    expect(label([waiting])).toBe('Чекаємо')
    expect(label([waiting,arrived])).toBe('Приїхало 1 з 2')
    expect(label([arrived],'ready')).toBe('Приїхало')
    expect(label([arrived],'called')).toBe('Зателефонували')
    expect(label([ready],'ready')).toBe('Зібрано')
    expect(label([ready],'completed')).toBe(fallback.label)
  })
  it('keeps the waiting menu distinct from the link action for an old package',()=>{
    const items=[{...waiting,id:'i'},{...waiting,id:'j',item_status:'arrived',product_id:null}]
    const current={id:'o',items,status:'ordered'}
    expect(rowStage(current,{label:'Звірити отримання',color:'orange'}).label).toBe('Чекаємо')
    expect(orderWorkState(current)).toMatchObject({missing:true,waiting:true,ready:0})
    expect(stageActions(current).map(a=>a.action)).toEqual(['arrived'])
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
