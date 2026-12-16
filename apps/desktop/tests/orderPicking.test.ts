import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDesktopApi } from '../src/desktopApi'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { handOverRequest } from '../src/repositories/orders/handOverRequest'
import { readDebtTerms } from '../src/repositories/pos/debtGuard'
import { isDesktopChannelAllowed, normalizeRemoteTenantArguments } from '../src/security/desktopAuthorization'

let root: string, db: LocalDatabase, orders: LocalOrderRepository
const cashier = randomUUID(), manager = randomUUID(), customerId = randomUUID(), shift = randomUUID()
const now = new Date().toISOString()
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-picking-'))
  db = new LocalDatabase(root)
  orders = new LocalOrderRepository(db)
  db.prepare(`INSERT INTO shifts (id,tenant_id,cashier_id,status,opening_cash,opened_at,created_at,updated_at)
    VALUES (?,?,?,'open',0,?,?,?)`).run(shift,tenant,cashier,now,now,now)
  db.prepare(`INSERT INTO customers (id,tenant_id,phone,full_name,debt_balance,created_at,updated_at)
    VALUES (?,?,'0670000000','СТО Тест',0,?,?)`).run(customerId,tenant,now,now)
})
afterEach(() => {
  db.close()
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-picking-'))
    rmSync(root, { recursive:true, force:true })
})

function line(state = 'pending', source = 'warehouse', service = false, stock = 5) {
  const product = randomUUID()
  db.prepare(`INSERT INTO products (id,tenant_id,sku,name,purchase_price,retail_price,qty_on_hand,is_service,created_at,updated_at)
    VALUES (?,?,?,'Тест',200,1000,?,?,?,?)`).run(product,tenant,product,stock,Number(service),now,now)
  return { id: randomUUID(), product_id: product, item_type: service ? 'service' : 'product',
    item_status: state, source_type: source, qty: 1, name: 'Тест', sell_price: 1000, buy_price: 200 }
}
const save = (...items: unknown[]) => orders.saveOrder({
  initial_status:'new', manager_id:manager, customer_id:customerId, items, comment:'Зберегти'
})
const reserves = (id: string) => db.prepare(`SELECT id,product_id,qty FROM stock_reserves WHERE order_id=?
  AND released_at IS NULL AND deleted_at IS NULL ORDER BY product_id`).all(id)
const outbox = () => db.prepare('SELECT * FROM sync_outbox ORDER BY rowid').all()
it('cancels only the reviewed line, preserves the advance and leaves the other reservation intact',()=>{
  const first=line(), second=line()
  const order=save(first,second)
  orders.addPayment(order.id,{amount:600,method:'cash',shift_id:shift,user_id:cashier})
  const paid=orders.getOrder(order.id)
  const cancel=(version:string)=>orders.updateOrderItemStatus(order.id,first.id,'canceled',tenant,version,true)
  expect(()=>cancel(order.updated_at)).toThrow()
  expect(reserves(order.id)).toHaveLength(2)
  const next=cancel(paid.updated_at)
  expect(next).toMatchObject({total_amount:1000,total_paid:600})
  expect(reserves(order.id)).toMatchObject([{product_id:second.product_id,qty:1}])
  expect(()=>cancel(paid.updated_at)).toThrow()
  expect(orders.listPayments(order.id)).toHaveLength(1)
})
it('rolls back the cancellation if the advance exceeds the remaining amount',()=>{
  const first=line(), second=line()
  const order=save(first,second)
  orders.addPayment(order.id,{amount:1500,method:'cash',shift_id:shift,user_id:cashier})
  const paid=orders.getOrder(order.id)
  expect(()=>orders.updateOrderItemStatus(order.id,first.id,'canceled',tenant,paid.updated_at,true)).toThrow(/менша/)
  expect(orders.getOrder(order.id)).toMatchObject({total_amount:2000,total_paid:1500})
  expect(reserves(order.id)).toHaveLength(2)
})
function approval(expected_picked_at: string, amount = 1000) {
  const terms = readDebtTerms(db,tenant,customerId)
  return { customerId, amount, expected_picked_at, balance:terms.balance, limit:terms.limit ?? undefined }
}

