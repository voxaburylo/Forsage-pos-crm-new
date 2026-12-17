import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { localOrderAnalytics, localOrderAttention } from '../src/repositories/orders/orderAnalytics'
import { isLanProxyChannel } from '../src/lan/localNetwork'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'

// 12.12.2026 (слово власника «виконуй все по аналітиці»): «Аналітика → Замовлення» і «Що потребує уваги» з бази головного ПК.
describe('orders analytics on the main PC', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository
  const tenant = DEFAULT_TENANT_ID
  const ts = '2026-12-10T10:00:00.000Z'
  const range = { from: '2026-12-09T22:00:00.000Z', to: '2026-12-12T21:59:59.999Z' }
  const input = { period: { from: '2026-12-10', to: '2026-12-12' }, range }

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-order-analytics-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-order-analytics-')) rmSync(root, { recursive: true, force: true })
  })

  const staff = (name: string) => {
    const id = randomUUID()
    db.prepare('INSERT INTO staff_users(id,tenant_id,full_name,role,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, tenant, name, 'manager', ts, ts)
    return id
  }
  const supplier = (name: string) => {
    const id = randomUUID()
    db.prepare('INSERT INTO suppliers(id,tenant_id,name,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, tenant, name, ts, ts)
    return id
  }
  const setOrder = (id: string, fields: Record<string, unknown>) => {
    const keys = Object.keys(fields)
    db.prepare(`UPDATE customer_orders SET ${keys.map(key => key + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map(key => fields[key] as string), id)
  }
  const setItems = (orderId: string, fields: Record<string, unknown>) => {
    const keys = Object.keys(fields)
    db.prepare(`UPDATE customer_order_items SET ${keys.map(key => key + ' = ?').join(', ')} WHERE order_id = ?`).run(...keys.map(key => fields[key] as string), orderId)
  }
  const order = (manager: string, items: Array<Record<string, unknown>>, created = ts) => {
    // Без initial_status бланк створює чернетку; «Оформити» — окрема дія, тут стан ставимо прямо.
    const id = orders.saveOrder({ manager_id: manager, items }).id as string
    setOrder(id, { status: 'new', created_at: created, updated_at: created })
    return id
  }

  it('sums new, handed with profit from the hand-over receipt, canceled; per day, supplier, manager and source', () => {
    const olena = staff('Олена'), petro = staff('Петро')
    const auto = supplier('Автотехнікс')
    const a = order(olena, [{ name: 'Підшипник', qty: 2, sell_price: 170000, buy_price: 130200, source_type: 'supplier', supplier_id: auto }])
    setItems(a, { item_status: 'ordered' })
    const b = order(petro, [{ name: 'Фільтр', qty: 1, sell_price: 45000, source_type: 'warehouse' }], '2026-12-11T09:00:00.000Z')
    setOrder(b, { status: 'completed', source: 'messenger' })
    // Чек видачі замовлення b: 450 грн, закупка 300 — прибуток 150; ще рядок без закупки.
    const shift = randomUUID(), sale = randomUUID()
    db.prepare('INSERT INTO shifts(id,tenant_id,cashier_id,status,opened_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(shift, tenant, petro, 'closed', ts, ts, ts)
    db.prepare('INSERT INTO sales(id,tenant_id,sale_number,cashier_id,shift_id,status,total,completed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(sale, tenant, 'S-1', petro, shift, 'completed', 50000, '2026-12-12T08:00:00.000Z', ts, ts)
    db.prepare('INSERT INTO sale_items(id,tenant_id,sale_id,qty,unit_price,purchase_price,total,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(randomUUID(), tenant, sale, 1, 45000, 30000, 45000, ts, ts)
    db.prepare('INSERT INTO sale_items(id,tenant_id,sale_id,qty,unit_price,purchase_price,total,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(randomUUID(), tenant, sale, 1, 5000, 0, 5000, ts, ts)
    setOrder(b, { sale_id: sale })
    const c = order(olena, [{ name: 'Колодки', qty: 1, sell_price: 90000, source_type: 'supplier' }])
    setOrder(c, { status: 'canceled', updated_at: '2026-12-11T12:00:00.000Z' })
    const draft = order(olena, [{ name: 'Свічки', qty: 4, sell_price: 10000, source_type: 'supplier' }])
    setOrder(draft, { status: 'lead' })
    // Поза періодом — не рахується в підсумку, але стоїть у стані «зараз».
    const old = order(petro, [{ name: 'Ремінь', qty: 1, sell_price: 60000, source_type: 'supplier' }], '2026-11-01T10:00:00.000Z')

    const report = localOrderAnalytics(db, input, 'owner')
    expect(report.summary).toMatchObject({ created: 3, created_sum: 340000 + 45000 + 90000, drafts: 1, drafts_sum: 40000,
      handed: 1, handed_sum: 50000, handed_profit: 15000, profit_unknown_lines: 1, canceled: 1, canceled_sum: 90000 })
    expect(report.days.map(day => day.day)).toEqual(['2026-12-12', '2026-12-11', '2026-12-10'])
    expect(report.days.find(day => day.day === '2026-12-12')).toMatchObject({ handed: 1, handed_sum: 50000, created: 0 })
    expect(report.suppliers).toEqual([
      { supplier: 'Автотехнікс', lines: 1, qty: 2, buy_sum: 260400, waiting: 1, days: null, timed: 0 },
    ])
    expect(report.managers.find(row => row.manager === 'Петро')).toMatchObject({ orders: 1, handed: 1, handed_sum: 50000, profit: 15000 })
    expect(report.sources.map(row => row.source).sort()).toEqual(['messenger', 'walk_in'])
    const stage = (name: string) => report.stages.find(row => row.stage === name)
    expect(stage('drafts')).toMatchObject({ orders: 1 })
    expect(stage('ordered')).toMatchObject({ orders: 1, sum: 340000 })
    expect(stage('to_order')).toMatchObject({ orders: 1, sum: 60000 })
    void old
  })

  it('a manager sees no profit', () => {
    const olena = staff('Олена')
    order(olena, [{ name: 'Підшипник', qty: 1, sell_price: 170000, source_type: 'supplier' }])
    const report = localOrderAnalytics(db, input, 'manager')
    expect(report.summary.handed_profit).toBeNull()
    expect(report.managers.every(row => row.profit === null)).toBe(true)
  })

  it('refuses a wrong period', () => {
    expect(() => localOrderAnalytics(db, { period: { from: '2026-12-12', to: '2026-12-10' }, range }, 'owner')).toThrow('Некоректний період звіту')
  })

  it('attention: ready to hand over, not ordered yet, ordered and late, products below zero, open shifts', () => {
    const olena = staff('Олена')
    const ready = order(olena, [{ name: 'Фільтр', qty: 1, sell_price: 45000, source_type: 'supplier' }])
    setItems(ready, { item_status: 'arrived' })
    setOrder(ready, { status: 'ready' })
    order(olena, [{ name: 'Колодки', qty: 1, sell_price: 90000, source_type: 'supplier' }, { name: 'Диск', qty: 1, sell_price: 150000, source_type: 'supplier' }])
    const late = order(olena, [{ name: 'Ремінь', qty: 1, sell_price: 60000, source_type: 'supplier' }])
    setItems(late, { item_status: 'ordered', expected_date: '2026-12-10' })
    const draft = order(olena, [{ name: 'Свічки', qty: 1, sell_price: 10000, source_type: 'supplier' }])
    setOrder(draft, { status: 'lead' })
    db.prepare('INSERT INTO products(id,tenant_id,sku,name,qty_on_hand,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(randomUUID(), tenant, 'M-1', 'Мінус', -2, ts, ts)
    db.prepare('INSERT INTO shifts(id,tenant_id,cashier_id,status,opened_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(randomUUID(), tenant, olena, 'open', ts, ts, ts)
    expect(localOrderAttention(db, '2026-12-12')).toEqual({
      ready: { orders: 1, sum: 45000 }, to_order: { orders: 1, lines: 2 }, ordered: { orders: 1, lines: 1, late_lines: 1 }, negative_products: 1, open_shifts: 1,
    })
  })

  it('the manager PC and the web ask the main PC for it (read-only channels)', () => {
    for (const channel of ['desktop:orders:analytics', 'desktop:orders:attention']) {
      expect(isLanProxyChannel(channel)).toBe(true)
      expect(webRpcChannelAllowed(channel)).toBe(true)
    }
  })
})
