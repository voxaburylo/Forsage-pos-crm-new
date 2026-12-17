import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { ORDER_ITEM_STATUS_HISTORY_SQL } from '../src/db/orderItemStatusHistory'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { itemTravelDays, localOrderAnalytics } from '../src/repositories/orders/orderAnalytics'

// 17.12.2026 (план власника, пункт 2, «Так роби»): каса сама веде історію станів позицій; звіт показує строк доставки.
describe('order item status history on the main PC', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository
  const ts = '2026-12-10T10:00:00.000Z'
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-item-history-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-item-history-')) rmSync(root, { recursive: true, force: true })
  })
  const history = (itemId: string) => db.prepare('SELECT item_status, source FROM order_item_status_history WHERE item_id = ? ORDER BY id').all(itemId)
    .map((row: any) => row.item_status + '/' + row.source)
  const supplier = (name: string) => {
    const id = randomUUID()
    db.prepare('INSERT INTO suppliers(id,tenant_id,name,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, tenant, name, ts, ts)
    return id
  }

  it('records the first status and every real status change, not other edits', () => {
    const auto = supplier('Автотехнікс'), other = supplier('Омега')
    const id = orders.saveOrder({ items: [{ name: 'Підшипник', qty: 1, sell_price: 170000, buy_price: 130200, source_type: 'supplier', supplier_id: auto }] }).id as string
    const item = (db.prepare('SELECT id FROM customer_order_items WHERE order_id = ?').get(id) as any).id as string
    expect(history(item)).toEqual(['pending/live'])
    db.prepare("UPDATE customer_order_items SET item_status = 'ordered' WHERE id = ?").run(item)
    db.prepare('UPDATE customer_order_items SET supplier_id = ?, qty = 2 WHERE id = ?').run(other, item)
    db.prepare("UPDATE customer_order_items SET item_status = 'ordered' WHERE id = ?").run(item)
    db.prepare("UPDATE customer_order_items SET item_status = 'arrived' WHERE id = ?").run(item)
    expect(history(item)).toEqual(['pending/live', 'ordered/live', 'arrived/live'])
    const row = db.prepare('SELECT order_id, tenant_id, changed_at FROM order_item_status_history WHERE item_id = ? ORDER BY id DESC').get(item) as any
    expect(row.order_id).toBe(id)
    expect(row.tenant_id).toBe(tenant)
    expect(Number.isFinite(Date.parse(row.changed_at))).toBe(true)
  })

  it('carries earlier changes over from the sync queue', () => {
    const id = orders.saveOrder({ items: [{ name: 'Фільтр', qty: 1, sell_price: 45000, source_type: 'supplier' }] }).id as string
    const item = (db.prepare('SELECT id FROM customer_order_items WHERE order_id = ?').get(id) as any).id as string
    db.exec('DELETE FROM order_item_status_history')
    const outbox = (type: string, payload: unknown, at: string) => db.prepare(`INSERT INTO sync_outbox(operation_id,tenant_id,device_id,aggregate_type,aggregate_id,operation_type,payload_json,status,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(randomUUID(), tenant, db.deviceId, 'order', id, type, JSON.stringify(payload), 'synced', at)
    outbox('order.item_status_updated', { order_id: id, item_id: item, item_status: 'ordered' }, '2026-12-01T09:00:00.000Z')
    outbox('order.items_arrived', { item_ids: [item] }, '2026-12-03T09:00:00.000Z')
    outbox('order.item_status_updated', { broken: true }, '2026-12-04T09:00:00.000Z')
    db.exec('DROP TRIGGER trg_order_item_status_insert; DROP TRIGGER trg_order_item_status_update')
    db.exec(ORDER_ITEM_STATUS_HISTORY_SQL)
    expect(history(item)).toEqual(['ordered/outbox', 'arrived/outbox'])
    expect(itemTravelDays(db, tenant).get(item)).toBe(2)
  })

  it('shows average delivery days per supplier in the orders report', () => {
    const auto = supplier('Автотехнікс')
    const id = orders.saveOrder({ items: [
      { name: 'Підшипник', qty: 1, sell_price: 170000, buy_price: 130200, source_type: 'supplier', supplier_id: auto },
      { name: 'Сальник', qty: 1, sell_price: 20000, buy_price: 12000, source_type: 'supplier', supplier_id: auto },
      { name: 'Ремінь', qty: 1, sell_price: 60000, buy_price: 40000, source_type: 'supplier', supplier_id: auto },
    ] }).id as string
    db.prepare('UPDATE customer_orders SET status = ?, created_at = ?, updated_at = ? WHERE id = ?').run('new', ts, ts, id)
    const items = (db.prepare('SELECT id FROM customer_order_items WHERE order_id = ? ORDER BY name').all(id) as any[]).map(row => row.id as string)
    db.exec('DELETE FROM order_item_status_history')
    const put = (item: string, status: string, at: string) => db.prepare(`INSERT INTO order_item_status_history(tenant_id,order_id,item_id,item_status,changed_at)
      VALUES (?,?,?,?,?)`).run(tenant, id, item, status, at)
    put(items[0], 'ordered', '2026-12-10T10:00:00.000Z'); put(items[0], 'arrived', '2026-12-11T10:00:00.000Z') // 1 день
    put(items[1], 'ordered', '2026-12-10T10:00:00.000Z'); put(items[1], 'arrived', '2026-12-12T10:00:00.000Z') // 2 дні
    put(items[2], 'ordered', '2026-12-10T10:00:00.000Z') // ще в дорозі — не враховується
    const report = localOrderAnalytics(db, { period: { from: '2026-12-10', to: '2026-12-12' }, range: { from: '2026-12-09T22:00:00.000Z', to: '2026-12-12T21:59:59.999Z' } }, 'manager')
    expect(report.suppliers).toEqual([expect.objectContaining({ supplier: 'Автотехнікс', lines: 3, days: 1.5, timed: 2 })])
  })
})
