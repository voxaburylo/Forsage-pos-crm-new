import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { createDesktopApi } from '../src/desktopApi'
import { isLanProxyChannel } from '../src/lan/localNetwork'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalSyncRepository } from '../src/repositories/syncRepository'
import { customerHistory } from '../src/repositories/customerHistory'
import { attachBalanceSnapshots } from '../src/repositories/balanceSnapshot'
import { LocalBootstrapRepository } from '../src/repositories/bootstrapRepository'
import { bootstrapSnapshotToPullChanges, createPullChangeChunks } from '../src/repositories/syncPullPlanner'

let root:string, db:LocalDatabase, pos:LocalPosRepository, customer:string
const user=randomUUID(), channel='desktop:pos:adjust-debt'
function open() { db=new LocalDatabase(root); pos=new LocalPosRepository(db) }
beforeEach(()=>{
  root=mkdtempSync(path.join(tmpdir(),'forsage-adjust-debt-'))
  open()
  const now=new Date().toISOString()
  db.prepare("INSERT INTO staff_users(id,tenant_id,full_name,role,is_active,created_at,updated_at) VALUES(?,?,'Тест','owner',1,?,?)")
    .run(user,tenant,now,now)
  customer=pos.saveCustomer({phone:'0670000000',full_name:'Тест СТО'}).data.id
})
afterEach(()=>{
  db.close()
  if(path.dirname(root)===path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-adjust-debt-'))
    rmSync(root,{recursive:true,force:true})
})
const input=(before=0,after=10000)=>({customer_id:customer,user_id:user,reason:'  Звірка СТО  ',operation_id:randomUUID(),expected_debt:before,debt_balance:after})
const history=()=>customerHistory(db,tenant,customer,'debt').data
const snapshot=()=>Object.fromEntries(['customers','sales','sale_items','cash_operations','shifts','customer_deposit_transactions','sync_outbox','audit_log','app_meta']
  .map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()]))

