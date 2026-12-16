import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { initialOrderStatus } from '../src/repositories/orders/orderInitialStatus'

// 28.11.2026 (план замовлень, пакет 6; знахідка огляду 27.11): чернетка (lead/quoted) бронювала складський товар як
// оформлене замовлення — забута чернетка блокувала продаж. Тепер бронює лише оформлене замовлення.
describe('drafts reserve nothing; a registered order does', () => {
  let root = '', db: LocalDatabase, orders: LocalOrderRepository, cashierId = '', shiftId = ''

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-draft-reserves-'))
    db = new LocalDatabase(root); orders = new LocalOrderRepository(db)
    cashierId = randomUUID(); shiftId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO shifts (id, tenant_id, cashier_id, status, opening_cash, opened_at, created_at, updated_at)
      VALUES (?, ?, ?, 'open', 0, ?, ?, ?)`).run(shiftId, DEFAULT_TENANT_ID, cashierId, now, now, now)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-draft-reserves-')) rmSync(root, { recursive: true, force: true })
  })

  function product(qty: number) {
    const id = randomUUID(), now = new Date().toISOString()
    db.prepare(`INSERT INTO products (id, tenant_id, sku, name, purchase_price, retail_price, qty_on_hand, created_at, updated_at)
      VALUES (?, ?, ?, ?, 200, 500, ?, ?, ?)`).run(id, DEFAULT_TENANT_ID, `SKU-${id.slice(0, 8)}s`, 'Фільтр масляний s', qty, now, now)
    return id
  }
  const reserved = (orderId: string) => Number((db.prepare('SELECT COALESCE(SUM(qty), 0) AS qty FROM stock_reserves WHERE order_id = ? AND released_at IS NULL').get(orderId) as { qty: number }).qty)
  const line = (productId: string, qty = 1) => ({ product_id: productId, name: 'Фільтр масляний s', qty, sell_price: 500, source_type: 'warehouse' })

  it('a saved draft reserves nothing, and two drafts may wait for the same last item', () => {
    const productId = product(1)
    const first = orders.saveOrder({ manager_id: cashierId, items: [line(productId)] })
    const second = orders.saveOrder({ manager_id: cashierId, items: [line(productId)] })
    expect(first.status).toBe('lead')
    expect(reserved(first.id)).toBe(0)
    expect(reserved(second.id)).toBe(0)
  })

  it('«Оформити замовлення» reserves; a registered order cannot silently become a draft again', () => {
    const productId = product(3)
    const order = orders.saveOrder({ manager_id: cashierId, items: [line(productId, 2)] })
    orders.updateOrderStatus(order.id, 'new')
    expect(reserved(order.id)).toBe(2)
    expect(() => orders.updateOrderStatus(order.id, 'quoted')).toThrow()
    expect(reserved(order.id)).toBe(2)
  })

  it('a prepayment registers the draft and reserves its stock', () => {
    const productId = product(2)
    const order = orders.saveOrder({ manager_id: cashierId, items: [line(productId)] })
    orders.addPayment(order.id, { user_id: cashierId, shift_id: shiftId, amount: 200, method: 'cash' })
    expect(orders.getOrder(order.id).status).not.toBe('lead')
    expect(reserved(order.id)).toBe(1)
  })

  it('keeps the agreed sale when purchase drops, then reserves only the replacement after reopening', () => {
    const first = product(3), replacement = product(3)
    const order = orders.saveOrder({ manager_id: cashierId, initial_status: 'new',
      items: [{ ...line(first, 2), buy_price: 200, sku: 'W79' }] })
    orders.saveOrder({ expected_updated_at: order.updated_at, items: [{ ...order.items[0], buy_price: 175 }] }, order.id)
    const cheaper = orders.getOrder(order.id)
    expect(cheaper.items).toMatchObject([{ product_id: first, buy_price: 175, sell_price: 500, qty: 2 }])
    expect(reserved(order.id)).toBe(2)
    orders.saveOrder({ expected_updated_at: cheaper.updated_at,
      items: [{ ...cheaper.items[0], product_id: replacement, sku: 'OC 90', buy_price: 190 }] }, order.id)
    const reopened = orders.getOrder(order.id)
    expect(reopened.items).toMatchObject([{ product_id: replacement, buy_price: 190, sell_price: 500, qty: 2 }])
    expect(db.prepare('SELECT product_id, qty FROM stock_reserves WHERE order_id = ? AND released_at IS NULL').all(order.id))
      .toEqual([{ product_id: replacement, qty: 2 }])
    expect(db.prepare('SELECT qty_on_hand FROM products WHERE id IN (?, ?)').all(first, replacement))
      .toEqual([{ qty_on_hand: 3 }, { qty_on_hand: 3 }])
  })

  it('a new form registered at once is created registered, with its reserve', () => {
    const productId = product(2)
    const order = orders.saveOrder({ manager_id: cashierId, initial_status: 'new', items: [line(productId)] })
    // 30.11.2026 (пакет А): усе зі складу й заброньоване — замовлення одразу «до видачі».
    expect(order.status).toBe('ready')
    expect(reserved(order.id)).toBe(1)
    // Є деталь під замовлення — «нове», доки її не замовлять і не привезуть.
    const mixed = orders.saveOrder({ manager_id: cashierId, initial_status: 'new',
      items: [line(productId), { name: 'Колодки s', qty: 1, sell_price: 900, source_type: 'supplier' }] })
    expect(mixed.status).toBe('new')
  })

  it('«Оформити замовлення» of a stock-only draft makes it ready, and the server gets the readiness as a snapshot', () => {
    const productId = product(3)
    const draft = orders.saveOrder({ manager_id: cashierId, items: [line(productId)] })
    expect(draft.status).toBe('lead')
    expect(orders.updateOrderStatus(draft.id, 'new').status).toBe('ready')
    const sent = db.prepare(`SELECT operation_type, payload_json FROM sync_outbox WHERE aggregate_id = ? ORDER BY rowid`)
      .all(draft.id) as Array<{ operation_type: string; payload_json: string }>
    // Спершу дозволений сервером перехід «чернетка → нове», потім знімок зі станом «до видачі».
    expect(sent.slice(-2).map(row => row.operation_type)).toEqual(['order.status_updated', 'order.updated'])
    expect(JSON.parse(sent[sent.length - 2].payload_json).status).toBe('new')
    expect(JSON.parse(sent[sent.length - 1].payload_json).status).toBe('ready')
  })

  it('the initial status list stays closed', () => {
    expect(initialOrderStatus({})).toBe('lead')
    expect(initialOrderStatus({ initial_status: 'new' })).toBe('new')
    expect(initialOrderStatus({ initial_status: 'arrived' })).toBe('arrived')
    for (const status of ['completed', 'canceled', 'ready', 'quoted']) expect(() => initialOrderStatus({ initial_status: status })).toThrow(/Некоректний/)
  })

  it('the same registered order twice is not mistaken for a repeated notebook page', () => {
    const productId = product(5)
    orders.saveOrder({ manager_id: cashierId, initial_status: 'new', items: [line(productId)] })
    expect(() => orders.saveOrder({ manager_id: cashierId, initial_status: 'new', items: [line(productId)] })).not.toThrow()
  })

  // 29.11.2026: оформлене одразу замовлення — не «сторінка блокнота»; мітку має лише перенесене з блокнота.
  it('an order registered at once is not marked as a notebook transfer; a notebook status is', () => {
    const productId = product(5)
    const registered = orders.saveOrder({ manager_id: cashierId, initial_status: 'new', items: [line(productId)] })
    expect(orders.getOrder(registered.id).from_notebook).toBe(false)
    const notebook = orders.saveOrder({ manager_id: cashierId, initial_status: 'ordered', comment: 'з блокнота s', items: [{ name: 'Свічка s', qty: 1, sell_price: 300, source_type: 'supplier' }] })
    expect(orders.getOrder(notebook.id).from_notebook).toBe(true)
  })

  // 29.11.2026: оплачене замовлення сайту з нестачею — позиція «під замовлення» не бронюється, решта бронюється.
  it('a registered order reserves its warehouse lines and leaves «to order» lines unreserved', () => {
    const inStock = product(3), missing = product(0)
    const order = orders.saveOrder({ manager_id: cashierId, initial_status: 'new', source: 'site', items: [
      line(inStock, 2), { ...line(missing, 4), source_type: 'supplier' },
    ] })
    expect(order.status).toBe('new')
    expect(reserved(order.id)).toBe(2)
    expect(orders.listSupplierOrderLines().map(row => row.qty)).toEqual([4])
  })
})