it('keeps the older call shape and preserves the version across a remote null tenant', async () => {
  const api = createDesktopApi({ invoke: async (channel,...args) =>
    [channel,...normalizeRemoteTenantArguments(channel, JSON.parse(JSON.stringify(args)))] }).orders
  const channel = 'desktop:orders:update-item-status'
  expect(await api.updateItemStatus('o','i','ordered')).toEqual([channel,'o','i','ordered',undefined])
  expect(await api.updateItemStatus('o','i','arrived',undefined,now)).toEqual([channel,'o','i','arrived',undefined,now])
  expect(await api.setPickupCell('o','A',now)).toEqual(['desktop:orders:set-pickup-cell','o','A',now])
  const snapshot = { order_id:'o',expected_updated_at:now }
  expect(await api.bulkArrival(['i'])).toEqual(['desktop:orders:bulk-arrival',['i'],undefined])
  expect(await api.bulkArrival(['i'],undefined,snapshot)).toEqual(['desktop:orders:bulk-arrival',['i'],undefined,snapshot])
  for (const role of ['owner','admin','cashier','manager','storekeeper','sto_viewer','tire_worker'])
    expect(isDesktopChannelAllowed('desktop:orders:set-pickup-cell', role)).toBe(isDesktopChannelAllowed(channel, role))
})

it('picks with a version, keeps the existing shelf reserve, and stores the cell without rewriting lines or money', () => {
  const goods = line(), service = line('pending','warehouse',true,0), canceled = line('canceled')
  const initial = save(goods,service,canceled)
  const prior = reserves(initial.id)
  expect(prior).toHaveLength(1)
  expect(() => orders.setPickupCell(initial.id,'А',initial.updated_at)).toThrow(/Зберіть/)
  expect(() => orders.updateOrderItemStatus(initial.id,service.id,'arrived',undefined,initial.updated_at)).toThrow(/збірки/)
  const next = orders.updateOrderItemStatus(initial.id,goods.id,'arrived',undefined,initial.updated_at)
  expect(next.updated_at).not.toBe(initial.updated_at)
  const events = outbox()
  expect(() => orders.updateOrderItemStatus(initial.id,goods.id,'pending',undefined,initial.updated_at)).toThrow(/змінилося/)
  expect(orders.updateOrderItemStatus(initial.id,goods.id,'arrived',undefined,next.updated_at)).toEqual(next)
  expect(() => orders.setPickupCell(next.id,'А',initial.updated_at)).toThrow(/змінилося/)
  for (const invalid of ['', ' ', 'a'.repeat(51), 'A\nБ'])
    expect(() => orders.setPickupCell(next.id,invalid,next.updated_at)).toThrow(/комірку/)
  expect(outbox()).toEqual(events)
  const paid = orders.addPayment(next.id,{ method:'cash', amount:500, shift_id:shift, user_id:cashier }).order
  expect(() => orders.setPickupCell(next.id,'А',next.updated_at)).toThrow(/змінилося/)
  const before = db.prepare('SELECT * FROM customer_order_items ORDER BY rowid').all()
  const saved = orders.setPickupCell(next.id,' А-3 ',paid.updated_at)
  expect(saved).toMatchObject({ manager_id:manager, status:'ready', pickup_cell:'А-3', total_paid:500, total_amount:2000, comment:'Зберегти', items:paid.items })
  expect(orders.countOrders({ statuses:['ready'], picking:true })).toBe(0)
  expect(db.prepare('SELECT * FROM customer_order_items ORDER BY rowid').all()).toEqual(before)
  expect(reserves(saved.id)).toEqual(prior)
  const sent = outbox()
  expect(sent.at(-1)).toMatchObject({ operation_type:'order.updated', payload_json:JSON.stringify(saved) })
  expect(orders.setPickupCell(saved.id,'А-3',saved.updated_at)).toEqual(saved)
  expect(outbox()).toEqual(sent)
  expect(handOverRequest(orders,manager,saved.id,undefined,approval(saved.updated_at,1500)).data.debt_amount).toBe(1500)
  expect(reserves(saved.id)).toEqual([])
})

