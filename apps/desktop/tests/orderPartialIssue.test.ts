import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { LanCopyStore } from '../src/lan/copyStore'
import { COPY_TABLES, exportCopyPage } from '../src/lan/copyTables'
import { isDesktopChannelAllowed, isManagerSaleChannel } from '../src/security/desktopAuthorization'
import { isManagerDepositChannel } from '../src/security/desktopAuthorization'

describe('cashier partial issue', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository
  let pos: LocalPosRepository
  let cashierId = ''
  let managerId = ''
  let shiftId = ''
  let customerId = ''

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-order-handover-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
    pos = new LocalPosRepository(db)
    cashierId = randomUUID(); managerId = randomUUID(); shiftId = randomUUID(); customerId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO shifts (id, tenant_id, cashier_id, status, opening_cash, opened_at, created_at, updated_at)
      VALUES (?, ?, ?, 'open', 0, ?, ?, ?)`).run(shiftId, DEFAULT_TENANT_ID, cashierId, now, now, now)
    db.prepare(`INSERT INTO customers (id, tenant_id, phone, full_name, debt_balance, created_at, updated_at)
      VALUES (?, ?, '0670000000', 'СТО Тест', 5000, ?, ?)`).run(customerId, DEFAULT_TENANT_ID, now, now)
  })

  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-order-handover-')) rmSync(root, { recursive: true, force: true })
  })

  function product(qty = 10) {
    const id = randomUUID(), now = new Date().toISOString()
    db.prepare(`INSERT INTO products (id, tenant_id, sku, name, purchase_price, retail_price, qty_on_hand, created_at, updated_at)
      VALUES (?, ?, ?, 'Фільтр', 200, 1000, ?, ?, ?)`).run(id, DEFAULT_TENANT_ID, 'F-' + id.slice(0, 6), qty, now, now)
    return id
  }


  function scenario(prices = [30000, 40000, 50000, 80000], qty = 1, discount = 0, arrived = 3, coreDeposit = 0) {
    const ids = prices.map(() => randomUUID())
    const row = orders.saveOrder({ manager_id: managerId, customer_id: customerId, initial_status:'new',
      items: prices.map((price,i) => ({id:ids[i], product_id:product(), name:'Фільтр '+i, source_type:'supplier',
        sell_price:price, buy_price:200, core_deposit_amount:coreDeposit, qty, item_status:i < arrived ? 'arrived' : 'ordered'})) })
    // У нових бланках знижка вже в ціні рядків. Загальна знижка зберігається в раніше оформлених замовленнях.
    if (discount) db.prepare('UPDATE customer_orders SET discount_amount=? WHERE id=?').run(discount,row.id)
    return { id:row.id as string, ids }
  }
  it('preserves the agreed price and advance on replacement, blocks reassignment and editing after issue', () => {
    const { id } = scenario([50000], 1, 1000, 0)
    const before = orders.getOrder(id)
    orders.addPayment(id, { amount: 20000, method: 'cash', user_id: cashierId, shift_id: shiftId })
    const paid = orders.getOrder(id)
    const replacement = product()
    const item = { ...paid.items[0], product_id: replacement, buy_price: 32000 }
    const edit = { expected_updated_at: paid.updated_at, customer_id: customerId, items: [item] }
    for (const to of [null, randomUUID()]) {
      expect(() => orders.saveOrder({ ...edit, customer_id: to }, id)).toThrow(/прибрати клієнта/)
    }
    expect(() => orders.saveOrder({ ...edit, expected_updated_at: before.updated_at }, id)).toThrow(/вже змінено/)
    expect(() => orders.saveOrder({ ...edit, items: [{ ...item, sell_price: 20000 }] }, id)).toThrow(/менша за/)
    const saved = orders.saveOrder(edit, id)
    expect(saved).toMatchObject({ customer_id: customerId, total_paid: 20000, discount_amount: 1000,
      items: [{ product_id: replacement, buy_price: 32000, sell_price: 50000 }] })
    orders.updateOrderItemStatus(id, item.id, 'arrived')
    orders.addPayment(id, { amount: 29000, method: 'card', user_id: cashierId, shift_id: shiftId })
    orders.completeOrder(id, { user_id: cashierId, shift_id: shiftId })
    expect(() => orders.saveOrder({ items: before.items }, id)).toThrow(/не можна редагувати/)
    expect(orders.listPayments(id)).toHaveLength(2)
    expect(orders.getOrder(id)).toMatchObject({ total_paid: 49000, status: 'completed' })
  })
  it('serializes manager and cashier payments even when both small advances would fit', () => {
    const { id } = scenario([100000])
    const ownShift = pos.openShift({ cashier_id: managerId, opening_cash: 0 })
    const snapshot = { customer_id: customerId, updated_at: orders.getOrder(id).updated_at, due: 100000, paid: 0 }
    const payment = { payment_id: randomUUID(), user_id: managerId, shift_id: ownShift,
      amount: 10000, method: 'cash' as const, expected_order: snapshot }
    expect(() => orders.addPayment(id, { ...payment, shift_id: shiftId })).toThrow(/змін/)
    expect(() => orders.addPayment(id, { ...payment, expected_order: { ...snapshot, customer_id: randomUUID() } })).toThrow(/змінилися/)
    orders.addPayment(id, payment)
    expect(orders.addPayment(id, payment).order.total_paid).toBe(10000)
    expect(() => orders.addPayment(id, { ...payment, user_id: cashierId, shift_id: shiftId,
      payment_id: randomUUID(), amount: 20000, confirm_repeat: true })).toThrow(/змінилися/)
    expect(orders.listPayments(id)).toHaveLength(1)
    expect(orders.getOrder(id).total_paid).toBe(10000)
  })

  it('rejects a second repayment from a stale customer balance but permits replay of the first', () => {
    const ownShift = pos.openShift({ cashier_id: managerId, opening_cash: 0 })
    const body = { operation_id: randomUUID(), customer_id: customerId, user_id: managerId,
      amount: 1000, expected_debt: 5000, method: 'cash' as const, shift_id: ownShift }
    pos.payDebt(body)
    pos.payDebt(body)
    expect(() => pos.payDebt({ ...body, operation_id: randomUUID(), user_id: cashierId, shift_id: shiftId })).toThrow(/змінився/)
    expect(pos.getCustomer(customerId).debt_balance).toBe(4000)
  })

  function preview(id:string, ids:string[], qty=1) {
    const input = { updated_at: orders.getOrder(id).updated_at, shift_id:shiftId, lines:ids.map(id => ({id,qty})) }
    const {plan} = orders.partialIssue(id,cashierId,{...input,action:'preview'})
    return {plan, submit: { ...input, token:plan.token, operation_id:randomUUID(), action:'issue' as const, method:'cash' as const, amount:plan.due }}
  }
  const balance = () => db.prepare('SELECT debt_balance, deposit_balance FROM customers WHERE id=?').get(customerId)
  function receivedPart(received=3,linked=true) {
    const productId=product(received), line=randomUUID(),invoice=randomUUID(), stamp=new Date().toISOString()
    const sku=(db.prepare('SELECT sku FROM products WHERE id=?').get(productId) as {sku:string}).sku
    const {id}=orders.saveOrder({manager_id:managerId,customer_id:customerId,initial_status:'ordered',
      vehicle_info:{cars:[{key:'van',car:'Trafic',item_ids:[line]}]},
      items:[{id:line,product_id:linked?productId:null,sku,name:'Свічка',source_type:'supplier',
        qty:4,item_status:'ordered',sell_price:36500,buy_price:200}]})
    db.prepare("INSERT INTO supply_invoices(id,tenant_id,status,created_at,updated_at) VALUES(?,?,'posted',?,?)")
      .run(invoice,DEFAULT_TENANT_ID,stamp,stamp)
    db.prepare('INSERT INTO supply_invoice_items(id,tenant_id,invoice_id,product_id,qty,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),DEFAULT_TENANT_ID,invoice,productId,received,stamp,stamp)
    orders.applyInvoiceArrival(invoice)
    const request=(order=id,item=line,qty=received,confirmed=received)=>{
      const updated_at=orders.getOrder(order).updated_at
      return {updated_at,expected_picked_at:updated_at,shift_id:shiftId,action:'preview' as const,
        lines:[{id:item,qty,verified_received:confirmed}]}
    }
    const payment=(input:ReturnType<typeof request>)=>{
      const {plan}=orders.partialIssue(id,cashierId,input)
      return {...input,action:'issue' as const,token:plan.token,method:'cash' as const,amount:plan.due,operation_id:randomUUID()}
    }
    return {id,line,invoice,productId,request,payment}
  }

  it('issues precisely three received units, applies one advance and replays the same receipt after restart',()=>{
    const {id,invoice,productId,request,payment}=receivedPart()
    orders.addPayment(id,{user_id:cashierId,amount:20000,shift_id:shiftId,method:'cash'})
    orders.setPickupCell(id,'Б-32',orders.getOrder(id).updated_at)
    const pay=payment(request())
    expect(pay.amount).toBe(89500)
    const saved=orders.partialIssue(id,cashierId,pay)
    expect(saved.plan).toMatchObject({total:109500,rest:36500,due:89500,surplus:0})
    reopen()
    expect(orders.partialIssue(id,cashierId,pay)).toEqual(saved)
    const rest=orders.getOrder(saved.receipt!.rest_order_id!)
    expect(rest).toMatchObject({pickup_cell:null,total_paid:0,items:[{qty:1,item_status:'ordered',product_id:productId}]})
    expect(rest.vehicle_info.cars[0].item_ids).toContain(rest.items[0].id)
    expect(rest.items[0].partial_received_qty).toBeUndefined()
    expect(orders.applyInvoiceArrival(invoice).already_applied).toBe(true)
    expect(orders.getOrder(rest.id).items[0].item_status).toBe('ordered')
    expect(orders.listPayments(id)).toHaveLength(2)
    expect(db.prepare('SELECT qty_on_hand AS qty FROM products WHERE id=?').get(productId)).toEqual({qty:0})
    expect(db.prepare('SELECT qty FROM sale_items WHERE product_id=?').all(productId)).toEqual([{qty:3}])
    expect(db.prepare("SELECT source_type,qty_delta FROM inventory_movements WHERE product_id=?").all(productId)).toHaveLength(1)
    expect(()=>orders.partialIssue(rest.id,cashierId,request(rest.id,rest.items[0].id,1,1))).toThrow()
  })

  it('carries unissued units from the same posted receipt through a second split and apportions discounts',()=>{
    const {id,request,payment}=receivedPart()
    db.prepare('UPDATE customer_orders SET discount_amount=1001 WHERE id=?').run(id)
    orders.setPickupCell(id,'А-11',orders.getOrder(id).updated_at)
    const first=orders.partialIssue(id,cashierId,payment(request(id,undefined,1)))
    expect(first.plan).toMatchObject({discount:250,restDiscount:751})
    const rest=orders.getOrder(first.receipt!.rest_order_id!)
    expect(rest).toMatchObject({pickup_cell:'А-11',items:[{qty:3,partial_received_qty:2}]})
    const req=request(rest.id,rest.items[0].id,2,2)
    const {plan}=orders.partialIssue(rest.id,cashierId,req)
    expect(plan).toMatchObject({discount:501,restDiscount:250})
    const second=orders.partialIssue(rest.id,cashierId,{...req,action:'issue',operation_id:randomUUID(),
      amount:0,on_debt:true,token:plan.token,method:'cash'})
    expect(second.receipt?.debt_amount).toBe(72499)
    expect(orders.getOrder(second.receipt!.rest_order_id!).items[0].partial_received_qty).toBeUndefined()
  })

  it('blocks unverified, excessive, stale or canceled receipts without taking money',()=>{
    const {id,line,invoice,request,payment}=receivedPart()
    const pay=payment(request())
    expect(()=>preview(id,[line],3)).toThrow()
    expect(()=>orders.partialIssue(id,cashierId,request(id,line,4))).toThrow()
    expect(()=>orders.partialIssue(id,cashierId,request(id,line,1,1))).toThrow()
    expect(()=>orders.updateOrderItemStatus(id,line,'arrived',DEFAULT_TENANT_ID,pay.updated_at,true)).toThrow(/частина/)
    db.prepare("UPDATE supply_invoices SET status='cancelled' WHERE id=?").run(invoice)
    expect(()=>orders.partialIssue(id,cashierId,pay)).toThrow()
    expect(orders.listPayments(id)).toHaveLength(0)
    expect(orders.getOrder(id).items).toMatchObject([{item_status:'ordered',qty:4}])
  })

  it('checks available stock even with negative sales enabled and rolls back a failed sale',()=>{
    const {id,productId,request,payment}=receivedPart()
    const pay=payment(request())
    db.prepare("INSERT OR REPLACE INTO app_meta(key,value_json,updated_at) VALUES('shop_settings',?,?)")
      .run(JSON.stringify({allow_negative_qty:true}),new Date().toISOString())
    db.prepare('UPDATE products SET qty_on_hand=1 WHERE id=?').run(productId)
    expect(()=>orders.partialIssue(id,cashierId,pay)).toThrow()
    db.prepare('UPDATE products SET qty_on_hand=3 WHERE id=?').run(productId)
    db.prepare("CREATE TRIGGER test_reject_sale BEFORE INSERT ON sales BEGIN SELECT RAISE(ABORT,'reject sale'); END").run()
    expect(()=>orders.partialIssue(id,cashierId,pay)).toThrow(/reject sale/)
    expect(orders.listPayments(id)).toHaveLength(0)
    expect(orders.getOrder(id).items).toMatchObject([{qty:4,partial_received_qty:3}])
    expect(orders.listReadyOrders({customer_id:customerId})).toHaveLength(1)
  })

  it('requires the linked card on a SKU-only receipt, preserves quantity after linking',()=>{
    const {id,line,productId,request,payment}=receivedPart(3,false)
    expect(()=>payment(request())).toThrow()
    const link=(item:string)=>orders.linkProduct(id,line,{expected_updated_at:orders.getOrder(id).updated_at,product_id:item,
      expected_product_updated_at:(db.prepare('SELECT updated_at FROM products WHERE id=?').get(item) as {updated_at:string}).updated_at})
    expect(()=>link(product())).toThrow(/не збігається/)
    link(productId)
    expect(orders.getOrder(id).items[0].partial_received_qty).toBe(3)
    expect(payment(request()).amount).toBe(109500)
  })
  function reopen() {
    db.close()
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
    pos = new LocalPosRepository(db)
  }
  it('keeps both directions across multiple splits, restart and manager replica without trusting comments', () => {
    const {id,ids}=scenario()
    db.prepare('UPDATE customer_orders SET pickup_cell=? WHERE id=?').run('K-7',id)
    const first=orders.partialIssue(id,cashierId,preview(id,ids.slice(0,1)).submit).receipt!
    const middle=first.rest_order_id!
    expect(orders.getOrder(middle).pickup_cell).toBe('K-7')
    const second=orders.partialIssue(middle,cashierId,preview(middle,ids.slice(1,3)).submit).receipt!
    const last=second.rest_order_id!
    db.prepare('UPDATE customer_orders SET comment=? WHERE id IN (?,?)').run('Залишок замовлення №000',middle,last)
    reopen()
    expect(orders.getOrder(id).split_rest).toMatchObject({id:middle,order_number:first.rest_order_number,status:'completed'})
    expect(orders.getOrder(middle)).toMatchObject({split_origin:{id},split_rest:{id:last,order_number:second.rest_order_number}})
    expect(orders.getOrder(last)).toMatchObject({pickup_cell:null,split_origin:{id:middle}})
    const copy=new LanCopyStore(path.join(root,'replica'))
    try {
      const copyGroup=(withOrders:boolean)=>COPY_TABLES.filter(t=>t.group==='orders')
        .map(spec=>exportCopyPage(db,DEFAULT_TENANT_ID,{table:spec.table},{withOrders}))
      const pages=copyGroup(true)
      expect(JSON.stringify(pages)).not.toContain('fingerprint')
      copy.replaceGroup('orders',pages,new Date().toISOString())
      expect(copy.orders().getOrder(middle)).toMatchObject({split_origin:{id},split_rest:{id:last}})
      copy.replaceGroup('orders',copyGroup(false),new Date().toISOString())
      expect(copy.orders().getOrder(middle)).toBeNull()
    } finally {copy.close()}
    // Older cash registers only kept the successful receipt.
    db.prepare("DELETE FROM app_meta WHERE key GLOB 'order-rest:*' OR key GLOB 'order-origin:*'").run()
    reopen()
    expect(orders.getOrder(middle)).toMatchObject({split_origin:{id},split_rest:{id:last}})
    db.prepare('UPDATE customer_orders SET customer_id=NULL WHERE id=?').run(last)
    expect(orders.getOrder(middle).split_rest).toBeUndefined()
    expect(orders.getOrder(last).split_origin).toBeUndefined()
    db.prepare('UPDATE customer_orders SET deleted_at=? WHERE id=?').run(new Date().toISOString(),id)
    expect(orders.getOrder(middle).split_origin).toBeUndefined()
  })

  function stock(ids: string[]) {
    const query = db.prepare(`SELECT p.qty_on_hand, COALESCE(SUM(r.qty),0) AS reserved
      FROM customer_order_items i JOIN products p ON p.id=i.product_id
      LEFT JOIN stock_reserves r ON r.product_id=p.id AND r.deleted_at IS NULL AND r.released_at IS NULL
      WHERE i.id=? GROUP BY p.id`)
    return ids.map(id => query.get(id))
  }
  const handed = { qty_on_hand: 9, reserved: 0 }
  const ready = { qty_on_hand: 10, reserved: 1 }
  it.each([
    { advance: 20000, card: 99399, debt: 0 },
    { advance: 20000, card: 50000, debt: 49399 },
    { advance: 0, card: 0, debt: 119399 },
  ])('issues three of four ready parts once after restart ($advance advance, $card card, $debt debt)', ({ advance, card, debt }) => {
    const { id, ids } = scenario(undefined, 1, 1001, 4)
    expect(stock(ids)).toEqual([ready, ready, ready, ready])
    if (advance) orders.addPayment(id, { amount: advance, method: 'cash', user_id: cashierId, shift_id: shiftId })
    const { plan, submit } = preview(id, ids.slice(0, 3))
    expect(plan).toMatchObject({ total: 119399, discount: 601, paid: advance, due: card + debt, rest: 79600, restDiscount: 400 })
    const issue = { ...submit, amount: card, method: 'card' as const, on_debt: debt > 0 }
    const result = orders.partialIssue(id, cashierId, issue)
    const restId = result.receipt!.rest_order_id!
    reopen()
    expect(orders.partialIssue(id, cashierId, issue)).toEqual(result)
    expect(() => orders.partialIssue(id, cashierId, { ...issue, operation_id: randomUUID() })).toThrow()
    expect(stock(ids)).toEqual([handed, handed, handed, ready])
    expect(orders.getOrder(id)).toMatchObject({ status: 'completed', discount_amount: 601, total_paid: advance + card })
    expect(orders.getOrder(restId)).toMatchObject({ status: 'ready', customer_id: customerId, manager_id: managerId,
      total_amount: 80000, total_paid: 0, prepayment: 0, discount_amount: 400, items: [{ id: ids[3], item_status: 'arrived' }] })
    expect(db.prepare('SELECT * FROM sales').all()).toMatchObject([{ id: result.receipt!.sale_id, total: 119399,
      cash_amount: advance, card_amount: card, debt_amount: debt }])
    expect(balance()).toMatchObject({ debt_balance: 5000 + debt, deposit_balance: 0 })
    expect(pos.getShiftReport(cashierId)).toMatchObject({ payment_received_total: advance + card, total_sales: 1,
      by_method: { cash: advance, card, debt } })
    orders.addPayment(restId, { amount: 79600, method: 'cash', user_id: cashierId, shift_id: shiftId })
    const complete = () => orders.completeOrder(restId, { user_id: cashierId, shift_id: shiftId })
    const fourth = complete()
    expect(complete().data.sale_id).toBe(fourth.data.sale_id)
    expect(stock(ids)).toEqual([handed, handed, handed, handed])
    expect(balance()).toMatchObject({ debt_balance: 5000 + debt })
    expect(pos.getShiftReport(cashierId)).toMatchObject({ payment_received_total: advance + card + 79600,
      total_sales: 2, gross_revenue: 198999 })
  })
  it('accepts two later repayments of the workshop balance without charging for the reserved fourth part', () => {
    const { id, ids } = scenario(undefined, 1, 0, 4)
    const { submit } = preview(id, ids.slice(0, 3))
    const issue = { ...submit, amount: 0, on_debt: true }
    const result = orders.partialIssue(id, cashierId, issue)
    const other = scenario([20000])
    orders.completeOrder(other.id, { user_id: cashierId, shift_id: shiftId, on_debt: true })
    expect(balance()).toMatchObject({ debt_balance: 145000 })
    const payment = { operation_id: randomUUID(), customer_id: customerId, user_id: cashierId, shift_id: shiftId,
      expected_debt: 145000, amount: 60000, method: 'cash' as const }
    pos.payDebt(payment)
    reopen()
    pos.payDebt(payment)
    expect(orders.partialIssue(id, cashierId, issue)).toEqual(result)
    expect(balance()).toMatchObject({ debt_balance: 85000 })
    expect(() => pos.payDebt({ ...payment, operation_id: randomUUID() })).toThrow(/змінився/)
    pos.payDebt({ ...payment, operation_id: randomUUID(), expected_debt: 85000, amount: 85000, method: 'card' })
    expect(balance()).toMatchObject({ debt_balance: 0, deposit_balance: 0 })
    expect(stock(ids)).toEqual([handed, handed, handed, ready])
    expect(orders.getOrder(result.receipt!.rest_order_id!)).toMatchObject({ total_amount: 80000, total_paid: 0, status: 'ready' })
    expect(pos.getShiftReport(cashierId)).toMatchObject({ total_sales: 2, gross_revenue: 140000,
      payment_received_total: 145000, debt_payments: { cash: 60000, card: 85000 } })
  })
  it('restores one discounted part and offsets only its share of the debt after partial payment', () => {
    const { id, ids } = scenario(undefined, 1, 1001, 4)
    orders.addPayment(id, { amount: 20000, method: 'cash', user_id: cashierId, shift_id: shiftId })
    const { submit } = preview(id, ids.slice(0, 3))
    const { receipt } = orders.partialIssue(id, cashierId, { ...submit, method: 'card', amount: 50000, on_debt: true })
    const line = pos.getSaleForReturn(receipt!.sale_id).items.find((item: { unit_price: number }) => item.unit_price === 30000)!
    const request = { client_operation_id: randomUUID(), sale_id: receipt!.sale_id, approved_by: cashierId, shift_id: shiftId,
      refund_method: 'debt_reduction', stock_action: 'return_to_stock',
      items: [{ sale_item_id: line.id, product_id: line.product_id, quantity: 1 }] }
    expect(() => pos.createReturn({ ...request, refund_method: 'cash' })).toThrow(/борг/)
    expect(pos.createReturn(request).refund_kopecks).toBe(29850)
    reopen()
    expect(pos.createReturn(request).refund_kopecks).toBe(29850)
    expect(balance()).toMatchObject({ debt_balance: 24549, deposit_balance: 0 })
    expect(stock(ids)).toEqual([{ qty_on_hand: 10, reserved: 0 }, handed, handed, ready])
    expect(orders.getOrder(receipt!.rest_order_id!)).toMatchObject({ total_paid: 0, discount_amount: 400, total_amount: 80000 })
    expect(pos.getShiftReport(cashierId)).toMatchObject({ refund_total: 29850, payment_refunded_total: 0, payment_net_total: 70000 })
  })
  it('carries an excess advance through restart and applies it exactly once to the fourth part', () => {
    const { id, ids } = scenario(undefined, 1, 0, 4)
    orders.addPayment(id, { amount: 150000, method: 'cash', user_id: cashierId, shift_id: shiftId })
    const { submit } = preview(id, ids.slice(0, 3))
    const result = orders.partialIssue(id, cashierId, submit)
    expect(result.receipt).toMatchObject({ moved_to_account: 30000, debt_amount: 0 })
    const restId = result.receipt!.rest_order_id!
    reopen()
    expect(orders.partialIssue(id, cashierId, submit)).toEqual(result)
    expect(balance()).toMatchObject({ deposit_balance: 30000 })
    const fromAccount = { payment_id: randomUUID(), amount: 30000, method: 'account' as const, user_id: cashierId, shift_id: shiftId }
    orders.addPayment(restId, fromAccount)
    orders.addPayment(restId, fromAccount)
    orders.addPayment(restId, { amount: 50000, method: 'cash', user_id: cashierId, shift_id: shiftId })
    orders.completeOrder(restId, { user_id: cashierId, shift_id: shiftId })
    expect(balance()).toMatchObject({ debt_balance: 5000, deposit_balance: 0 })
    expect(db.prepare('SELECT amount FROM customer_deposit_transactions ORDER BY rowid').all()).toEqual([{ amount: 30000 }, { amount: -30000 }])
    // Залік з рахунку входить у суму оплат, але не поповнює готівку в шухляді вдруге.
    expect(pos.getShiftReport(cashierId)).toMatchObject({ total_sales: 2, gross_revenue: 200000,
      payment_received_total: 230000, by_method: { cash: 200000, account: 30000 }, cash_breakdown: { expected_amount: 200000 } })
  })
  it('does not let a partial issue convert bonuses into a refundable core deposit', () => {
    const { id, ids } = scenario(undefined, 1, 1001, 4, 10000)
    db.prepare('UPDATE customers SET bonus_balance=120000 WHERE id=?').run(customerId)
    orders.addPayment(id, { amount: 120000, method: 'bonus', user_id: cashierId, shift_id: shiftId })
    // Три деталі коштують 1193,99 грн зі знижкою, а 300 грн застави повертаються окремо.
    expect(() => preview(id, ids.slice(0, 3))).toThrow(/застав/)
    expect(stock(ids)).toEqual([ready, ready, ready, ready])
    expect(balance()).toMatchObject({ debt_balance: 5000, deposit_balance: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM sales').get()).toMatchObject({ n: 0 })
  })
  it('allows bonuses up to the goods value net of discount and takes the entire deposit in money', () => {
    const { id, ids } = scenario(undefined, 1, 1001, 4, 10000)
    db.prepare('UPDATE customers SET bonus_balance=200000 WHERE id=?').run(customerId)
    orders.addPayment(id, { amount: 119399, method: 'bonus', user_id: cashierId, shift_id: shiftId })
    const { plan, submit } = preview(id, ids.slice(0, 3))
    expect(plan).toMatchObject({ total: 149399, due: 30000, deposit: 30000 })
    const { receipt } = orders.partialIssue(id, cashierId, submit)
    const lines = pos.getSaleForReturn(receipt!.sale_id).items as Array<{ bonus_total: number; refundable_total: number }>
    expect(lines.reduce((sum, item) => sum + item.bonus_total, 0)).toBe(119399)
    expect(lines.map(item => item.refundable_total)).toEqual([0, 0, 0])
    const restId = receipt!.rest_order_id!
    const payBonus = (amount: number) => orders.addPayment(restId, { amount, method: 'bonus', user_id: cashierId, shift_id: shiftId })
    payBonus(50000)
    expect(() => payBonus(29601)).toThrow(/застав/)
    expect(pos.getCustomer(customerId).bonus_balance).toBe(30601)
    payBonus(29600)
    orders.addPayment(restId, { amount: 10000, method: 'cash', user_id: cashierId, shift_id: shiftId })
    orders.completeOrder(restId, { user_id: cashierId, shift_id: shiftId })
    expect(pos.getShiftReport(cashierId)).toMatchObject({ payment_received_total: 40000, gross_revenue: 40000 })
  })
  it('prevents a price edit or cancellation from turning a bonus advance into a refundable deposit', () => {
    const { id, ids } = scenario([30000, 40000], 1, 0, 2, 10000)
    db.prepare('UPDATE customers SET bonus_balance=35000 WHERE id=?').run(customerId)
    orders.addPayment(id, { amount: 35000, method: 'bonus', user_id: cashierId, shift_id: shiftId })
    expect(() => orders.updateOrderItemStatus(id, ids[1], 'canceled')).toThrow(/застав/)
    const [first, second] = orders.getOrder(id).items
    expect(() => orders.saveOrder({ items: [first, { ...second, sell_price: 4000 }] }, id)).toThrow(/застав/)
    expect(orders.getOrder(id)).toMatchObject({ total_amount: 90000, total_paid: 35000 })
    expect(stock(ids)).toEqual([ready, ready])
    // Імітація колишнього замовлення, в якому бонусів більше за ціну товару.
    db.prepare('UPDATE customer_order_items SET sell_price=4000 WHERE id=?').run(ids[1])
    db.prepare('UPDATE customer_orders SET total_amount=54000 WHERE id=?').run(id)
    expect(() => orders.completeOrder(id, { user_id: cashierId, shift_id: shiftId, on_debt: true })).toThrow(/застав/)
    expect(balance()).toMatchObject({ debt_balance: 5000 })
    expect(stock(ids)).toEqual([ready, ready])
  })
  it('collects only 3 of 4, retries once and keeps the fourth payable on later arrival', () => {
    const {id,ids} = scenario()
    const {plan,submit} = preview(id,ids.slice(0,3))
    expect(plan).toMatchObject({total:120000,due:120000,rest:80000})
    const result = orders.partialIssue(id,cashierId,submit)
    expect(orders.partialIssue(id,cashierId,submit)).toEqual(result)
    expect(()=>orders.partialIssue(id,cashierId,{...submit,amount:1})).toThrow()
    expect(orders.listPayments(id)).toHaveLength(1)
    const restId = result.receipt!.rest_order_id!
    expect(orders.getOrder(restId)).toMatchObject({customer_id:customerId,total_amount:80000,total_paid:0,items:[{id:ids[3],item_status:'ordered'}]})
    expect(orders.getOrder(id)).toMatchObject({total_paid:120000,status:'completed'})
    orders.updateOrderItemStatus(restId,ids[3],'arrived')
    orders.addPayment(restId,{amount:80000,method:'card',user_id:cashierId,shift_id:shiftId})
    orders.completeOrder(restId,{user_id:cashierId,shift_id:shiftId})
    expect(balance()).toMatchObject({debt_balance:5000})
    expect(pos.getShiftReport(cashierId)).toMatchObject({payment_received_total:200000})
  })
  it('divides a row, preserves cents, credits the advance and records only explicitly approved debt', () => {
    const {id,ids}=scenario([25000],4,1001)
    orders.addPayment(id,{amount:10000,method:'cash',user_id:cashierId,shift_id:shiftId})
    const {plan,submit}=preview(id,ids,2)
    expect(plan).toMatchObject({total:49499,discount:501,restDiscount:500,due:39499,rest:49500})
    expect(()=>orders.partialIssue(id,cashierId,{...submit,amount:20000})).toThrow()
    const {receipt}=orders.partialIssue(id,cashierId,{...submit,method:'card',amount:20000,on_debt:true})
    expect(receipt).toMatchObject({debt_amount:19499})
    const rest=orders.getOrder(receipt!.rest_order_id!)
    expect(rest).toMatchObject({discount_amount:500,total_amount:50000,items:[{qty:2,item_status:'arrived'}]})
    expect(rest.items[0].id).not.toBe(ids[0])
    expect(orders.getOrder(id)).toMatchObject({discount_amount:501,total_amount:50000,items:[{id:ids[0],qty:2}]})
    expect(balance()).toMatchObject({debt_balance:24499})
    expect(db.prepare('SELECT qty_on_hand FROM products WHERE id=?').get(rest.items[0].product_id)).toMatchObject({qty_on_hand:8})
    expect(db.prepare('SELECT total, debt_amount FROM sales WHERE id=?').get(receipt!.sale_id)).toMatchObject({total:49499,debt_amount:19499})
  })
  it('reverses payment, cash entry, split, sale and outbox together on stock failure', () => {
    const {id,ids}=scenario([10000],4)
    const {submit}=preview(id,ids,2)
    db.prepare('UPDATE products SET qty_on_hand=0').run()
    const count=()=>db.prepare('SELECT COUNT(*) AS n FROM sync_outbox').get()
    const before=count()
    expect(()=>orders.partialIssue(id,cashierId,submit)).toThrow()
    expect(count()).toEqual(before)
    expect(orders.listPayments(id)).toHaveLength(0)
    expect(orders.getOrder(id)).toMatchObject({items:[{qty:4}],total_paid:0})
    for (const table of ['cash_operations','sales']) expect(db.prepare('SELECT COUNT(*) AS n FROM '+table).get()).toMatchObject({n:0})
    expect(db.prepare('SELECT COUNT(*) AS n FROM customer_orders').get()).toMatchObject({n:1})
  })
  it('blocks missing stock cards, waiting lines, stale discounts, excessive quantities, duplicates and foreign shifts', () => {
    const {id,ids}=scenario()
    for(const picks of [[ids[3]], [ids[0],ids[0]], ['missing']]) expect(()=>preview(id,picks)).toThrow()
    expect(()=>preview(id,[ids[0]],2)).toThrow()
    const {submit}=preview(id,[ids[0]])
    expect(()=>orders.partialIssue(id,managerId,submit)).toThrow()
    db.prepare('UPDATE customer_orders SET discount_amount=100 WHERE id=?').run(id)
    expect(()=>orders.partialIssue(id,cashierId,submit)).toThrow()
    db.prepare('UPDATE customer_order_items SET product_id=NULL WHERE id=?').run(ids[0])
    expect(()=>preview(id,[ids[0]])).toThrow()
    expect(orders.listPayments(id)).toHaveLength(0)
  })
  it('moves excess cash to account once, but never converts excess bonus to cash', () => {
    const {id,ids}=scenario()
    orders.addPayment(id,{amount:150000,method:'cash',user_id:cashierId,shift_id:shiftId})
    const {submit}=preview(id,ids.slice(0,3))
    expect(submit.amount).toBe(0)
    orders.partialIssue(id,cashierId,submit)
    orders.partialIssue(id,cashierId,submit)
    expect(balance()).toMatchObject({debt_balance:5000,deposit_balance:30000})
    const b=scenario()
    db.prepare('UPDATE customers SET bonus_balance=50000 WHERE id=?').run(customerId)
    orders.addPayment(b.id,{amount:35000,method:'bonus',user_id:cashierId,shift_id:shiftId})
    expect(()=>preview(b.id,[b.ids[0]])).toThrow(/бонуси/)
    const bq=preview(b.id,b.ids.slice(0,2))
    expect(bq.plan.due).toBe(35000)
    orders.partialIssue(b.id,cashierId,bq.submit)
    expect(balance()).toMatchObject({deposit_balance:30000})
  })
  it.each([true,false])('refunds the exact discounted cents over two returns, on debt=%s', (credit) => {
    const {id,ids}=scenario([25000],4,1001)
    const {submit}=preview(id,ids,2)
    const {receipt}=orders.partialIssue(id,cashierId,{...submit,on_debt:credit,amount:credit ? 0 : submit.amount})
    const line=pos.getSaleForReturn(receipt!.sale_id).items[0]
    const refund=(client_operation_id=randomUUID())=>pos.createReturn({
      client_operation_id,sale_id:receipt!.sale_id,approved_by:cashierId,shift_id:shiftId,
      refund_method:credit ? 'debt_reduction' : 'cash',stock_action:'return_to_stock',
      items:[{sale_item_id:line.id,product_id:line.product_id,quantity:1}],
    })
    const firstReturn = randomUUID()
    expect(refund(firstReturn).refund_kopecks).toBe(24750)
    expect(refund(firstReturn).refund_kopecks).toBe(24750)
    expect(db.prepare('SELECT qty_on_hand FROM products WHERE id=?').get(line.product_id)).toMatchObject({qty_on_hand:9})
    expect(balance()).toMatchObject({debt_balance:credit ? 29749 : 5000})
    expect(refund().refund_kopecks).toBe(24749)
    expect(()=>refund()).toThrow()
    expect(balance()).toMatchObject({debt_balance:5000})
    expect(orders.getOrder(receipt!.rest_order_id!)).toMatchObject({discount_amount:500,total_amount:50000,total_paid:0})
    expect(db.prepare('SELECT qty_on_hand FROM products WHERE id=?').get(line.product_id)).toMatchObject({qty_on_hand:10})
  })
  it('checks the current balance again and requires confirmation above the shop limit', () => {
    const {id,ids}=scenario()
    db.prepare("INSERT OR REPLACE INTO app_meta(key,value_json,updated_at) VALUES('shop_settings',?,?)")
      .run(JSON.stringify({default_debt_limit_kopecks:34000}),new Date().toISOString())
    const {submit,plan}=preview(id,[ids[0]])
    expect(plan).toMatchObject({currentDebt:5000,debtLimit:34000})
    const credit={...submit,amount:0,on_debt:true}
    expect(()=>orders.partialIssue(id,cashierId,credit)).toThrow(/ліміту/)
    db.prepare('UPDATE customers SET debt_balance=5500 WHERE id=?').run(customerId)
    expect(()=>orders.partialIssue(id,cashierId,{...credit,confirm_limit:true})).toThrow(/Розрахунок/)
    const fresh=preview(id,[ids[0]])
    orders.partialIssue(id,cashierId,{...fresh.submit,amount:0,on_debt:true,confirm_limit:true})
    expect(balance()).toMatchObject({debt_balance:35500})
  })
  it('requires sales permissions, not deposit-only access', () => {
    const channel='desktop:orders:partial-issue'
    expect(isDesktopChannelAllowed(channel,'cashier')).toBe(true)
    expect(isDesktopChannelAllowed(channel,'storekeeper')).toBe(false)
    expect(isManagerSaleChannel(channel)).toBe(true)
    expect(isManagerDepositChannel(channel)).toBe(false)
  })
})
