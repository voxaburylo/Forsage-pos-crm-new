import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { assertHandOverNotBelowCost, handOverUnitCost } from '../src/repositories/orders/orderHandOverCost'

// 05.12.2026 (перевірка математики, слово власника «Виправ все»): видача замовлення не перевіряла «не нижче закупки»,
// а номери нових замовлень повторювали старі червневі.
describe('order hand-over not below purchase price, order numbers without repeats', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository
  let managerId = ''
  let customerId = ''

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-order-cost-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
    managerId = randomUUID(); customerId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO shifts (id, tenant_id, cashier_id, status, opening_cash, opened_at, created_at, updated_at)
      VALUES (?, ?, ?, 'open', 0, ?, ?, ?)`).run(randomUUID(), DEFAULT_TENANT_ID, randomUUID(), now, now, now)
    db.prepare(`INSERT INTO customers (id, tenant_id, phone, full_name, created_at, updated_at)
      VALUES (?, ?, '0670000001', 'Клієнт s', ?, ?)`).run(customerId, DEFAULT_TENANT_ID, now, now)
  })

  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-order-cost-')) rmSync(root, { recursive: true, force: true })
  })

  function product(purchase: number) {
    const id = randomUUID(), now = new Date().toISOString()
    db.prepare(`INSERT INTO products (id, tenant_id, sku, name, purchase_price, retail_price, qty_on_hand, created_at, updated_at)
      VALUES (?, ?, ?, 'Колодки s', ?, 1000, 10, ?, ?)`).run(id, DEFAULT_TENANT_ID, 'K-' + id.slice(0, 6), purchase, now, now)
    return id
  }

  function order(buy: number, sell: number) {
    const productId = product(buy)
    const saved = orders.saveOrder({
      initial_status: 'new', tenant_id: DEFAULT_TENANT_ID, manager_id: managerId, customer_id: customerId,
      items: [{ id: randomUUID(), name: 'Колодки s', sku: 'K-1', product_id: productId, buy_price: buy, sell_price: sell, qty: 2, item_status: 'arrived' }],
    })
    return { orderId: saved.id as string, productId }
  }

  const qty = (productId: string) => (db.prepare('SELECT qty_on_hand FROM products WHERE id = ?').get(productId) as { qty_on_hand: number }).qty_on_hand
  const sales = () => (db.prepare('SELECT COUNT(*) AS n FROM sales').get() as { n: number }).n

  it('the rule itself: per line and for the whole receipt after the order discount', () => {
    expect(() => assertHandOverNotBelowCost([{ name: 'A', qty: 2, unitPrice: 1000, unitCost: 800 }], 0)).not.toThrow()
    expect(() => assertHandOverNotBelowCost([{ name: 'A', qty: 2, unitPrice: 700, unitCost: 800 }], 0)).toThrow(/«A» не можна видати нижче закупівельної/)
    expect(() => assertHandOverNotBelowCost([{ name: 'A', qty: 2, unitPrice: 1000, unitCost: 800 }], 400)).not.toThrow()
    expect(() => assertHandOverNotBelowCost([{ name: 'A', qty: 2, unitPrice: 1000, unitCost: 800 }], 401)).toThrow(/Зменшіть знижку/)
    // Без закупки (послуга, невідома закупка) — перевіряти нічого.
    expect(() => assertHandOverNotBelowCost([{ name: 'Послуга', qty: 1, unitPrice: 100, unitCost: 0 }], 100)).not.toThrow()
  })

  it('an order priced below purchase is not handed over: no receipt, stock stays', () => {
    const { orderId, productId } = order(800, 700)
    expect(() => orders.completeOrder(orderId, { user_id: managerId, on_debt: true })).toThrow(/нижче закупівельної/)
    expect(sales()).toBe(0)
    expect(qty(productId)).toBe(10)
    expect(db.prepare('SELECT status FROM customer_orders WHERE id = ?').get(orderId)).not.toEqual({ status: 'completed' })
  })

  it('an order discount that pushes the receipt below purchase is refused; a fair one goes through', () => {
    const low = order(800, 1000)
    db.prepare('UPDATE customer_orders SET discount_amount = 500 WHERE id = ?').run(low.orderId)
    expect(() => orders.completeOrder(low.orderId, { user_id: managerId, on_debt: true })).toThrow(/Зменшіть знижку/)
    expect(qty(low.productId)).toBe(10)

    const fair = order(800, 1000)
    const result = orders.completeOrder(fair.orderId, { user_id: managerId, on_debt: true })
    expect(result.data.debt_amount).toBe(2000)
    expect(qty(fair.productId)).toBe(8)
  })

  // 11.12.2026 (перевірка вкладки замовлень): рядок без закупки (0) — закупку беремо з картки товару. Раніше такий рядок
  // перевірку проходив завжди, а продаж записувався із собівартістю 0.
  function orderWithoutLinePurchase(cardPurchase: number, sell: number) {
    const productId = product(cardPurchase)
    const saved = orders.saveOrder({
      initial_status: 'new', tenant_id: DEFAULT_TENANT_ID, manager_id: managerId, customer_id: customerId,
      items: [{ id: randomUUID(), name: 'Колодки s', sku: 'K-1', product_id: productId, buy_price: 0, sell_price: sell, qty: 2, item_status: 'arrived' }],
    })
    return { orderId: saved.id as string, productId }
  }

  it('the purchase price of a line: its own, and the card price when the line has none', () => {
    expect(handOverUnitCost(900, 800)).toBe(900)
    expect(handOverUnitCost(0, 800)).toBe(800)
    expect(handOverUnitCost(null, 800)).toBe(800)
    expect(handOverUnitCost(undefined, '800')).toBe(800)
    expect(handOverUnitCost(0, 0)).toBe(0)
    expect(handOverUnitCost('abc', -5)).toBe(0)
  })

  it('a line without its own purchase price is checked against the card: below it is not handed over', () => {
    const { orderId, productId } = orderWithoutLinePurchase(800, 700)
    expect(() => orders.completeOrder(orderId, { user_id: managerId, on_debt: true })).toThrow(/нижче закупівельної/)
    expect(sales()).toBe(0)
    expect(qty(productId)).toBe(10)
  })

  it('a line without its own purchase price is sold with the cost of the card, not with zero', () => {
    const { orderId, productId } = orderWithoutLinePurchase(800, 1000)
    orders.completeOrder(orderId, { user_id: managerId, on_debt: true })
    expect(qty(productId)).toBe(8)
    expect(db.prepare('SELECT purchase_price FROM sale_items WHERE product_id = ?').get(productId)).toEqual({ purchase_price: 800 })
  })

  it('a new order number is always above the largest number already in the base', () => {
    const first = orders.saveOrder({ tenant_id: DEFAULT_TENANT_ID, manager_id: managerId, items: [] })
    expect(first.order_number).toBe(1)
    // Старе замовлення з великим номером (як червневі) — лічильник його не повторює.
    db.prepare('UPDATE customer_orders SET order_number = 25 WHERE id = ?').run(first.id)
    const next = orders.saveOrder({ tenant_id: DEFAULT_TENANT_ID, manager_id: managerId, items: [] })
    expect(next.order_number).toBe(26)
    // Лічильник, що вже пішов далі за базу, теж не повертається назад.
    db.prepare("UPDATE local_sequences SET value = 40 WHERE scope = ?").run(`${DEFAULT_TENANT_ID}:order`)
    const later = orders.saveOrder({ tenant_id: DEFAULT_TENANT_ID, manager_id: managerId, items: [] })
    expect(later.order_number).toBe(41)
    // Номер видаленого замовлення теж не повторюється.
    db.prepare("UPDATE customer_orders SET order_number = 90, deleted_at = ? WHERE id = ?").run(new Date().toISOString(), later.id)
    expect(orders.saveOrder({ tenant_id: DEFAULT_TENANT_ID, manager_id: managerId, items: [] }).order_number).toBe(91)
  })
  it('keeps imported text references out of the numeric sequence after a restore', () => {
    const create = () => orders.saveOrder({ tenant_id: DEFAULT_TENANT_ID, manager_id: managerId, items: [] })
    const imported = create()
    db.prepare("UPDATE customer_orders SET order_number='REMOTE-ORDER-COST-1' WHERE id=?").run(imported.id)
    db.prepare('DELETE FROM local_sequences WHERE scope=?').run(DEFAULT_TENANT_ID+':order')
    const local = create()
    expect(local.order_number).toBe(1)
    db.prepare("UPDATE customer_orders SET order_number='105' WHERE id=?").run(local.id)
    expect(create().order_number).toBe(106)
    expect(orders.getOrder(imported.id).order_number).toBe('REMOTE-ORDER-COST-1')
  })

})
