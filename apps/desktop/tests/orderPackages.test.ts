import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDesktopApi } from '../src/desktopApi'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { reviewReceiving } from '../src/repositories/receivingReview'
import { LocalSyncRepository } from '../src/repositories/syncRepository'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { normalizeRemoteTenantArguments, isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'

let root: string, db: LocalDatabase, orders: LocalOrderRepository
const customer = randomUUID(), user = randomUUID(), shift = randomUUID(), now = new Date().toISOString()
const actor = { user_id: user, shift_id: shift }
const payment = { ...actor, amount: 10000, method: 'transfer' as const, issue_after_payment: true }

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-packages-'))
  db = new LocalDatabase(root)
  orders = new LocalOrderRepository(db)
  db.prepare(`INSERT INTO shifts (id,tenant_id,cashier_id,status,opening_cash,opened_at,created_at,updated_at)
    VALUES (?,?,?,'open',0,?,?,?)`).run(shift, tenant, user, now, now, now)
  db.prepare(`INSERT INTO customers(id,tenant_id,phone,full_name,debt_balance,deposit_balance,bonus_balance,created_at,updated_at)
    VALUES (?,?,'0000000000','Тест',5000,20000,20000,?,?)`).run(customer, tenant, now, now)
})
afterEach(() => {
  db.close()
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-packages-'))
    rmSync(root, { recursive: true, force: true })
})

function product(stock = 2) {
  const id = randomUUID()
  db.prepare(`INSERT INTO products(id,tenant_id,sku,name,purchase_price,retail_price,qty_on_hand,created_at,updated_at)
    VALUES (?,?,?,'Фільтр',5000,10000,?,?,?)`).run(id, tenant, id, stock, now, now)
  return id
}

const line = (product_id: string | null, status = 'arrived') => ({
  id: randomUUID(), name: 'Фільтр', sku: 'F-1', product_id, source_type: 'supplier',
  item_status: status, sell_price: 10000, buy_price: 5000, qty: 1,
})
const save = (...items: unknown[]) => orders.saveOrder({ customer_id: customer, manager_id: user, initial_status: 'new', items })

const pending = (sku='F-100',qty=1) => ({...line(null,'ordered'),sku,qty})
const stock = () => db.prepare('SELECT qty_on_hand FROM products ORDER BY rowid').all().map(row=>row.qty_on_hand)
const moves = () => db.prepare("SELECT qty_delta FROM inventory_movements WHERE source_type LIKE 'order_arrival%' ORDER BY rowid").all().map(row=>row.qty_delta)
const reserved = () => db.prepare('SELECT qty FROM stock_reserves WHERE released_at IS NULL AND deleted_at IS NULL ORDER BY rowid').all().map(row=>row.qty)
const change = (order:{id:string;updated_at:string},item:{id:string},status='arrived',allowed=true) =>
  orders.updateOrderItemStatus(order.id,item.id,status,tenant,order.updated_at,allowed)