it('uses the main PC over LAN and authenticated web, with a distinct privileged IPC action',async()=>{
  const cmd=input()
  const api=createDesktopApi({invoke:async(name,...args)=>({name,args})})
  await expect(api.pos.adjustDebt(cmd)).resolves.toEqual({name:channel,args:[cmd]})
  expect(webRpcChannelAllowed(channel)).toBe(true)
  expect(isLanProxyChannel(channel)).toBe(true)
  for(const role of ['owner','admin']) expect(isDesktopChannelAllowed(channel,role)).toBe(true)
  for(const role of ['manager','cashier','storekeeper','sto_viewer','tire_worker','']) expect(isDesktopChannelAllowed(channel,role)).toBe(false)
})
it.each(['admin','owner'])('allows %s corrections without sales, payments, deposit, cash or shift',role=>{
  db.prepare('UPDATE staff_users SET role=? WHERE id=?').run(role,user)
  const before=snapshot()
  const add=input(), reduce=input(10000,5025)
  expect(pos.adjustDebt(add)).toEqual({data:{id:customer,debt_balance:10000}})
  pos.adjustDebt(reduce)
  const after=snapshot()
  for(const key of ['sales','sale_items','cash_operations','shifts','customer_deposit_transactions']) expect(after[key]).toEqual(before[key])
  expect(history()).toHaveLength(2)
  expect(history()).toEqual(expect.arrayContaining([
    expect.objectContaining({event:'adjustment',amount:10000,balance_after:10000,reason:'Звірка СТО',sale_id:null,method:null}),
    expect.objectContaining({event:'adjustment',amount:-4975,balance_after:5025,reason:'Звірка СТО',sale_id:null,method:null}),
  ]))
  expect(pos.listDebtors()[0]).toMatchObject({id:customer,debt_balance:5025})
  expect(customerHistory(db,randomUUID(),customer,'debt').data).toEqual([])
  expect(()=>pos.adjustDebt({...add,operation_id:randomUUID()})).toThrow(/змінився/)
  expect(()=>pos.adjustDebt({...reduce,reason:'Інша'})).toThrow(/інші дані/)
  expect(snapshot()).toEqual(after)
  db.close();open()
  expect(pos.adjustDebt(reduce).data.debt_balance).toBe(5025)
  expect(history()).toHaveLength(2)
  pos.adjustDebt(input(5025,0))
  expect(pos.listDebtors()).toEqual([])
})
it('rechecks employee, tenant and customer in the transaction, even on a replay',()=>{
  const cmd=input()
  pos.adjustDebt(cmd)
  db.exec("UPDATE staff_users SET role='cashier'")
  expect(()=>pos.adjustDebt(cmd)).toThrow(/власник/)
  expect(()=>pos.adjustDebt(input(10000,0))).toThrow(/власник/)
  db.exec("UPDATE staff_users SET role='admin',is_active=0")
  expect(()=>pos.adjustDebt(input(10000,0))).toThrow(/власник/)
  db.exec('UPDATE staff_users SET is_active=1')
  expect(()=>pos.adjustDebt({...input(10000,0),tenant_id:randomUUID()})).toThrow(/власник/)
  db.exec("UPDATE customers SET deleted_at='2026-10-01'")
  expect(()=>pos.adjustDebt(input(10000,0))).toThrow(/видалено/)
  expect(history()).toHaveLength(1)
})
it('refuses invalid amounts, blank or long reasons, and missing or malformed identity',()=>{
  const state=snapshot()
  for(const debt_balance of [-1,0,1.001,NaN,Infinity,2147483648,'150',null]) {
    expect(()=>pos.adjustDebt({...input(),debt_balance:debt_balance as number})).toThrow()
  }
  for(const patch of [{reason:'   '},{reason:'a'.repeat(501)},{reason:'a\0'},{operation_id:''},{operation_id:'a b'},{expected_debt:0.5}])
    expect(()=>pos.adjustDebt({...input(),...patch})).toThrow()
  expect(snapshot()).toEqual(state)
})
it.each(['audit_log','sync_outbox','app_meta'])('rolls back everything when %s is skipped',table=>{
  db.exec('CREATE TRIGGER block BEFORE INSERT ON '+table+' BEGIN SELECT RAISE(IGNORE); END')
  const before=snapshot()
  expect(()=>pos.adjustDebt(input())).toThrow()
  expect(snapshot()).toEqual(before)
})
it('sends the latest signed balance with both historic events and preserves audit after queue cleanup',()=>{
  const a=input(), b=input(10000,9000)
  pos.adjustDebt(a);pos.adjustDebt(b)
  const sync=new LocalSyncRepository(db)
  const pending=sync.listPending(40)
  const ops=attachBalanceSnapshots(db,pending,()=> 'signed').filter(o=>o.operation_type==='customer.debt_adjusted')
  expect(ops.map(o=>o.payload.balance_after)).toEqual([10000,9000])
  for(const o of ops) expect(o.payload.local_balance_snapshot).toMatchObject({signature:'signed',customers:[{id:customer,debt_balance:9000}]})
  sync.applyPushResults(pending.map(o=>({sequence:o.sequence,operation_id:o.operation_id,aggregate_id:o.aggregate_id,status:'synced' as const})))
  expect(db.prepare('SELECT dirty_at FROM customers').get()?.dirty_at).toBeNull()
  db.exec('DELETE FROM sync_outbox')
  pos.adjustDebt(b)
  expect(history()).toHaveLength(2)
  expect(sync.listPending()).toHaveLength(0)
})
it('does not refund a manual debt reduction as cash, bank money or deposit',()=>{
  const shift=pos.openShift({cashier_id:user,opening_cash:50000})
  const product=new LocalCatalogRepository(db).upsertProduct({id:randomUUID(),sku:'A',name:'Фільтр',qty_on_hand:2,purchase_price:500,retail_price:1000}).id
  const sale_id=pos.checkout({client_operation_id:randomUUID(),customer_id:customer,shift_id:shift,cashier_id:user,
    items:[{product_id:product,qty:2,unit_price:1000}],payments:[{amount:2000,method:'debt'}]}).sale_id
  const initial=pos.getShiftReport(user)
  pos.adjustDebt(input(2000,1000))
  expect(pos.getShiftReport(user)?.debt_payments).toEqual(initial?.debt_payments)
  const sale_item_id=pos.getSaleForReturn(sale_id).items[0].id
  const request={client_operation_id:randomUUID(),sale_id,approved_by:user,shift_id:shift,stock_action:'return_to_stock',
    items:[{sale_item_id,product_id:product,quantity:2}]}
  expect(()=>pos.createReturn({...request,refund_method:'debt_reduction',cash_remainder:1000})).toThrow(/коригували/)
  pos.createReturn({...request,refund_method:'debt_reduction',items:[{...request.items[0],quantity:1}]})
  expect(pos.listDebtors()).toEqual([])
  for(const method of ['cash','credit','terminal']) expect(()=>pos.createReturn({...request,client_operation_id:randomUUID(),refund_method:method,
    items:[{...request.items[0],quantity:1}]})).toThrow(/коригували/)
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(50000)
})
function fixture(price=1000) {
  const shift=pos.openShift({cashier_id:user,opening_cash:50000})
  const product=new LocalCatalogRepository(db).upsertProduct({id:randomUUID(),sku:'B',name:'Фільтр',qty_on_hand:10,purchase_price:500,retail_price:1000}).id
  function issue(qty=1,cash=0) {
    const payments = [{method:'debt' as const,amount:qty*price-cash},...(cash?[{method:'cash' as const,amount:cash}]:[])]
    return pos.checkout({client_operation_id:randomUUID(),customer_id:customer,shift_id:shift,cashier_id:user,
      items:[{product_id:product,qty,unit_price:price}],payments}).sale_id
  }
  function refund(sale_id:string,refund_method:string) {
    const sale_item_id=pos.getSaleForReturn(sale_id).items[0].id
    return pos.createReturn({client_operation_id:randomUUID(),sale_id,approved_by:user,shift_id:shift,stock_action:'return_to_stock',refund_method,
      items:[{sale_item_id,product_id:product,quantity:1}]})
  }
  return {issue,refund,shift}
}

