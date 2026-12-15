import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { OrderCardSettlement, type PaymentOrder } from './OrderCardSettlement'
import { orderShortcut, settlementAccess, type ManagerAccess } from './orderSettlementText'

vi.mock('@/lib/desktopBridge', () => ({
  desktopBridge: () => ({orders: {partialIssue: vi.fn(), handOver: vi.fn()}}), isDesktopRuntime: () => true,
}))

const item = {id:'1', name:'Фільтр', qty:1, sell_price:15000, buy_price:0, product_id:'p1', sku:'X',
  source_type:'supplier', item_status:'arrived', supplier_id:null, expected_date:null}
const base: PaymentOrder = {id:'o1', status:'ready', customer_id:'c1', customer:{id:'c1',phone:'000',full_name:'Тест'},
  items:[item], total_amount:15000, total_paid:0, prepayment:0, updated_at:'v1'}
const render = (overrides:Partial<PaymentOrder>, access:ManagerAccess='sale') => renderToStaticMarkup(
  <OrderCardSettlement order={{...base,...overrides}} access={access} start={vi.fn()} disabled={false}>
    <button>Підтвердити видачу</button>
  </OrderCardSettlement>)

describe('direct order settlement', () => {
  it.each(['owner','admin','cashier'])('%s uses the till, independently of manager-only rights', role => {
    expect(settlementAccess(role)).toEqual({access:'sale', pay:true, issue:true, debt:true})
  })
  it('does not manufacture sale or debt permissions for a manager or another role', () => {
    const rights = {order_issue:true,order_payments:true,order_debt:true}
    expect(settlementAccess('manager',rights)).toEqual({access:'sale', pay:true, issue:true, debt:true})
    expect(settlementAccess('manager',{order_payments:true})).toEqual({access:'deposit',pay:true,issue:false,debt:false})
    expect(settlementAccess('manager',{order_issue:true})).toEqual({access:'handover',pay:false,issue:false,debt:false})
    expect(settlementAccess('storekeeper',rights)).toEqual({access:null,pay:false,issue:false,debt:false})
    expect(settlementAccess(undefined,rights)).toEqual({access:null,pay:false,issue:false,debt:false})
  })
  it('a shortcut cannot reopen the form after cancel, polling or returning from a debt', () => {
    const consume = orderShortcut('partial')
    expect(consume()).toBe('partial')
    expect(consume()).toBeUndefined()
    expect(orderShortcut()()).toBeUndefined()
  })
  it('offers only one hand-over flow and uses quantities when only some goods are available', () => {
    const mixed = {status:'ordered', items:[item,{...item,id:'2',item_status:'ordered'}]}
    const html = render(mixed)
    expect(html).toContain('Передоплата')
    expect(html).toContain('Повна оплата')
    expect(html).toContain('Видати частину')
    expect(html).toContain('Можна видати 1 із 2')
    expect(html).not.toContain('Візьміть зі складу')
    expect(render({items:[{...item,source_type:'warehouse',item_status:'pending'}]})).toContain('Візьміть зі складу 1 поз.')
    expect(html).not.toContain('Підтвердити видачу')
    expect(render(mixed,'deposit')).not.toContain('Видати частину')
    expect(render(mixed,'handover')).not.toContain('Передоплата')
    expect(render(mixed,'handover')).toContain('Підтвердити видачу')
    expect(render({items:[{...item,qty:2}]})).toContain('Видати частину')
    expect(render({})).not.toContain('Видати частину')
  })
  it('only collected goods can go on debt, no payments after discount and advance cover the price', () => {
    expect(render({customer:null,customer_id:null})).not.toContain('Підтвердити видачу')
    expect(render({customer:null,customer_id:null})).toContain('виберіть клієнта')
    expect(render({items:[{...item,product_id:null}]})).not.toContain('Підтвердити видачу')
    const paid = render({discount_amount:3000, prepayment:12000})
    expect(paid).not.toContain('Передоплата')
    expect(paid).not.toContain('Повна оплата')
    expect(paid).toContain('Підтвердити видачу')
  })
  it('drafts can take an open advance only, cached and closed orders have no active sale actions', () => {
    const draft = render({status:'lead',total_amount:0,items:[]})
    expect(draft).toContain('Передоплата')
    expect(draft).not.toContain('Повна оплата')
    expect(draft).not.toContain('Підтвердити видачу')
    expect(render({lan_sync:{state:'cached',message:'cached'}})).toBe('')
    for (const status of ['completed','archived','canceled']) expect(render({status})).toBe('')
  })
})
