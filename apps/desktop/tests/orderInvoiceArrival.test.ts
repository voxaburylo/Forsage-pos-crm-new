import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { LanCopyStore } from '../src/lan/copyStore'
import { COPY_TABLES, exportCopyPage } from '../src/lan/copyTables'

/** Етап 10 плану (22.11.2026): проведена накладна відмічає «прибуло» в замовленнях і дає список «кому подзвонити». */
describe('posted invoice marks waiting order items as arrived', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository, orders: LocalOrderRepository
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-arrival-'))
    db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db); orders = new LocalOrderRepository(db)
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-arrival-')) rmSync(root, { recursive: true, force: true }) })
  const now = () => new Date().toISOString()
  // Проведена накладна вже збільшила залишок — у тесті ставимо його одразу.
  const product = (id: string, sku: string, name: string, qty = 10) => catalog.upsertProduct({ id, sku, name, qty_on_hand: qty })
  const customer = (id: string, name: string, phone: string) => db.prepare('INSERT INTO customers(id,tenant_id,full_name,phone,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id, DEFAULT_TENANT_ID, name, phone, now(), now())
  const invoice = (id: string, status: string, rows: Array<[string, number]>) => {
    db.prepare('INSERT INTO supply_invoices(id,tenant_id,status,created_at,updated_at) VALUES(?,?,?,?,?)').run(id, DEFAULT_TENANT_ID, status, now(), now())
    rows.forEach(([productId, qty], index) => db.prepare('INSERT INTO supply_invoice_items(id,tenant_id,invoice_id,product_id,qty,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run(`${id}-${index}`, DEFAULT_TENANT_ID, id, productId, qty, now(), now()))
  }
  let serial = 0
  const order = (customerId: string | null, items: Array<Record<string, unknown>>) => orders.saveOrder({
    customer_id: customerId, initial_status: 'ordered', comment: 'Замовлення ' + ++serial,
    items: items.map(item => ({ qty: 1, sell_price: 10000, source_type: 'supplier', item_status: 'pending', ...item })),
  })
  const statuses = (orderId: string) => orders.getOrder(orderId).items.map((item: { item_status: string }) => item.item_status)

  it('keeps the replacement supplier on disk and ignores an invoice from the old one',()=>{
    for(const id of ['omega','technics']) db.prepare('INSERT INTO suppliers(id,tenant_id,name,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,DEFAULT_TENANT_ID,id,now(),now())
    product('filter','W6789','Фільтр')
    const original = order(null,[{name:'Фільтр',sku:'W6789',supplier_id:'omega',item_status:'ordered'}])
    orders.saveOrder({expected_updated_at:original.updated_at,items:[{...original.items[0],supplier_id:'technics'}]},original.id)
    db.close()
    db=new LocalDatabase(root)
    orders=new LocalOrderRepository(db)
    expect(orders.getOrder(original.id).items[0].supplier_id).toBe('technics')
    expect(orders.listPendingItems('omega')).toHaveLength(0)
    expect(orders.listPendingItems('technics')).toHaveLength(1)
    for (const supplier of ['omega','technics']) {
      invoice(supplier,'posted',[['filter',1]])
      db.prepare('UPDATE supply_invoices SET supplier_id=? WHERE id=?').run(supplier,supplier)
      orders.applyInvoiceArrival(supplier)
      expect(statuses(original.id)).toEqual([supplier==='omega'?'ordered':'arrived'])
    }
  })

  it('matches by exact article, links the card, and returns who to call', () => {
    product('p-ball', 'CB0269', 'Опора шарова CTR CB0269'); product('p-other', 'ZZ-900', 'Інший товар')
    customer('c-1', 'Іван', '+380501112233')
    const waiting = order('c-1', [{ name: 'Шарова опора', sku: 'cb 0269', qty: 2 }, { name: 'Сайлентблок', sku: 'GV0164' }])
    invoice('inv-1', 'posted', [['p-ball', 2], ['p-other', 5]])
    const result = orders.applyInvoiceArrival('inv-1')
    expect(result.already_applied).toBe(false)
    expect(result.orders).toEqual([{ updated_at:expect.any(String), order_id: waiting.id, order_number: waiting.order_number, customer_name: 'Іван', customer_phone: '+380501112233',
      items: [{ name: 'Шарова опора', qty: 2 }], complete: false }])
    expect(statuses(waiting.id)).toEqual(['arrived', 'pending'])
    expect(orders.getOrder(waiting.id).items[0].product_id).toBe('p-ball')
    expect(result.shortages).toEqual([])
  })

  it('marks an order ready when everything arrived and matches a cross number too', () => {
    product('p-filter', 'W712/83', 'Фільтр масляний MANN W712/83')
    catalog.changeCrossNumbers('p-filter', { add: ['WL7125'] })
    const waiting = order(null, [{ name: 'Фільтр масляний', sku: 'WL-7125' }])
    invoice('inv-2', 'posted', [['p-filter', 1]])
    const result = orders.applyInvoiceArrival('inv-2')
    expect(result.orders[0]).toMatchObject({ complete: true, customer_name: null, customer_phone: null })
    expect(orders.getOrder(waiting.id).status).toBe('ready')
  })

  it('serves orders in their queue and reports the one that did not get enough', () => {
    product('p-pad', 'GDB1550', 'Колодки гальмівні TRW GDB1550')
    const first = order(null, [{ name: 'Колодки', sku: 'GDB1550', qty: 2 }])
    const second = order(null, [{ name: 'Колодки', sku: 'GDB1550', qty: 2 }])
    invoice('inv-3', 'posted', [['p-pad', 3]])
    const result = orders.applyInvoiceArrival('inv-3')
    expect(result.orders.map(row => row.order_id)).toEqual([first.id])
    expect(result.shortages).toEqual([{ order_number: second.order_number, name: 'Колодки', needed: 2, available: 1 }])
    expect(statuses(second.id)).toEqual(['pending'])
  })

  it('changes nothing on a repeat for the same invoice', () => {
    product('p-ball', 'CB0269', 'Опора шарова CTR CB0269')
    order(null, [{ name: 'Шарова', sku: 'CB0269' }])
    invoice('inv-4', 'posted', [['p-ball', 1]])
    const first = orders.applyInvoiceArrival('inv-4')
    const later = order(null, [{ name: 'Шарова', sku: 'CB0269' }])
    const again = orders.applyInvoiceArrival('inv-4')
    expect(again).toEqual({ ...first, already_applied: true })
    expect(statuses(later.id)).toEqual(['pending'])
  })

  it('never guesses: no article, a short article, a similar name, or an article shared by two received cards stay waiting', () => {
    product('p-a', 'AB12', 'Товар AB12'); product('p-b', 'XX-100', 'Опора шарова ліва'); product('p-c', 'XX-200', 'Опора шарова права')
    catalog.changeCrossNumbers('p-b', { add: ['SHARED77'] }); catalog.changeCrossNumbers('p-c', { add: ['SHARED77'] })
    const waiting = order(null, [{ name: 'Опора шарова ліва' }, { name: 'Товар', sku: 'AB1' }, { name: 'Опора', sku: 'SHARED77' }, { name: 'Послуга', sku: 'XX-100', item_type: 'service' }])
    invoice('inv-5', 'posted', [['p-a', 1], ['p-b', 1], ['p-c', 1]])
    const result = orders.applyInvoiceArrival('inv-5')
    expect(result.orders).toEqual([])
    expect(statuses(waiting.id)).toEqual(['pending', 'pending', 'pending', 'pending'])
  })

  it('keeps the item waiting when the stock cannot be reserved (it was sold into minus before)', () => {
    product('p-minus', 'MIN-0001', 'Товар у мінусі', 0)
    const waiting = order(null, [{ name: 'Товар', sku: 'MIN-0001' }])
    invoice('inv-7', 'posted', [['p-minus', 1]])
    const result = orders.applyInvoiceArrival('inv-7')
    expect(result.orders).toEqual([])
    expect(result.shortages).toEqual([{ order_number: waiting.order_number, name: 'Товар', needed: 1, available: 0 }])
    expect(statuses(waiting.id)).toEqual(['pending'])
    expect(orders.getOrder(waiting.id).items[0].product_id).toBeNull()
  })

  it('refuses a draft, an unknown invoice and skips closed or cancelled orders', () => {
    product('p-ball', 'CB0269', 'Опора шарова CTR CB0269')
    invoice('inv-draft', 'draft', [['p-ball', 1]])
    expect(() => orders.applyInvoiceArrival('inv-draft')).toThrow('лише після проведення')
    expect(() => orders.applyInvoiceArrival('missing')).toThrow('не знайдено')
    expect(() => orders.applyInvoiceArrival("x' OR 1=1")).toThrow('Некоректна накладна')
    const archived = orders.saveOrder({ initial_status: 'archived', items: [{ name: 'Шарова', sku: 'CB0269', qty: 1, sell_price: 100, source_type: 'supplier', item_status: 'pending' }] })
    invoice('inv-6', 'posted', [['p-ball', 1]])
    expect(orders.applyInvoiceArrival('inv-6').orders).toEqual([])
    expect(statuses(archived.id)).toEqual(['pending'])
  })

  it('keeps a partly arrived notebook order «ordered» while its other lines still wait at the supplier', () => {
    product('p-ball', 'CB0269', 'Опора шарова CTR CB0269')
    const waiting = orders.saveOrder({ initial_status: 'ordered', comment: 'Часткове', items: [
      { name: 'Шарова', sku: 'CB0269', qty: 1, sell_price: 10000, source_type: 'supplier', item_status: 'ordered' },
      { name: 'Втулка', sku: '17006', qty: 2, sell_price: 5000, source_type: 'supplier', item_status: 'ordered' }] })
    invoice('inv-8', 'posted', [['p-ball', 1]])
    expect(orders.applyInvoiceArrival('inv-8').orders[0]).toMatchObject({ complete: false })
    expect(orders.getOrder(waiting.id).status).toBe('ordered')
    expect(statuses(waiting.id)).toEqual(['arrived', 'ordered'])
  })

  it.each(['part',null])('a posted partial quantity allows storage but not readiness or a partial issue (%s)',productId=>{
    product('part','FLT-50','Фільтр',5)
    const active=order(null,[{name:'Фільтр',sku:'FLT-50',product_id:productId,item_status:'ordered',qty:2}])
    invoice('first','posted',[['part',1]])
    orders.applyInvoiceArrival('first')
    expect(()=>orders.setPickupCell(active.id,'s-17',active.updated_at)).toThrow(/змінилося/)
    const stored=orders.setPickupCell(active.id,'s-17',orders.getOrder(active.id).updated_at)
    expect(stored).toMatchObject({status:'ordered',pickup_cell:'s-17',
      items:[{item_status:'ordered',qty:2,partial_received_qty:1}]})
    expect(orders.listOrders({search:'S-17'})).toMatchObject([{id:active.id,items:[{partial_received_qty:1}]}])
    expect(db.prepare('SELECT 1 FROM stock_reserves WHERE order_id=?').all(active.id)).toEqual([])
    db.prepare("UPDATE supply_invoices SET deleted_at=? WHERE id='first'").run(now())
    expect(orders.getOrder(active.id).items[0].partial_received_qty).toBeUndefined()
    expect(()=>orders.setPickupCell(active.id,'s-21',stored.updated_at)).toThrow(/Зберіть/)
  })

  it('keeps the partial quantity, cell and call date on the manager copy and requires a new call on further receipts',()=>{
    product('part','FLT-50','Фільтр',5)
    customer('c','Тест','0000000000')
    const active=order('c',[{name:'Фільтр',sku:'FLT-50',item_status:'ordered',qty:4}])
    const receive=(id:string,pieces:number)=>{
      invoice(id,'posted',[['part',pieces]])
      orders.applyInvoiceArrival(id)
      return orders.getOrder(active.id)
    }
    const call=(at:string)=>orders.updateOrderStatus(active.id,'partial_called',DEFAULT_TENANT_ID,at)
    const first=receive('first',2)
    const called=call(first.updated_at)
    const edited=orders.saveOrder({expected_updated_at:called.updated_at,comment:'Після 17',
      items:[{...called.items[0],sell_price:12000}]},active.id)
    expect(edited).toMatchObject({partial_contact:'called',partial_contact_at:called.updated_at})
    const second=receive('second',1)
    expect(second).toMatchObject({partial_contact:'changed',partial_contact_at:called.updated_at,items:[{partial_received_qty:3}]})
    expect(()=>call(edited.updated_at)).toThrow(/змінилося/)
    const next=call(second.updated_at)
    const stored=orders.setPickupCell(active.id,'К-17',next.updated_at)
    expect(stored).toMatchObject({status:'ordered',partial_contact:'called',partial_contact_at:next.updated_at})
    const copy=new LanCopyStore(path.join(root,'replica'))
    try {
      const refresh=(withOrders=true)=>{
        const pages=COPY_TABLES.filter(t=>t.group==='orders')
          .map(spec=>exportCopyPage(db,DEFAULT_TENANT_ID,{table:spec.table},{withOrders}))
        expect(JSON.stringify(pages)).not.toContain('order-arrival-part:')
        copy.replaceGroup('orders',pages,now())
        return copy.orders().getOrder(active.id)
      }
      const expected={pickup_cell:'К-17',partial_contact:'called',partial_contact_at:next.updated_at,
        items:[{qty:4,item_status:'ordered',partial_received_qty:3}]}
      expect(refresh()).toMatchObject(expected)
      expect(copy.orders().listOrders({search:'к-17'})).toMatchObject([expected])
      expect(receive('last',1)).toMatchObject({status:'ready',partial_contact:'changed'})
      const ready=refresh()
      expect(ready).toMatchObject({pickup_cell:'К-17',partial_contact:'changed',partial_contact_at:next.updated_at})
      expect(ready.items[0].partial_received_qty).toBeUndefined()
      expect(refresh(false)).toBeNull()
    } finally {copy.close()}
  })

  it('reserves two separate receipts for the placed order, skipping drafts and warehouse rows',()=>{
    product('part','FLT-50','Фільтр',5)
    const item={name:'Фільтр',sku:'FLT-50',product_id:'part',source_type:'supplier',item_status:'ordered',qty:1,sell_price:1000}
    const draft=orders.saveOrder({items:[item]})
    const shelf=orders.saveOrder({initial_status:'new',items:[{...item,source_type:'warehouse',item_status:'pending'}]})
    const active=order(null,[{...item,qty:2}])
    for (const id of ['split-a','split-b']) invoice(id,'posted',[['part',1]])
    expect(orders.applyInvoiceArrival('split-a').shortages[0].available).toBe(1)
    expect(orders.applyInvoiceArrival('split-a').already_applied).toBe(true)
    expect(statuses(active.id)).toEqual(['ordered'])
    expect(orders.applyInvoiceArrival('split-b').orders.map(o=>o.order_id)).toEqual([active.id])
    expect(statuses(active.id)).toEqual(['arrived'])
    expect(statuses(draft.id)).toEqual(['ordered'])
    expect(statuses(shelf.id)).toEqual(['pending'])
  })
  it.each(['part',null])('retains a split delivery across comment and price edits for product %s',productId=>{
    product('part','FLT-50','Фільтр',5)
    const active=order(null,[{name:'Фільтр',sku:'FLT-50',product_id:productId,item_status:'ordered',qty:2}])
    invoice('split-a','posted',[['part',1]])
    orders.applyInvoiceArrival('split-a')
    const noted=orders.saveOrder({expected_updated_at:orders.getOrder(active.id).updated_at,comment:'Після 17',items:active.items},active.id)
    orders.saveOrder({expected_updated_at:noted.updated_at,items:[{...noted.items[0],sell_price:12000}]},active.id)
    expect(statuses(active.id)).toEqual(['ordered'])
    db.close()
    db=new LocalDatabase(root)
    orders=new LocalOrderRepository(db)
    invoice('split-b','posted',[['part',1]])
    expect(orders.applyInvoiceArrival('split-b').orders[0]?.complete).toBe(true)
    expect(statuses(active.id)).toEqual(['arrived'])
    expect(orders.applyInvoiceArrival('split-b').already_applied).toBe(true)
  })

  it.each([{supplier_id:'technics'}, {qty:3}, {sku:'FLT-51'}, {product_id:'other'}])(
    'does not carry old quantities onto a changed supply line %j',change=>{
      for(const id of ['omega','technics']) db.prepare('INSERT INTO suppliers(id,tenant_id,name,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,DEFAULT_TENANT_ID,id,now(),now())
      product('part','FLT-50','Фільтр',5)
      product('other','FLT-51','Фільтр 2',5)
      const active=order(null,[{name:'Фільтр',sku:'FLT-50',product_id:'part',supplier_id:'omega',item_status:'ordered',qty:2}])
      invoice('first','posted',[['part',1]])
      orders.applyInvoiceArrival('first')
      const changed=orders.saveOrder({expected_updated_at:orders.getOrder(active.id).updated_at,items:[{...active.items[0],...change}]},active.id)
      const item=changed.items[0]
      invoice('second','posted',[[item.product_id,item.qty-1]])
      expect(orders.applyInvoiceArrival('second').shortages[0].available).toBe(item.qty-1)
      expect(statuses(active.id)).toEqual(['ordered'])
      invoice('third','posted',[[item.product_id,1]])
      expect(orders.applyInvoiceArrival('third').orders[0].complete).toBe(true)
    })

})