it('reads reconciled debt on demand via LAN and web after a split payment, a return and a restart',async()=>{
  const {issue,refund,shift}=fixture()
  const channel='desktop:pos:customer-history'
  expect(webRpcChannelAllowed(channel)).toBe(true)
  expect(isLanProxyChannel(channel)).toBe(true)
  for(const role of ['owner','admin','manager','cashier'])expect(isDesktopChannelAllowed(channel,role)).toBe(true)
  expect(isDesktopChannelAllowed(channel,'storekeeper')).toBe(false)
  const api=createDesktopApi({invoke:async(name,...args)=>{
    expect(name).toBe(channel)
    return customerHistory(db,tenant,String(args[0]),String(args[1]))
  }})
  const read=()=>api.pos.customerHistory(customer,'open-debt',{})
  pos.adjustDebt(input(0,5000))
  const a=issue(), b=issue(3), c=issue()
  for(const [id, number] of [[a,10],[b,11]] as const) {
    db.prepare(`INSERT INTO customer_orders(id,tenant_id,order_number,customer_id,sale_id,status,created_at,updated_at)
      VALUES(?,?,?,?,?,'completed',datetime('now'),datetime('now'))`).run(randomUUID(),tenant,number,customer,id)
  }
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'transfer',amount:1500})
  refund(b,'debt_reduction')
  db.close();open()
  const before=snapshot()
  expect(await read()).toMatchObject({customer_id:customer, balance:7500, has_more:false, data:[
    {kind:'receipt',sale_id:b,order_number:'11',sale_number:expect.any(String),issued_at:expect.any(String),amount:1500},
    {kind:'receipt',sale_id:c,order_number:null,amount:1000},
    {kind:'manual',amount:5000},
  ]})
  expect(snapshot()).toEqual(before)
  expect(()=>customerHistory(db,randomUUID(),customer,'open-debt')).toThrow()
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount:3000})
  expect(await read()).toMatchObject({balance:4500,data:[{kind:'manual',amount:4500}]})
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount:4500})
  expect(await read()).toMatchObject({balance:0,data:[]})
})

it('does not invent receipt balances from legacy payments or ambiguous correction holds',()=>{
  const {issue,shift}=fixture()
  const read=()=>customerHistory(db,tenant,customer,'open-debt').data
  issue();issue()
  pos.adjustDebt(input(2000,1500))
  expect(read()).toEqual([{kind:'unallocated',amount:1500}])
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount:1200})
  db.exec("UPDATE audit_log SET after_json=json_remove(after_json,'$.allocations','$.sale_id') WHERE action='customer.debt_paid'")
  expect(read()).toEqual([{kind:'unallocated',amount:300}])
})