it('refuses missing links, draft and short stock, protecting existing reservations and outbox', () => {
  const goods = line(), missing = { ...line(), product_id:null }, short = line('ordered','supplier',false,0)
  const order = save(goods,short,missing)
  const draft = orders.saveOrder({ items:[line('arrived')] })
  const before = outbox(), held = reserves(order.id)
  expect(() => orders.updateOrderItemStatus(draft.id,draft.items[0].id,'pending',undefined,draft.updated_at)).toThrow(/оформлене/)
  expect(() => orders.setPickupCell(draft.id,'Б',draft.updated_at)).toThrow(/оформлене/)
  expect(() => orders.updateOrderItemStatus(order.id,missing.id,'arrived',undefined,order.updated_at)).toThrow(/картки/)
  expect(() => orders.updateOrderItemStatus(order.id,short.id,'arrived',undefined,order.updated_at)).toThrow()
  expect(reserves(order.id)).toEqual(held)
  expect(orders.getOrder(order.id)).toEqual(order)
  expect(outbox()).toEqual(before)
})

it('rolls back the cell or arrival together with the queue and keeps the notification status', () => {
  const line1 = line('ordered','supplier'), initial = save(line1)
  const fail = () => db.prepare(`CREATE TEMP TRIGGER reject_event BEFORE INSERT ON sync_outbox
    WHEN NEW.aggregate_type='customer_order' BEGIN SELECT RAISE(ABORT,'queue offline'); END`).run()
  const resume = () => db.prepare('DROP TRIGGER reject_event').run()
  fail()
  const pick = () => orders.updateOrderItemStatus(initial.id,line1.id,'arrived',undefined,initial.updated_at)
  expect(pick).toThrow(/queue offline/)
  expect(orders.getOrder(initial.id)).toEqual(initial)
  expect(reserves(initial.id)).toEqual([])
  resume()
  pick()
  const called = orders.updateOrderStatus(initial.id,'called')
  const held = reserves(called.id), before = outbox()
  fail()
  const cell = () => orders.setPickupCell(called.id,'В-4',called.updated_at)
  expect(cell).toThrow(/queue offline/)
  expect(orders.getOrder(called.id)).toEqual(called)
  expect(reserves(called.id)).toEqual(held)
  expect(outbox()).toEqual(before)
  resume()
  expect(cell()).toMatchObject({ status:'called', pickup_cell:'В-4' })
})

it('keeps the other line reserved after a supplier arrival is undone for a repeated product', () => {
  const shelf = line(), supply = { ...shelf, id:randomUUID(), source_type:'supplier', item_status:'ordered' }
  const initial = save(shelf, supply)
  const arrived = orders.updateOrderItemStatus(initial.id,supply.id,'arrived',undefined,initial.updated_at)
  expect(reserves(initial.id)).toEqual([expect.objectContaining({qty:2})])
  const waiting = orders.updateOrderItemStatus(initial.id,supply.id,'ordered',undefined,arrived.updated_at)
  expect(reserves(initial.id)).toEqual([expect.objectContaining({product_id:shelf.product_id,qty:1})])
  expect(waiting.status).toBe('ordered')
  expect(() => orders.setPickupCell(initial.id,'Б-3',waiting.updated_at)).toThrow(/Зберіть/)
  expect(db.prepare('SELECT qty_on_hand FROM products WHERE id=?').get(shelf.product_id)).toEqual({qty_on_hand:5})
})

