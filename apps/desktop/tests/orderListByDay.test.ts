import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { orderListMoment, orderListOrderBy, orderListSort, orderRowInDay } from '../src/repositories/orders/orderListOrder'

// 12.12.2026 (власник: «раздели заказы по дням, добавь сортировку, поиск заказов по дням»).
describe('orders list: by day and sort order', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-order-day-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-order-day-')) rmSync(root, { recursive: true, force: true })
  })

  const order = (created: string, updated: string) => {
    const id = orders.saveOrder({ manager_id: randomUUID(), items: [{ name: 'Фільтр масляний s', qty: 1, sell_price: 500, source_type: 'supplier' }] }).id as string
    db.prepare('UPDATE customer_orders SET created_at = ?, updated_at = ? WHERE id = ?').run(created, updated, id)
    return id
  }
  const ids = (input: Record<string, unknown>) => orders.listOrders(input as never).map(row => row.id)

  it('sorts by the day the order was made, newest or oldest first; without a sort — by the last change, as before', () => {
    const old = order('2026-12-10T09:00:00.000Z', '2026-12-12T11:00:00.000Z')
    const mid = order('2026-12-11T09:00:00+00:00', '2026-12-11T09:00:00+00:00')
    const fresh = order('2026-12-12T08:00:00.000Z', '2026-12-12T08:00:00.000Z')
    expect(ids({ sort: 'created_desc' })).toEqual([fresh, mid, old])
    expect(ids({ sort: 'created_asc' })).toEqual([old, mid, fresh])
    expect(ids({ sort: 'updated_desc' })).toEqual([old, fresh, mid])
    expect(ids({})).toEqual([old, fresh, mid])
    expect(ids({ sort: 'DROP TABLE' })).toEqual([old, fresh, mid])
  })

  // 23.12.2026: «До видачі» показує й замовлення, де приїхала лише частина (вони лишаються «замовлено»).
  it('«До видачі» also lists orders in work with an arrived line, but not the others', () => {
    const partly = order('2026-12-10T09:00:00.000Z', '2026-12-10T09:00:00.000Z')
    const waiting = order('2026-12-11T09:00:00.000Z', '2026-12-11T09:00:00.000Z')
    const closed = order('2026-12-12T09:00:00.000Z', '2026-12-12T09:00:00.000Z')
    db.prepare("UPDATE customer_orders SET status = 'ordered' WHERE id IN (?, ?)").run(partly, waiting)
    db.prepare("UPDATE customer_orders SET status = 'completed' WHERE id = ?").run(closed)
    db.prepare("UPDATE customer_order_items SET item_status = 'arrived' WHERE order_id IN (?, ?)").run(partly, closed)
    const status = 'ready,arrived,called,no_answer'
    expect(ids({ status })).toEqual([])
    expect(ids({ status, with_arrived: '1' })).toEqual([partly])
  })

  it('shows only the orders made on the chosen day, with both date formats in the base', () => {
    const old = order('2026-12-10T09:00:00.000Z', '2026-12-12T11:00:00.000Z')
    const mid = order('2026-12-11T09:00:00+00:00', '2026-12-11T09:00:00+00:00')
    const late = order('2026-12-11T21:59:59.000Z', '2026-12-11T21:59:59.000Z')
    order('2026-12-11T22:00:00.000Z', '2026-12-11T22:00:00.000Z')
    // Київський день 11.12 (UTC+2): з 10.12 22:00 до 11.12 22:00 за UTC.
    const day = { date_from: '2026-12-10T22:00:00.000Z', date_to: '2026-12-11T22:00:00.000Z', sort: 'created_desc' }
    expect(ids(day)).toEqual([late, mid])
    expect(ids({ ...day, search: 'масляний' })).toEqual([late, mid])
    expect(ids({ date_from: 'вчора' })).toHaveLength(4)
    expect(old).toBeTruthy()
  })

  it('checks the inputs and the same day rule for rows kept on the manager PC', () => {
    expect(orderListSort('created_asc')).toBe('created_asc')
    expect(orderListSort(undefined)).toBe('updated_desc')
    expect(orderListOrderBy('created_desc')).toContain('DESC')
    expect(orderListMoment('2026-12-11T09:00:00+00:00')).toBe('2026-12-11T09:00:00.000Z')
    expect(orderListMoment('x')).toBeNull()
    const day = { date_from: '2026-12-10T22:00:00.000Z', date_to: '2026-12-11T22:00:00.000Z' }
    expect(orderRowInDay({ created_at: '2026-12-11T10:00:00.000Z' }, day)).toBe(true)
    expect(orderRowInDay({ created_at: '2026-12-11T22:00:00.000Z' }, day)).toBe(false)
    expect(orderRowInDay({ created_at: null }, day)).toBe(false)
    expect(orderRowInDay({ created_at: null }, {})).toBe(true)
  })
})