it('keeps an imported opening balance separate from a later manual charge',()=>{
  db.prepare('UPDATE customers SET debt_balance=1520 WHERE id=?').run(customer)
  pos.adjustDebt(input(1520,1800))
  expect(customerHistory(db,tenant,customer,'open-debt').data).toEqual([
    {kind:'manual',amount:280},{kind:'unallocated',amount:1520}
  ])
})
it('does not refund the same payment twice after a credit to the client account',()=>{
  const {issue,refund}=fixture()
  const sale=issue(3,1000)
  pos.adjustDebt(input(2000,0))
  expect(pos.getSaleForReturn(sale).sale.refund_debt.adjusted_refund_limit).toBe(1000)
  refund(sale,'credit')
  db.close();open()
  expect(pos.getSaleForReturn(sale).sale.refund_debt.adjusted_refund_limit).toBe(0)
  for (const method of ['cash','credit','terminal']) expect(()=>refund(sale,method)).toThrow(/коригували/)
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(51000)
})
it('does not cancel a later debt on return of a corrected receipt, including clock skew',()=>{
  const {issue,refund}=fixture()
  const a=issue()
  db.prepare("UPDATE sales SET completed_at='2099-01-01T00:00:00.000Z' WHERE id=?").run(a)
  pos.adjustDebt(input(1000,0))
  const b=issue()
  expect(pos.getSaleForReturn(a).sale.refund_debt).toMatchObject({limit:0,adjusted_refund_limit:0})
  expect(()=>refund(a,'debt_reduction')).toThrow(/коригували/)
  expect(()=>refund(a,'cash')).toThrow(/коригували/)
  expect(pos.listDebtors()[0]?.debt_balance).toBe(1000)
  expect(()=>refund(b,'cash')).toThrow(/борг/)
  refund(b,'debt_reduction')
  expect(pos.listDebtors()).toEqual([])
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(50000)
})
it('allows refund of an actual later payment on the adjusted single receipt, only once',()=>{
  const {issue,refund,shift}=fixture()
  const a=issue(2)
  pos.adjustDebt(input(2000,1000))
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount:1000})
  expect(pos.getSaleForReturn(a).sale.refund_debt).toMatchObject({limit:0,adjusted_refund_limit:1000})
  refund(a,'cash')
  expect(()=>refund(a,'cash')).toThrow(/коригували/)
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(50000)
})
it('does not assign a disputed payment across several old receipts',()=>{
  const {issue,refund}=fixture()
  const a=issue(), b=issue()
  pos.adjustDebt(input(2000,1000))
  for (const id of [a,b]) {
    expect(()=>refund(id,'cash')).toThrow(/коригували/)
    expect(()=>refund(id,'debt_reduction')).toThrow(/коригували/)
  }
  expect(pos.listDebtors()[0].debt_balance).toBe(1000)
})
it('restores a correction from a bootstrap in chunks without replaying a delta or attributing the next debt to an older receipt',()=>{
  const {issue,refund}=fixture()
  const a=issue()
  pos.adjustDebt(input(1000,0))
  const b=issue()
  const copy = new LocalSyncRepository(db).listPending(100).find(o=>o.operation_type==='customer.debt_adjusted')!
  const p=copy.payload
  expect(p.debt_holds).toEqual({[a]:1000})
  const row={id:copy.operation_id,tenant_id:tenant,user_id:user,entity_id:customer,created_at:copy.created_at,
    new_value:{amount:p.amount,balance_before:p.expected_debt,balance_after:p.balance_after,reason:p.reason,debt_holds:p.debt_holds}}
  db.exec("DELETE FROM audit_log WHERE action='customer.debt_adjusted'")
  const server={tenant_id:tenant,exported_at:new Date().toISOString(),customer_debt_adjustments:[row]}
  const bootstrap = new LocalBootstrapRepository(db)
  const chunks=createPullChangeChunks(bootstrapSnapshotToPullChanges(server))
  expect(chunks.some(c=>c.customer_debt_adjustments?.length===1)).toBe(true)
  for (const chunk of chunks) bootstrap.applySyncChanges(tenant,chunk)
  bootstrap.importSnapshot(server)
  expect(history().filter(o=>o.event==='adjustment')).toHaveLength(1)
  expect(pos.listDebtors()[0].debt_balance).toBe(1000)
  expect(()=>refund(a,'cash')).toThrow(/коригували/)
  expect(()=>refund(a,'debt_reduction')).toThrow(/коригували/)
  expect(pos.getSaleForReturn(b).sale.refund_debt.limit).toBe(1000)
  expect(()=>bootstrap.importSnapshot({...server,customer_debt_adjustments:[{...row,tenant_id:randomUUID()}]})).toThrow(/історію/)
})