it('allows reversible supplier arrival without a card, but neither a cell nor issue until linked', () => {
  const supply = { ...line('ordered','supplier'), product_id:null }
  const initial = save(supply)
  const received = orders.updateOrderItemStatus(initial.id,supply.id,'arrived',undefined,initial.updated_at)
  expect(received.items[0]).toMatchObject({ item_status:'arrived', can_undo_arrival:true, product_id:null })
  expect(orders.listOrders({})[0].items[0].can_undo_arrival).toBe(true)
  expect(() => orders.setPickupCell(initial.id,'Б',received.updated_at)).toThrow(/карток/)
  expect(() => handOverRequest(orders,manager,initial.id,undefined,approval(received.updated_at))).toThrow(/карток/)
  expect(() => orders.updateOrderItemStatus(initial.id,supply.id,'ordered')).toThrow(/Чекаємо/)
  expect(() => orders.updateOrderItemStatus(initial.id,supply.id,'ordered',undefined,initial.updated_at)).toThrow(/змінилося/)
  const waiting = orders.updateOrderItemStatus(initial.id,supply.id,'ordered',undefined,received.updated_at)
  expect(waiting).toMatchObject({ status:'ordered', items:[{ item_status:'ordered', product_id:null }] })
  expect(reserves(initial.id)).toEqual([])
  expect(db.prepare('SELECT id FROM sales').all()).toEqual([])
})

it('marks only ordered supplier goods together, then undoes one with no change to stock, paid amount or cashier', () => {
  const first = line('ordered','supplier'), second = { ...line('ordered','supplier'),product_id:null }
  const shelf = line(), service = line('ordered','supplier',true), pending = line('pending','supplier')
  const foreign = line('ordered','supplier')
  save(foreign)
  const initial = save(first,second,shelf,service,pending)
  const snapshot = { order_id:initial.id,expected_updated_at:initial.updated_at }
  const before = outbox()
  for (const bad of [shelf,service,pending,foreign])
    expect(() => orders.bulkArrival([first.id,bad.id],undefined,snapshot)).toThrow(/Звірте/)
  expect(() => orders.updateOrderItemStatus(initial.id,pending.id,'arrived',undefined,initial.updated_at)).toThrow(/замовлено/)
  expect(outbox()).toEqual(before)
  expect(orders.bulkArrival([first.id,second.id],undefined,snapshot)).toEqual({updated:2})
  const arrived = orders.getOrder(initial.id)
  expect(arrived.items.map((i:any) => i.item_status)).toEqual(['arrived','arrived','pending','ordered','pending'])
  expect(arrived.items[0].can_undo_arrival).toBe(true)
  expect(arrived.items[1].can_undo_arrival).toBe(true)
  expect(() => orders.bulkArrival([first.id,second.id],undefined,snapshot)).toThrow(/змінилося/)
  const paid = orders.addPayment(initial.id,{method:'cash',amount:500,user_id:cashier,shift_id:shift}).order
  const ledger = () => ['order_payments','sales','shifts','cash_operations','inventory_movements','products']
    .map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all())
  const money = ledger()
  const waiting = orders.updateOrderItemStatus(initial.id,first.id,'ordered',undefined,paid.updated_at)
  expect(waiting.items[0].item_status).toBe('ordered')
  expect(waiting.items[1]).toMatchObject({item_status:'arrived',can_undo_arrival:true})
  expect(waiting.total_paid).toBe(500)
  expect(reserves(initial.id)).toEqual([expect.objectContaining({ product_id:shelf.product_id,qty:1 })])
  expect(ledger()).toEqual(money)
})

it('rolls back the whole supplier confirmation including the manual receipt on a shortage', () => {
  const first = line('ordered','supplier'), short = line('ordered','supplier',false,0)
  const initial = save(first,short)
  const before = outbox()
  expect(() => orders.bulkArrival([first.id,short.id],undefined,{ order_id:initial.id,expected_updated_at:initial.updated_at })).toThrow()
  expect(orders.getOrder(initial.id)).toEqual(initial)
  expect(db.prepare("SELECT key FROM app_meta WHERE key LIKE 'order-manual-arrival:%'").all()).toEqual([])
  expect(reserves(initial.id)).toEqual([])
  expect(outbox()).toEqual(before)
})

