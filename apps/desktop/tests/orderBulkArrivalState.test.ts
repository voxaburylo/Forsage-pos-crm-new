import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { rowsThatCanArrive } from '../src/repositories/orders/orderBulkArrival'

// 11.12.2026 (перевірка вкладки «Замовлення», помилка 7): масове «Приїхало» повертало в «прибуло» вже скасовану чи
// видану позицію, а позиція закритого замовлення зривала все приймання.
describe('bulk arrival looks at the state of each line', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-bulk-arrival-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
  })

  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-bulk-arrival-')) rmSync(root, { recursive: true, force: true })
  })

  function order(statuses: string[]) {
    const items = statuses.map(item_status => ({ id: randomUUID(), name: 'Свічка s', sku: 'BKR6E', buy_price: 5000, sell_price: 9500, qty: 1, source_type: 'supplier', item_status }))
    const saved = orders.saveOrder({ tenant_id: DEFAULT_TENANT_ID, manager_id: randomUUID(), items })
    return { orderId: saved.id as string, ids: items.map(item => item.id) }
  }
  const status = (id: string) => (db.prepare('SELECT item_status FROM customer_order_items WHERE id = ?').get(id) as { item_status: string }).item_status
  const outbox = () => db.prepare(`SELECT payload_json FROM sync_outbox WHERE operation_type = 'order.items_arrived'`).all() as Array<{ payload_json: string }>

  it('the rule: waiting and ordered lines of an open order arrive, the rest are skipped', () => {
    const row = (item_status: string, order_status = 'ordered') => ({ id: item_status + order_status, order_id: 'o', item_status, order_status })
    expect(rowsThatCanArrive([row('pending'), row('ordered'), row('arrived'), row('handed'), row('canceled'), row('returned')]).map(r => r.item_status))
      .toEqual(['pending', 'ordered'])
    expect(rowsThatCanArrive([row('ordered', 'completed'), row('ordered', 'canceled'), row('ordered', 'archived')])).toEqual([])
  })

  it('a canceled line stays canceled; the ordered one arrives; the outbox carries only what arrived', () => {
    const { ids } = order(['ordered', 'ordered'])
    const [first, second] = ids
    const { orderId } = { orderId: (db.prepare('SELECT order_id FROM customer_order_items WHERE id = ?').get(first) as { order_id: string }).order_id }
    orders.updateOrderItemStatus(orderId, second, 'canceled', DEFAULT_TENANT_ID)

    expect(orders.bulkArrival([first, second])).toEqual({ updated: 1 })
    expect(status(first)).toBe('arrived')
    expect(status(second)).toBe('canceled')
    const sent = outbox()
    expect(sent).toHaveLength(1)
    expect(JSON.parse(sent[0].payload_json).item_ids).toEqual([first])
  })

  it('a line of a canceled order does not break the arrival of the others', () => {
    const open = order(['ordered'])
    const closed = order(['ordered'])
    orders.cancelOrder(closed.orderId, { tenant_id: DEFAULT_TENANT_ID })

    expect(orders.bulkArrival([open.ids[0], closed.ids[0]])).toEqual({ updated: 1 })
    expect(status(open.ids[0])).toBe('arrived')
  })

  it('nothing to accept: no change and nothing sent', () => {
    const { ids } = order(['ordered'])
    orders.bulkArrival(ids)
    expect(orders.bulkArrival(ids)).toEqual({ updated: 0 })
    expect(outbox()).toHaveLength(1)
  })

  it('an unknown line is still refused', () => {
    expect(() => orders.bulkArrival([randomUUID()])).toThrow(/не знайдені/)
  })
})