it('restores receipt evidence exactly once without debiting the balance again',()=>{
  const {issue,refund,shift}=fixture()
  const a=issue()
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount:1000,expected_debt:1000})
  const copy = new LocalSyncRepository(db).listPending(100).find(o=>o.operation_type==='customer.debt_paid')!
  expect(copy.payload.sale_id).toBe(a)
  const row={id:randomUUID(),tenant_id:tenant,user_id:user,entity_id:customer,created_at:copy.created_at,
    new_value:{...copy.payload,operation_id:copy.operation_id}}
  const snapshot={tenant_id:tenant,exported_at:new Date().toISOString(),customer_debt_payments:[row]}
  const bootstrap = new LocalBootstrapRepository(db)
  bootstrap.importSnapshot(snapshot)
  db.exec("DELETE FROM audit_log WHERE action='customer.debt_paid'")
  for(const chunk of createPullChangeChunks(bootstrapSnapshotToPullChanges(snapshot)))bootstrap.applySyncChanges(tenant,chunk)
  expect(history().filter(r=>r.event==='payment')).toHaveLength(1)
  bootstrap.importSnapshot(snapshot)
  expect(history().filter(r=>r.event==='payment')).toHaveLength(1)
  expect(pos.listDebtors()).toHaveLength(0)
  expect(pos.getSaleForReturn(a).sale.refund_debt.limit).toBe(0)
  refund(a,'cash')
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(50000)
})

it('keeps a single payment for multiple receipts, supports cash returns and protects later debt',()=>{
  const {issue,refund,shift}=fixture()
  const a=issue(), b=issue()
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount:2000,expected_debt:2000})
  const c=issue()
  expect(history().filter(r=>r.event==='payment')).toHaveLength(1)
  expect(history().find(r=>r.event==='payment')).toMatchObject({amount:-2000,allocations:expect.arrayContaining([expect.objectContaining({id:a,amount:1000}),expect.objectContaining({id:b,amount:1000})])})
  expect(pos.getSaleForReturn(a).sale.refund_debt.limit).toBe(0)
  expect(()=>refund(a,'debt_reduction')).toThrow()
  refund(a,'cash')
  expect(pos.listDebtors()[0].debt_balance).toBe(1000)
  expect(pos.getSaleForReturn(c).sale.refund_debt.limit).toBe(1000)
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(51000)
})

it('does not report a previous receipt as a new payment after the same balance reappears',()=>{
  const {issue,shift}=fixture()
  issue(2)
  const payment={operation_id:randomUUID(),customer_id:customer,user_id:user,shift_id:shift,method:'cash' as const,amount:1000,expected_debt:2000}
  pos.payDebt(payment)
  expect(pos.payDebt(payment).data.debt_balance).toBe(1000)
  issue()
  expect(()=>pos.payDebt(payment)).toThrow(/Попередню операцію/)
  expect(pos.listDebtors()[0].debt_balance).toBe(2000)
  expect(pos.payDebt({...payment,operation_id:randomUUID()}).data.debt_balance).toBe(1000)
  expect(history().filter(r=>r.event==='payment')).toHaveLength(2)
})