it('receives twenty distinct products in one revision with just twenty reserve records', () => {
  const supply = Array.from({length:20}, () => line('ordered','supplier'))
  const initial = save(...supply), ids = supply.map(i => i.id)
  const snapshot = { order_id:initial.id, expected_updated_at:initial.updated_at }
  expect(() => orders.bulkArrival([...ids,ids[0]],undefined,snapshot)).toThrow(/Звірте/)
  expect(orders.bulkArrival(ids,undefined,snapshot)).toEqual({updated:20})
  const arrived = orders.getOrder(initial.id)
  expect(arrived.status).toBe('ready')
  expect(db.prepare('SELECT COUNT(*) n FROM stock_reserves WHERE order_id=?').get(initial.id)).toEqual({n:20})
  expect(db.prepare('SELECT DISTINCT updated_at FROM customer_order_items WHERE order_id=?').all(initial.id))
    .toEqual([{ updated_at:arrived.updated_at }])
  expect(db.prepare("SELECT COUNT(*) n FROM sync_outbox WHERE operation_type='order.item_status_updated'").get()).toEqual({n:20})
  expect(outbox().at(-1)).toMatchObject({operation_type:'order.items_arrived',payload_json:JSON.stringify({item_ids:ids})})
})

it('protects both historical and invoice-based arrivals even if a previous manual mark existed', () => {
  const supply = line('ordered','supplier'), historic = line('arrived','supplier')
  const initial = save(supply,historic)
  const manual = orders.updateOrderItemStatus(initial.id,supply.id,'arrived',undefined,initial.updated_at)
  orders.updateOrderItemStatus(initial.id,supply.id,'ordered',undefined,manual.updated_at)
  const invoice = randomUUID()
  db.prepare("INSERT INTO supply_invoices(id,tenant_id,status,created_at,updated_at) VALUES(?,?,'posted',?,?)")
    .run(invoice,tenant,now,now)
  db.prepare('INSERT INTO supply_invoice_items(id,tenant_id,invoice_id,product_id,qty,created_at,updated_at) VALUES(?,?,?,?,1,?,?)')
    .run(randomUUID(),tenant,invoice,supply.product_id,now,now)
  expect(orders.applyInvoiceArrival(invoice).orders).toHaveLength(1)
  const received = orders.getOrder(initial.id)
  const prior = reserves(initial.id), sent = outbox()
  for (const item of received.items) {
    expect(item).toMatchObject({ item_status:'arrived', can_undo_arrival:false })
    for (const next of ['pending','ordered']) {
      expect(() => orders.updateOrderItemStatus(initial.id,item.id,next,undefined,received.updated_at)).toThrow(/накладною/)
      expect(() => orders.updateOrderItemStatus(initial.id,item.id,next)).toThrow(/накладною/)
    }
  }
  expect(reserves(initial.id)).toEqual(prior)
  expect(outbox()).toEqual(sent)
  expect(orders.applyInvoiceArrival(invoice).already_applied).toBe(true)
  expect(db.prepare('SELECT status FROM supply_invoices WHERE id=?').get(invoice)).toEqual({ status:'posted' })
})

it.each(['canceled','handed','returned'])('does not revive a %s line, including legacy item commands', state => {
  const goods = line(), order = save(goods)
  db.prepare('UPDATE customer_order_items SET item_status=? WHERE id=?').run(state,goods.id)
  const before = outbox()
  for (const version of [undefined,order.updated_at])
    expect(() => orders.updateOrderItemStatus(order.id,goods.id,'arrived',undefined,version)).toThrow()
  expect(() => orders.setPickupCell(order.id,'Б',order.updated_at)).toThrow()
  expect(() => handOverRequest(orders,manager,order.id,undefined,approval(order.updated_at))).toThrow()
  expect(orders.getOrder(order.id).items[0].item_status).toBe(state)
  expect(outbox()).toEqual(before)
})

