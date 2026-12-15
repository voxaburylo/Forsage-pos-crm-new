import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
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


  function scenario(prices = [30000, 40000, 50000, 80000], qty = 1, discount = 0, arrived = 3) {
    const ids = prices.map(() => randomUUID())
    const row = orders.saveOrder({ manager_id: managerId, customer_id: customerId, initial_status:'new',
      items: prices.map((price,i) => ({id:ids[i], product_id:product(), name:'Фільтр '+i, source_type:'supplier',
        sell_price:price, buy_price:200, qty, item_status:i < arrived ? 'arrived' : 'ordered'})) })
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