it.each([[10000,5000],[5000,10000],[12500,2500]])('keeps manual debt separate from a receipt paid in two steps (%i + %i)',(first,last)=>{
  const {issue,refund,shift}=fixture(10000)
  pos.adjustDebt(input(0,5000))
  const a=issue()
  const pay={operation_id:randomUUID(),customer_id:customer,user_id:user,shift_id:shift,method:'cash' as const,amount:first,expected_debt:15000}
  pos.payDebt(pay)
  pos.payDebt(pay)
  expect(pos.getSaleForReturn(a).sale.refund_debt.limit).toBe(Math.max(0,10000-first))
  db.close();open()
  pos.payDebt({...pay,operation_id:randomUUID(),amount:last,expected_debt:last})
  expect(pos.listDebtors()).toEqual([])
  const b=issue()
  expect(pos.getSaleForReturn(a).sale.refund_debt.limit).toBe(0)
  expect(()=>refund(a,'debt_reduction')).toThrow()
  refund(a,'cash')
  expect(pos.listDebtors()[0].debt_balance).toBe(10000)
  expect(pos.getSaleForReturn(b).sale.refund_debt.limit).toBe(10000)
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(55000)
})

it('blocks a previously settled unallocated receipt from consuming fresh debt or authorizing unproven cash',()=>{
  const {issue,refund,shift}=fixture(10000)
  pos.adjustDebt(input(0,5000))
  const a=issue()
  for (const amount of [10000,5000]) pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount})
  db.exec("UPDATE audit_log SET after_json=json_remove(after_json,'$.allocations','$.sale_id') WHERE action='customer.debt_paid'")
  db.prepare("UPDATE sales SET completed_at='2099-01-01T00:00:00.000Z' WHERE id=?").run(a)
  const b=issue()
  for (const method of ['cash','credit','debt_reduction']) expect(()=>refund(a,method)).toThrow()
  expect(pos.getSaleForReturn(b).sale.refund_debt.limit).toBe(10000)
  expect(pos.listDebtors()[0].debt_balance).toBe(10000)
  pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount:10000})
  refund(b,'cash')
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(65000)
})

it('splits each payment only once across receipts and manual debt and preserves the actual bank method',()=>{
  const {issue,refund,shift}=fixture(10000)
  pos.adjustDebt(input(0,5000))
  const a=issue(), b=issue()
  const payer={customer_id:customer,user_id:user,shift_id:shift}
  pos.payDebt({...payer,method:'card',amount:12500})
  expect(pos.getSaleForReturn(a).sale.refund_debt).toMatchObject({limit:0,bank_limit:10000,bank_method:'card'})
  expect(pos.getSaleForReturn(b).sale.refund_debt).toMatchObject({limit:7500,bank_limit:2500})
  pos.payDebt({...payer,method:'cash',amount:10000})
  expect(pos.listDebtors()[0].debt_balance).toBe(2500)
  const c=issue()
  pos.payDebt({...payer,method:'cash',amount:5000})
  expect(pos.getSaleForReturn(c).sale.refund_debt.limit).toBe(5000)
  expect(()=>refund(a,'cash')).toThrow()
  expect(pos.listDebtors()[0].debt_balance).toBe(7500)
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(65000)
})

it('refunds the paid receipt at zero balance after restoring the split payment journal',()=>{
  const {issue,refund,shift}=fixture(10000)
  pos.adjustDebt(input(0,5000))
  const a=issue()
  for(const amount of [10000,5000]) pos.payDebt({customer_id:customer,user_id:user,shift_id:shift,method:'cash',amount})
  const payments=new LocalSyncRepository(db).listPending(100).filter(o=>o.operation_type==='customer.debt_paid')
  expect(payments).toHaveLength(2)
  const snapshot={tenant_id:tenant,exported_at:new Date().toISOString(),customer_debt_payments:payments.map(o=>({
    id:randomUUID(),tenant_id:tenant,user_id:user,entity_id:customer,created_at:o.created_at,
    new_value:{...o.payload,operation_id:o.operation_id},
  }))}
  db.exec("DELETE FROM audit_log WHERE action='customer.debt_paid'")
  const bootstrap=new LocalBootstrapRepository(db)
  bootstrap.importSnapshot(snapshot)
  bootstrap.importSnapshot(snapshot)
  expect(history().filter(r=>r.event==='payment')).toHaveLength(2)
  expect(pos.listDebtors()).toHaveLength(0)
  refund(a,'cash')
  expect(pos.getExpectedCash(user)?.expected_amount).toBe(55000)
})