it('checks actual picking on both issue routes, rejects another revision and issues only once', () => {
  const goods = line(), initial = save(goods)
  const paid = orders.addPayment(initial.id,{ method:'cash', amount:1000, shift_id:shift, user_id:cashier }).order
  const complete = (version:string) => orders.completeOrder(paid.id,{ user_id:cashier, shift_id:shift, expected_picked_at:version })
  const issue = (version:string) => handOverRequest(orders,manager,paid.id,undefined,approval(version,0))
  for (const route of [complete,issue]) expect(() => route(paid.updated_at)).toThrow(/Зберіть/)
  const picked = orders.updateOrderItemStatus(paid.id,goods.id,'arrived',undefined,paid.updated_at)
  for (const route of [complete,issue]) expect(() => route(paid.updated_at)).toThrow(/змінилося/)
  expect(db.prepare('SELECT id FROM sales').all()).toEqual([])
  const receipt = complete(picked.updated_at)
  expect(complete(picked.updated_at)).toEqual(receipt)
  expect(db.prepare('SELECT id FROM sales').all()).toEqual([{id:receipt.data.sale_id}])
  expect(() => orders.updateOrderItemStatus(paid.id,goods.id,'pending',undefined,picked.updated_at)).toThrow()
  expect(() => orders.setPickupCell(paid.id,'Б',picked.updated_at)).toThrow()
})

it('persists partial phone outcomes independently and requests a new call for newly arrived items', () => {
  const parts = [line('ordered','supplier'),line('ordered','supplier'),line('ordered','supplier'),line('ordered','supplier')]
  const initial = save(...parts)
  const change = (id:string, v:string) => orders.updateOrderItemStatus(initial.id,id,'arrived',tenant,v)
  const call = (outcome:string,v?:string) => orders.updateOrderStatus(initial.id,outcome,tenant,v)
  expect(()=>call('partial_called',initial.updated_at)).toThrow(/часткове/)
  const first = change(parts[0].id,initial.updated_at)
  const held = reserves(initial.id), prior = outbox()
  expect(()=>call('partial_called')).toThrow(/змінилося/)
  expect(()=>call('partial_called',initial.updated_at)).toThrow(/змінилося/)
  expect(()=>call('called',first.updated_at)).toThrow(/Не всі/)
  const missed = call('partial_no_answer',first.updated_at)
  expect(missed).toMatchObject({status:first.status,items:first.items,partial_contact:'no_answer'})
  expect(call('partial_no_answer',missed.updated_at)).toEqual(missed)
  expect(()=>call('partial_called',first.updated_at)).toThrow(/змінилося/)
  const called = call('partial_called',missed.updated_at)
  expect(called.partial_contact).toBe('called')
  expect(reserves(initial.id)).toEqual(held)
  expect(outbox()).toEqual(prior)
  db.close()
  db=new LocalDatabase(root)
  orders=new LocalOrderRepository(db)
  expect(orders.listOrders()).toMatchObject([{id:initial.id,partial_contact:'called'}])
  const stored=orders.setPickupCell(initial.id,'B1',called.updated_at)
  expect(stored.partial_contact).toBe('called')
  const second = change(parts[1].id,stored.updated_at)
  expect(second.partial_contact).toBe('changed')
  const third = change(parts[2].id,second.updated_at)
  const notified = call('partial_called',third.updated_at)
  const ready=change(parts[3].id,notified.updated_at)
  expect(ready).toMatchObject({status:'ready',partial_contact:'changed',pickup_cell:'B1'})
  expect(()=>call('partial_called',ready.updated_at)).toThrow(/часткове/)
  const done=call('called',ready.updated_at)
  expect(done.status).toBe('called')
  expect(done.partial_contact).toBeUndefined()
})

it('forgets the partial phone call when the customer changes, even when switched back', () => {
  const first=line('ordered','supplier')
  const order=save(first,line('ordered','supplier'))
  const one=orders.updateOrderItemStatus(order.id,first.id,'arrived',tenant,order.updated_at)
  const called=orders.updateOrderStatus(order.id,'partial_called',tenant,one.updated_at)
  const unlinked=orders.saveOrder({customer_id:null,items:called.items,expected_updated_at:called.updated_at},order.id)
  expect(unlinked.partial_contact).toBeUndefined()
  const linked=orders.saveOrder({customer_id:customerId,items:unlinked.items,expected_updated_at:unlinked.updated_at},order.id)
  expect(linked.partial_contact).toBeUndefined()
})