const cardLink = (order:{updated_at:string},id:string) => ({ expected_updated_at:order.updated_at, product_id:id, expected_product_updated_at:now })
function posted(pid:string) {
  const id=randomUUID(), at=new Date(Date.now()+1000).toISOString()
  db.prepare("INSERT INTO supply_invoices(id,tenant_id,status,created_at,updated_at) VALUES(?,?,'posted',?,?)").run(id,tenant,at,at)
  db.prepare('INSERT INTO supply_invoice_items(id,tenant_id,invoice_id,product_id,qty,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
    .run(randomUUID(),tenant,id,pid,2,at,at)
  return id
}

it('receives, reserves, stores, charges and issues one order exactly once', () => {
  const item=pending('AB-200',2), order=save(item)
  expect(() => change(order,item,'arrived',false)).toThrow(/право/)
  expect(stock()).toEqual([])
  const ready=change(order,item)
  expect(ready.items[0].product_id).toBeTruthy()
  expect(stock()).toEqual([2])
  expect(moves()).toEqual([2])
  expect(reserved()).toEqual([2])
  expect(() => change(order,item)).toThrow(/змінилося/)
  expect(change(ready,item).updated_at).toBe(ready.updated_at)
  const packed=orders.setPickupCell(order.id,'А-3',ready.updated_at)
  const pay={...payment,amount:20000,payment_id:randomUUID(),expected_picked_at:packed.updated_at}
  const paid=orders.addPayment(order.id,pay).order
  const issue={...actor,expected_picked_at:paid.updated_at}
  const sale=orders.completeOrder(order.id,issue)
  expect(orders.completeOrder(order.id,issue)).toEqual(sale)
  expect(orders.addPayment(order.id,pay).data.id).toBe(pay.payment_id)
  expect(orders.listPayments(order.id)).toHaveLength(1)
  expect(stock()).toEqual([0])
  expect(moves()).toEqual([2])
  expect(reserved()).toEqual([])
})

it('accepts two rows together on one card, leaves the third waiting and sends the product links', () => {
  const a=pending(),b=pending('F-100',2),c=pending('F-200'),order=save(a,b,c)
  const snapshot={order_id:order.id,expected_updated_at:order.updated_at}
  const bulk=()=>orders.bulkArrival([a.id,b.id],tenant,snapshot,true)
  expect(bulk()).toEqual({updated:2})
  expect(()=>bulk()).toThrow(/змінилося/)
  expect(stock()).toEqual([3])
  expect(reserved()).toEqual([3])
  const row=db.prepare("SELECT payload_json FROM sync_outbox WHERE operation_type='order.updated' ORDER BY rowid DESC LIMIT 1").get()
  const saved=JSON.parse(String(row?.payload_json))
  expect(saved.items.filter((i:{ product_id:string })=>i.product_id)).toHaveLength(2)
  expect(()=>orders.addPayment(order.id,payment)).toThrow(/не всі позиції/i)
  expect(orders.listPayments(order.id)).toHaveLength(0)
  const request={updated_at:saved.updated_at,shift_id:shift,lines:[{id:a.id,qty:1},{id:b.id,qty:2}]}
  const {token}=orders.partialIssue(order.id,user,{...request,action:'preview'}).plan
  const issued=orders.partialIssue(order.id,user,{...request,action:'issue',token,operation_id:randomUUID(),amount:30000,method:'cash'})
  expect(orders.getOrder(issued.receipt!.rest_order_id!).items).toMatchObject([{id:c.id,product_id:null}])
  expect(stock()).toEqual([0])
})

it('undoes only the confirmed quantity, preserving stock, original prices and a deposit', () => {
  const pid=product(3), item={...pending(),product_id:pid,buy_price:4900,sell_price:8500},order=save(item)
  const paid=orders.addPayment(order.id,{...actor,method:'cash',amount:2000}).order
  const ready=change(paid,item)
  expect(stock()).toEqual([4])
  expect(()=>change(ready,item,'ordered',false)).toThrow(/право/)
  const undo=change(ready,item,'ordered')
  expect(stock()).toEqual([3])
  expect(reserved()).toEqual([])
  expect(change(undo,item)).toMatchObject({total_paid:2000,total_amount:8500})
  expect(moves()).toEqual([1,-1,1])
  expect(db.prepare('SELECT retail_price,purchase_price FROM products').get()).toEqual({retail_price:10000,purchase_price:5000})
})

it('repairs a legacy paid package without an article, rolls back on retries and keeps the transfer', () => {
  const item={...line(null),qty:2,sku:null,name:'Шина зимова 195/65 R15'}
  const order=save(item)
  const paid=orders.addPayment(order.id,{...payment,issue_after_payment:false,amount:20000}).order
  const ledger=orders.listPayments(order.id)
  const ready=orders.confirmPackages(order.id,paid.updated_at)
  expect(()=>orders.confirmPackages(order.id,paid.updated_at)).toThrow(/змінилося/)
  expect(()=>orders.confirmPackages(order.id,ready.updated_at)).toThrow(/Немає/)
  expect(reserved()).toEqual([2])
  db.close()
  db=new LocalDatabase(root)
  orders=new LocalOrderRepository(db)
  orders.completeOrder(order.id,actor)
  expect(orders.listPayments(order.id)).toEqual(ledger)
  expect(stock()).toEqual([0])
  expect(moves()).toEqual([2])
})

it('rolls back the whole package on a posted invoice and allows linking existing stock', () => {
  const pid=product(), a={...line(null),sku:'OTHER-1'}, b={...line(null),sku:pid}
  const order=save(a,b)
  posted(pid)
  expect(()=>orders.confirmPackages(order.id,order.updated_at)).toThrow(/накладна/)
  expect(moves()).toEqual([])
  expect(stock()).toEqual([2])
  expect(reserved()).toEqual([])
  const {order:linked}=orders.linkProduct(order.id,b.id,cardLink(order,pid))
  orders.confirmPackages(order.id,linked.updated_at)
  expect(stock()).toEqual([2,1])
  expect(moves()).toEqual([1])
  expect(reserved()).toEqual([1,1])
})

it('does not add a second arrival when stock was linked or an invoice was posted', () => {
  const pid=product(), a=pending(), order=save(a)
  expect(()=>orders.linkProduct(order.id,a.id,{...cardLink(order,pid),expected_product_updated_at:'old'})).toThrow(/змінилася/)
  const {order:linked}=orders.linkProduct(order.id,a.id,cardLink(order,pid))
  change(linked,a)
  const b={...pending(pid),product_id:pid}, next=save(b)
  posted(pid)
  const ready=change(next,b)
  expect(()=>change(ready,b,'ordered')).toThrow(/накладною/)
  expect(stock()).toEqual([2])
  expect(moves()).toEqual([])
  expect(reserved()).toEqual([1,1])
})

it('requires consent to wait, forbids invented stock after consent and respects rights', () => {
  const item=line(null),order=save(item)
  const input={expected_updated_at:order.updated_at,create:true}
  expect(()=>orders.linkProduct(order.id,item.id,input)).toThrow(/прав/)
  expect(()=>orders.linkProduct(order.id,item.id,input,tenant,true)).toThrow(/очікування/)
  expect(stock()).toEqual([])
  const linked=orders.linkProduct(order.id,item.id,{...input,allow_waiting:true},tenant,true)
  expect(linked.awaiting_invoice).toBe(true)
  expect(()=>change(linked.order,item)).toThrow(/Недостатньо/)
  expect(stock()).toEqual([0])
  expect(reserved()).toEqual([])
})

it('warns when posting the package again, requires a matching confirmation and ignores undone receipts', () => {
  const item=pending(), ready=change(save(item),item)
  const invoice={id:randomUUID(),total:5000,paid_amount:0}
  const review=(token?:string)=>reviewReceiving(db,tenant,invoice,[{product_id:ready.items[0].product_id,qty:1,purchase_price:5000}],token)
  expect(()=>review()).toThrow(/RECEIVING_REPEAT:.*Приїхало/)
  let token=''
  try { review() } catch(e) { token=(e as Error).message.split(':')[1] }
  expect(token).toHaveLength(64)
  expect(()=>review(token)).not.toThrow()
  invoice.total++
  expect(()=>review(token)).toThrow(/Приїхало/)
  change(ready,item,'ordered')
  expect(()=>review()).not.toThrow()
})

it('keeps the original linked card when another invoice matches only the article', () => {
  const linked=product(0), other=product(2)
  const item={...pending(other),product_id:linked}, order=save(item)
  const invoice=posted(other)
  expect(orders.applyInvoiceArrival(invoice).orders).toEqual([])
  expect(orders.getOrder(order.id).items[0]).toMatchObject({product_id:linked,item_status:'ordered'})
})

it('does not add stock after the existing link moves to a remainder order',()=>{
  const pid=product(1),a=pending('NEW-1'),b=pending('OLD-2'), order=save(a,b)
  const linked=orders.linkProduct(order.id,b.id,cardLink(order,pid)).order
  const ready=change(linked,a)
  const request={updated_at:ready.updated_at,shift_id:shift,lines:[{id:a.id,qty:1}]}
  const {token}=orders.partialIssue(order.id,user,{...request,action:'preview'}).plan
  const result=orders.partialIssue(order.id,user,{...request,action:'issue',token,operation_id:randomUUID(),amount:10000,method:'cash'})
  const rest=orders.getOrder(result.receipt!.rest_order_id!)
  change(rest,b)
  expect(stock()).toEqual([1,0])
  expect(reserved()).toEqual([1])
  expect(moves()).toEqual([1])
})

it('keeps the second piece in reserve after giving out the first and never posts it twice',()=>{
  const item=pending('PAIR-1',2),ready=change(save(item),item)
  const request={updated_at:ready.updated_at,shift_id:shift,lines:[{id:item.id,qty:1}]}
  const {token}=orders.partialIssue(ready.id,user,{...request,action:'preview'}).plan
  const result=orders.partialIssue(ready.id,user,{...request,action:'issue',token,operation_id:randomUUID(),amount:10000,method:'cash'})
  const rest=orders.getOrder(result.receipt!.rest_order_id!)
  expect(rest.items[0]).toMatchObject({product_id:ready.items[0].product_id,qty:1,item_status:'arrived'})
  expect(reserved()).toEqual([1])
  expect(stock()).toEqual([1])
  const waiting=orders.saveOrder({...rest,items:[{...rest.items[0],item_status:'ordered'}]},rest.id)
  const arrived=change(waiting,rest.items[0])
  expect(moves()).toEqual([2])
  expect(stock()).toEqual([1])
  orders.addPayment(rest.id,{...payment,expected_picked_at:arrived.updated_at})
  orders.completeOrder(rest.id,actor)
  expect(stock()).toEqual([0])
  expect(reserved()).toEqual([])
})

it('keeps a signed catalog copy deliverable even after offline restart and a failed reserve',()=>{
  const item=pending(), order=save(item)
  const ready=change(order,item)
  const pid=ready.items[0].product_id
  change(change(ready,item,'ordered'),item)
  db.close()
  db=new LocalDatabase(root)
  const sync=new LocalSyncRepository(db,()=> 'test-signature')
  const failed=db.prepare("UPDATE sync_outbox SET status='failed',next_attempt_at=? WHERE operation_type='reserve.created'")
    .run(new Date(Date.now()+86400000).toISOString())
  expect(Number(failed.changes)).toBeGreaterThan(0)
  const copy=sync.listPending(100).find(op=>op.operation_type==='product.upsert' && op.aggregate_id===pid)
  expect(copy?.payload).toMatchObject({qty_on_hand:1,local_balance_snapshot:{products:[{id:pid,qty_on_hand:1}],signature:'test-signature'}})
})

it('refuses to replace a received package or remove another customer’s reserve',()=>{
  const item=pending(), ready=change(save(item),item)
  const pid=ready.items[0].product_id
  expect(()=>orders.saveOrder({...ready,items:[{...ready.items[0],qty:2}]},ready.id)).toThrow(/приймання/)
  const other=save(pending('NEXT-2'))
  expect(()=>orders.linkProduct(other.id,other.items[0].id,cardLink(other,pid))).toThrow(/змінилася/)
  db.prepare("UPDATE stock_reserves SET order_id=? WHERE order_id=?").run(other.id,ready.id)
  expect(()=>change(ready,item,'ordered')).toThrow(/залишок/i)
  expect(reserved()).toEqual([1])
  expect(stock()).toEqual([1])
})

it('passes the original version and line through the remote manager and shop bridges',async()=>{
  const api=createDesktopApi({invoke:async(channel,...args)=>
    [channel,...normalizeRemoteTenantArguments(channel,JSON.parse(JSON.stringify(args)))]}).orders
  const confirm='desktop:orders:confirm-packages',link='desktop:orders:link-product'
  for(const channel of [confirm,link]) {
    expect(webRpcChannelAllowed(channel)).toBe(true)
    expect(isDesktopChannelAllowed(channel,'manager')).toBe(true)
  }
  expect(await api.confirmPackages('o',now)).toEqual([confirm,'o',now])
  expect(await api.linkProduct('o','i',{expected_updated_at:now})).toEqual([link,'o','i',{expected_updated_at:now}])
})
