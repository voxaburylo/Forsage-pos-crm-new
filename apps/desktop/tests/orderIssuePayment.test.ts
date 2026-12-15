import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDesktopApi } from '../src/desktopApi'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { normalizeRemoteTenantArguments, isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'

let root: string, db: LocalDatabase, orders: LocalOrderRepository
const customer = randomUUID(), user = randomUUID(), shift = randomUUID(), now = new Date().toISOString()
const actor = { user_id: user, shift_id: shift }
const payment = { ...actor, amount: 10000, method: 'transfer' as const, issue_after_payment: true }

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-issue-payment-'))
  db = new LocalDatabase(root)
  orders = new LocalOrderRepository(db)
  db.prepare(`INSERT INTO shifts (id,tenant_id,cashier_id,status,opening_cash,opened_at,created_at,updated_at)
    VALUES (?,?,?,'open',0,?,?,?)`).run(shift, tenant, user, now, now, now)
  db.prepare(`INSERT INTO customers(id,tenant_id,phone,full_name,debt_balance,deposit_balance,bonus_balance,created_at,updated_at)
    VALUES (?,?,'0000000000','Тест',5000,20000,20000,?,?)`).run(customer, tenant, now, now)
})
afterEach(() => {
  db.close()
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-issue-payment-'))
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
const state = () => ['customers', 'customer_orders', 'customer_order_items', 'order_payments', 'sales',
  'customer_deposit_transactions', 'bonus_transactions', 'cash_operations', 'stock_reserves', 'inventory_movements', 'products', 'sync_outbox']
  .map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all())
const reject = (id: string, request: Parameters<LocalOrderRepository['addPayment']>[1], message: RegExp) => {
  const before = state()
  expect(() => orders.addPayment(id, request)).toThrow(message)
  expect(state()).toEqual(before)
}

it.each(['cash','transfer','card','account','bonus'] as const)('refuses %s before charging an unlinked supplier line', method => {
  const { id } = save(line(product()), line(null))
  reject(id, { ...payment, method, amount: 20000 }, /Оплату не записано.*картки товару/)
  expect(orders.getOrder(id)).toMatchObject({ total_paid: 0, sale_id: null })
})

it('keeps ordinary deposits and payment without issue available for a waiting supplier part', () => {
  const { id } = save(line(null, 'ordered'))
  reject(id, payment, /Оплату не записано.*не всі позиції/i)
  orders.addPayment(id, { ...actor, amount: 2000, method: 'cash' })
  orders.addPayment(id, { ...payment, amount: 8000, issue_after_payment: false })
  expect(orders.getOrder(id)).toMatchObject({ total_paid: 10000, sale_id: null })
  expect(orders.listPayments(id)).toHaveLength(2)
})

it('after a legacy transfer, links the received goods and issues exactly once without charging again', () => {
  const missing = { ...line(null), qty:2, sku:null }
  const { id } = save(missing)
  const transfer = { ...payment, issue_after_payment:false, amount:20000, payment_id:randomUUID() }
  const { order: paid } = orders.addPayment(id, transfer)
  const payments = orders.listPayments(id)
  expect(() => orders.completeOrder(id, actor)).toThrow(/картки товару/)
  const pid = product(2)
  const { order: linked } = orders.linkProduct(id, missing.id, {
    expected_updated_at:paid.updated_at, product_id:pid, expected_product_updated_at:now,
  })
  expect(linked.total_paid).toBe(20000)
  expect(db.prepare('SELECT qty_on_hand FROM products').get()).toEqual({ qty_on_hand:2 })
  const issue = { ...actor, expected_picked_at:linked.updated_at }
  const result = orders.completeOrder(id, issue)
  expect(orders.completeOrder(id, issue)).toEqual(result)
  expect(orders.listPayments(id)).toEqual(payments)
  expect(db.prepare('SELECT transfer_amount,debt_amount FROM sales').all()).toEqual([{ transfer_amount:20000, debt_amount:0 }])
  expect(db.prepare('SELECT qty_on_hand FROM products').get()).toEqual({ qty_on_hand:0 })
  expect(db.prepare('SELECT qty_delta FROM inventory_movements').all()).toEqual([{ qty_delta:-2 }])
})

it('ignores neither a card change after the quote nor stale settlement terms', () => {
  const pid = product()
  const { id, updated_at } = save(line(pid))
  const intent = { ...payment, expected_order:{ updated_at, customer_id:customer, paid:0, due:10000 } }
  db.prepare('UPDATE products SET requires_core_return=1,core_deposit_amount=2000 WHERE id=?').run(pid)
  reject(id, intent, /Оплату не записано.*заставу/)
  db.prepare('UPDATE products SET requires_core_return=0,core_deposit_amount=0 WHERE id=?').run(pid)
  orders.addPayment(id, { ...actor, amount:1000, method:'cash' })
  reject(id, intent, /Замовлення або оплата змінилися/)
})

it('checks the local card, cumulative stock, and other reservations even when negative sales are enabled', () => {
  const pid = product(3)
  const { id } = save(line(pid), line(pid))
  const pay = { ...payment, amount: 20000 }
  db.prepare('UPDATE products SET deleted_at=? WHERE id=?').run(now, pid)
  reject(id, pay, /Оплату не записано.*не знайдено/)
  db.prepare('UPDATE products SET deleted_at=NULL,qty_on_hand=1 WHERE id=?').run(pid)
  reject(id, pay, /Оплату не записано.*Недостатньо/)
  db.prepare('UPDATE products SET qty_on_hand=3 WHERE id=?').run(pid)
  save(line(pid))
  db.prepare('UPDATE products SET qty_on_hand=2 WHERE id=?').run(pid)
  db.prepare("INSERT OR REPLACE INTO app_meta(key,value_json,updated_at) VALUES('shop_settings',?,?)")
    .run(JSON.stringify({allow_negative_qty:true}), now)
  reject(id, pay, /Оплату не записано.*заброньоване/)
})

it('checks cost, picking state and debt terms BEFORE accepting a partial payment for full issue', () => {
  const { id, updated_at } = save({ ...line(product(), 'pending'), source_type: 'warehouse' })
  const approval = { customerId: customer, amount: 4000, balance: 5000, limit: 0 }
  const request = { ...payment, amount: 6000, method: 'account' as const }
  reject(id, { ...request, expected_picked_at: updated_at }, /Оплату не записано.*Зберіть/)
  reject(id, request, /Оплату не записано.*борг/)
  reject(id, { ...request, debt_approval: { ...approval, balance: 4000 } }, /Оплату не записано.*ліміт/)
  db.prepare('UPDATE customer_order_items SET buy_price=11000 WHERE order_id=?').run(id)
  reject(id, payment, /Оплату не записано.*нижче/)
  db.prepare('UPDATE customer_order_items SET buy_price=5000 WHERE order_id=?').run(id)
  orders.addPayment(id, { ...request, debt_approval: approval })
  const result = orders.completeOrder(id, { ...actor, on_debt:true, debt_approval:approval })
  expect(result.data.debt_amount).toBe(4000)
  expect(db.prepare('SELECT debt_balance,deposit_balance FROM customers').get()).toEqual({debt_balance:9000,deposit_balance:14000})
})

it('issues despite a canceled cardless row and replays an already charged ID even after restart and sale', () => {
  const { id, updated_at } = save(line(product()), line(null, 'canceled'))
  const request = { ...payment, method:'bonus' as const, amount: 3000, issue_after_payment:false, payment_id:randomUUID() }
  const prior = orders.addPayment(id, request)
  const data = { ...payment, amount:7000, payment_id:randomUUID(), expected_picked_at:prior.order.updated_at }
  reject(id, { ...data, expected_picked_at:updated_at }, /Оплату не записано.*змінилося/)
  orders.addPayment(id, data)
  orders.completeOrder(id, actor)
  const before = state()
  db.close()
  db = new LocalDatabase(root)
  orders = new LocalOrderRepository(db)
  expect(orders.addPayment(id, data).data.id).toBe(data.payment_id)
  expect(state()).toEqual(before)
  expect(db.prepare('SELECT total,discount,transfer_amount FROM sales').get()).toEqual({ total:7000,discount:3000,transfer_amount:7000 })
})

it('forwards the payment intent and approval through the manager-PC and web command payload', async () => {
  const api = createDesktopApi({ invoke: async (channel, ...args) =>
    [channel,...normalizeRemoteTenantArguments(channel, JSON.parse(JSON.stringify(args)))] }).orders
  const channel = 'desktop:orders:add-payment'
  const request = { ...payment, amount:7000, expected_picked_at:now, debt_approval:{customerId:customer,amount:3000,balance:5000,limit:0} }
  expect(webRpcChannelAllowed(channel)).toBe(true)
  expect(isDesktopChannelAllowed(channel, 'storekeeper')).toBe(false)
  expect(isDesktopChannelAllowed(channel, 'manager')).toBe(true)
  expect(await api.addPayment('o', request)).toEqual([channel,'o',request])
})

it('previews only selected cards, keeps an unlinked supplier line for later, and refuses lost stock before payment', () => {
  const pid = product()
  const picked = line(pid)
  const { id, updated_at } = save(picked, line(null))
  const request = { updated_at, shift_id: shift, lines: [{ id: picked.id, qty: 1 }] }
  const preview = () => orders.partialIssue(id, user, { ...request, action: 'preview' }).plan
  const { token } = preview()
  const issue = { ...request, action: 'issue' as const, operation_id: randomUUID(), token, amount: 10000, method: 'account' as const }
  db.prepare('UPDATE products SET qty_on_hand=0 WHERE id=?').run(pid)
  const before = state()
  expect(() => preview()).toThrow(/Недостатньо/)
  expect(() => orders.partialIssue(id, user, issue)).toThrow(/Недостатньо/)
  expect(state()).toEqual(before)
  db.prepare('UPDATE products SET qty_on_hand=2 WHERE id=?').run(pid)
  const result = orders.partialIssue(id, user, issue)
  expect(orders.getOrder(result.receipt!.rest_order_id!)).toMatchObject({ total_paid:0, items:[{ product_id:null }] })
  expect(orders.partialIssue(id, user, issue)).toEqual(result)
  expect(db.prepare('SELECT deposit_balance FROM customers').get()).toEqual({deposit_balance:10000})
})

it('reserves the remainder of the same part in a split preview', () => {
  const pid = product()
  const picked = { ...line(pid), qty: 2 }
  const { id, updated_at } = save(picked)
  const request = { updated_at, shift_id: shift, action: 'preview' as const, lines: [{ id: picked.id, qty: 1 }] }
  db.prepare('UPDATE products SET qty_on_hand=1 WHERE id=?').run(pid)
  expect(() => orders.partialIssue(id, user, request)).toThrow(/Недостатньо/)
  expect(orders.listPayments(id)).toHaveLength(0)
})