it('counts a picked warehouse line and forgets a handwritten phone number when changed',()=>{
  const first=line(),second=line(),items=[first,second,line('ordered','supplier')]
  const guest={draft_contact:{name:'Тест',phone:'0000000000'}}
  const order=orders.saveOrder({items,initial_status:'new',vehicle_info:guest})
  const call=(version:string)=>orders.updateOrderStatus(order.id,'partial_called',tenant,version)
  expect(()=>call(order.updated_at)).toThrow(/часткове/)
  const picked=orders.updateOrderItemStatus(order.id,first.id,'arrived',tenant,order.updated_at)
  const called=call(picked.updated_at)
  const both=orders.updateOrderItemStatus(order.id,second.id,'arrived',tenant,called.updated_at)
  expect(both).toMatchObject({partial_contact:'changed',partial_contact_at:called.updated_at})
  const again=call(both.updated_at)
  const saveContact=(v:string,vehicle_info:unknown)=>orders.saveOrder({expected_updated_at:v,items:again.items,vehicle_info},order.id)
  const changed=saveContact(again.updated_at,{draft_contact:{name:'Тест',phone:'0000000001'}})
  expect(changed.partial_contact).toBeUndefined()
  expect(saveContact(changed.updated_at,guest).partial_contact).toBeUndefined()
})

it('accepts the first physically picked item, without changing readiness, and searches for the cell', () => {
  const first = line(), waiting = line('ordered','supplier')
  const order = save(first, waiting)
  const picked = orders.updateOrderItemStatus(order.id, first.id, 'arrived', tenant, order.updated_at)
  const hold = reserves(order.id)
  const stored = orders.setPickupCell(order.id,' К-17 ',picked.updated_at)
  expect(stored).toMatchObject({pickup_cell:'К-17',status:picked.status,items:picked.items})
  expect(stored.status).not.toBe('ready')
  expect(reserves(order.id)).toEqual(hold)
  expect(() => orders.setPickupCell(order.id, 'К-18', picked.updated_at)).toThrow(/змінилося/)
  expect(orders.listOrders({search:'к-17 тест'})).toMatchObject([{id:order.id}])
  expect(orders.listReadyOrders({search:'к-17'})).toMatchObject([{id:order.id}])
  expect(orders.listOrders({search:'К-18'})).toEqual([])
  expect(orders.countOrders({statuses:[stored.status],picking:true})).toBe(1)
})

it('permits only selected picked lines on partial issue and leaves the reserved remainder for later', () => {
  const shelf = line(), supply = line('ordered','supplier'), order = save(shelf,supply)
  const picked = orders.updateOrderItemStatus(order.id,supply.id,'arrived',undefined,order.updated_at)
  expect(reserves(order.id)).toHaveLength(2)
  const request = { action:'preview' as const, updated_at:picked.updated_at, expected_picked_at:picked.updated_at, shift_id:shift }
  expect(() => orders.partialIssue(order.id,cashier,{ ...request, lines:[{ id:shelf.id, qty:1 }] })).toThrow(/Зберіть/)
  expect(() => handOverRequest(orders,manager,order.id,[shelf.id],approval(picked.updated_at))).toThrow(/Зберіть/)
  expect(() => handOverRequest(orders,manager,order.id,[supply.id],approval(order.updated_at))).toThrow(/змінилося/)
  const preview = { ...request, lines:[{ id:supply.id, qty:1 }] }
  const { plan } = orders.partialIssue(order.id,cashier,preview)
  const issue = { ...preview, action:'issue' as const, operation_id:randomUUID(), token:plan.token, method:'cash' as const, amount:1000 }
  const result = orders.partialIssue(order.id,cashier,issue)
  expect(orders.partialIssue(order.id,cashier,issue)).toEqual(result)
  expect(reserves(result.receipt!.rest_order_id!)).toEqual([expect.objectContaining({ product_id:shelf.product_id,qty:1 })])
  expect(orders.getOrder(result.receipt!.rest_order_id!).items[0]).toMatchObject({id:shelf.id,item_status:'pending'})
})
