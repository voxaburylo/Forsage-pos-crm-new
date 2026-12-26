import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { LocalOrderRepository } from '../src/repositories/orderRepository'

// 21.12.2026 (перевірка агентами, гроші п.1 і п.3): картковий чек не повертається готівкою; борг карткою — лише у зміні.
describe('refund goes back the way the receipt was paid', () => {
  let root: string, db: LocalDatabase, pos: LocalPosRepository, cashier: string, shift: string, product: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-refund-cash-limit-'))
    db = new LocalDatabase(root); pos = new LocalPosRepository(db)
    cashier = randomUUID(); shift = pos.openShift({ cashier_id: cashier, opening_cash: 100000 })
    product = new LocalCatalogRepository(db).upsertProduct({ id: randomUUID(), sku: randomUUID(), name: 'Фільтр', qty_on_hand: 5, retail_price: 25000 }).id
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-refund-cash-limit-')) rmSync(root, { recursive: true, force: true }) })
  const sell = (payments: Array<{ method: 'cash' | 'card' | 'transfer'; amount: number }>) =>
    pos.checkout({ cashier_id: cashier, shift_id: shift, items: [{ product_id: product, qty: 2, unit_price: 25000 }], payments })
  const refund = (saleId: string, method: string, quantity = 1) => {
    const line = pos.getSaleForReturn(saleId).items[0]
    return pos.createReturn({ sale_id: saleId, approved_by: cashier, shift_id: shift, client_operation_id: randomUUID(), refund_method: method,
      items: [{ sale_item_id: line.id, product_id: product, quantity }] } as any)
  }

  it('a card receipt is not paid back from the drawer and the form defaults to the terminal', () => {
    const sale = sell([{ method: 'card', amount: 50000 }])
    expect(pos.getSaleForReturn(sale.sale_id).sale.cash_refund_left).toBe(0)
    expect(() => refund(sale.sale_id, 'cash')).toThrow('на картку')
    expect(pos.getExpectedCash(cashier)?.expected_amount).toBe(100000)
    expect(refund(sale.sale_id, 'terminal').refund_kopecks).toBe(25000)
  })

  it('a mixed receipt pays back in cash only up to the cash part', () => {
    const sale = sell([{ method: 'cash', amount: 30000 }, { method: 'card', amount: 20000 }])
    expect(refund(sale.sale_id, 'cash').refund_kopecks).toBe(25000)
    expect(pos.getSaleForReturn(sale.sale_id).sale.cash_refund_left).toBe(5000)
    expect(() => refund(sale.sale_id, 'cash')).toThrow('не більше 50.00 грн')
  })

  it('an order paid from the customer account is not paid back from the drawer (QA Б6)', () => {
    const orders = new LocalOrderRepository(db)
    const customer = pos.saveCustomer({ phone: '0507654321', full_name: 'Рахунок' }).data.id
    pos.addCustomerDeposit({ customer_id: customer, amount: 50000, method: 'card', shift_id: shift, user_id: cashier, operation_id: randomUUID() })
    const order = orders.saveOrder({ customer_id: customer, manager_id: cashier,
      items: [{ product_id: product, name: 'Фільтр', sku: 'F', buy_price: 10000, sell_price: 25000, qty: 2, item_status: 'arrived' }] })
    orders.addPayment(order.id, { user_id: cashier, shift_id: shift, amount: 50000, method: 'account' } as any)
    const saleId = orders.completeOrder(order.id, { user_id: cashier, shift_id: shift }).data.sale_id
    expect(pos.getSaleForReturn(saleId).sale.cash_refund_left).toBe(0)
    expect(() => refund(saleId, 'cash')).toThrow('рахунок клієнта')
  })

  it('a cash receipt is refunded in cash as before', () => {
    const sale = sell([{ method: 'cash', amount: 50000 }])
    expect(refund(sale.sale_id, 'cash', 2).refund_kopecks).toBe(50000)
  })

  it('a debt payment by card needs an open shift', () => {
    const customer = pos.saveCustomer({ phone: '0501234567', full_name: 'Борг' }).data.id
    db.prepare('UPDATE customers SET debt_balance = 10000 WHERE id = ?').run(customer)
    expect(() => pos.payDebt({ customer_id: customer, amount: 6000, method: 'card', user_id: cashier })).toThrow('відкрита касова зміна')
    expect((db.prepare('SELECT debt_balance d FROM customers WHERE id=?').get(customer) as { d: number }).d).toBe(10000)
  })
})

describe('returning one piece at a time gives the same money as one document (21.12.2026, гроші п.2)', () => {
  let root: string, db: LocalDatabase, pos: LocalPosRepository, cashier: string, shift: string, product: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-refund-cash-limit-'))
    db = new LocalDatabase(root); pos = new LocalPosRepository(db)
    cashier = randomUUID(); shift = pos.openShift({ cashier_id: cashier, opening_cash: 1000000 })
    product = new LocalCatalogRepository(db).upsertProduct({ id: randomUUID(), sku: randomUUID(), name: 'Свічка', qty_on_hand: 40, retail_price: 10000 }).id
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-refund-cash-limit-')) rmSync(root, { recursive: true, force: true }) })
  const sale = () => pos.checkout({ cashier_id: cashier, shift_id: shift, discount: 9,
    items: [{ product_id: product, qty: 20, unit_price: 10000 }], payments: [{ method: 'cash', amount: 199991 }] })
  const back = (saleId: string, quantity: number) => {
    const line = pos.getSaleForReturn(saleId).items[0]
    return pos.createReturn({ sale_id: saleId, approved_by: cashier, shift_id: shift, client_operation_id: randomUUID(), refund_method: 'cash',
      items: [{ sale_item_id: line.id, product_id: product, quantity }] } as any).refund_kopecks as number
  }
  it('19 pieces one by one equal 19 pieces at once', () => {
    const once = back(sale().sale_id, 19)
    const single = sale().sale_id
    let sum = 0
    for (let i = 0; i < 19; i++) sum += back(single, 1)
    expect(sum).toBe(once)
  })
})
