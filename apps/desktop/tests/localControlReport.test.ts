import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { localControlReport, type ControlReportInput } from '../src/repositories/localControlReport'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { isLanProxyChannel } from '../src/lan/localNetwork'

// 09.12.2026 (власник: знімок «Аналітика → Працівники → По працівниках»: «Не вдалося побудувати звіт», сервер призупинено).
// «Контроль» тепер рахує головний ПК зі своєї бази — ті самі розділи, що й сервер.
const tenant = DEFAULT_TENANT_ID
let root: string, db: LocalDatabase
const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString()
const dateKey = (offset: number) => day(offset).slice(0, 10)
const input = (over: Partial<ControlReportInput> = {}): ControlReportInput => ({
  period: { from: dateKey(6), to: dateKey(0) }, previous_period: { from: dateKey(13), to: dateKey(7) },
  current_range: { from: dateKey(6) + 'T00:00:00.000Z', to: dateKey(0) + 'T23:59:59.999Z' },
  previous_range: { from: dateKey(13) + 'T00:00:00.000Z', to: dateKey(7) + 'T23:59:59.999Z' },
  margin_pct: 10, stale_days: 30, low_days: 14, ...over,
})
let saleNo = 0
function sell(staff: string, when: string, lines: Array<{ product: string; qty: number; total: number; cost: number }>, discount = 0) {
  const id = 'sale-' + (++saleNo), total = lines.reduce((sum, line) => sum + line.total, 0) - discount
  db.prepare(`INSERT INTO sales(id,tenant_id,sale_number,cashier_id,shift_id,status,total,discount,payment_method,completed_at,created_at,updated_at)
    VALUES (?,?,?,?,?,'completed',?,?,'cash',?,?,?)`).run(id, tenant, 'N' + saleNo, staff, shift, total, discount, when, when, when)
  lines.forEach((line, index) => db.prepare(`INSERT INTO sale_items(id,tenant_id,sale_id,product_id,qty,unit_price,purchase_price,total,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id + '-' + index, tenant, id, line.product, line.qty, Math.round(line.total / line.qty), line.cost, line.total, when, when))
  return id
}
let shift = ''
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-control-report-'))
  db = new LocalDatabase(root)
  const catalog = new LocalCatalogRepository(db)
  for (const product of [
    { id: 'oil', sku: 'OIL', name: 'Олива 5W40', qty_on_hand: 0, purchase_price: 30000, retail_price: 40000 },
    { id: 'filter', sku: 'W79', name: 'Фільтр W79', qty_on_hand: 20, purchase_price: 10000, retail_price: 15000 },
    { id: 'lamp', sku: 'H7', name: 'Лампа H7', qty_on_hand: 5, purchase_price: 5000, retail_price: 9000 },
    { id: 'service', sku: 'SRV', name: 'Шиномонтаж', qty_on_hand: 0, purchase_price: 0, retail_price: 20000, is_service: true },
  ]) catalog.saveProduct({ ...product, unit: 'шт' })
  db.prepare("UPDATE products SET created_at = ? WHERE id = 'lamp'").run(day(200))
  const ts = day(30)
  for (const [id, name, role] of [['olena', 'Олена', 'cashier'], ['ivan', 'Іван', 'manager']]) {
    db.prepare('INSERT INTO staff_users(id,tenant_id,full_name,role,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, tenant, name, role, ts, ts)
  }
  shift = new LocalPosRepository(db).openShift({ cashier_id: 'olena' })
  sell('olena', day(1), [{ product: 'oil', qty: 1, total: 40000, cost: 30000 }, { product: 'filter', qty: 2, total: 19000, cost: 10000 }], 1000)
  sell('olena', day(2), [{ product: 'oil', qty: 1, total: 31000, cost: 30000 }])
  sell('ivan', day(3), [{ product: 'service', qty: 1, total: 20000, cost: 0 }])
  sell('ivan', day(9), [{ product: 'filter', qty: 1, total: 15000, cost: 10000 }])
  sell('olena', day(40), [{ product: 'lamp', qty: 1, total: 9000, cost: 5000 }])
  const returned = sell('olena', day(1), [{ product: 'filter', qty: 1, total: 15000, cost: 10000 }])
  db.prepare(`INSERT INTO customer_returns(id,tenant_id,sale_id,reason,refund_method,refund_kopecks,stock_action,status,created_at,updated_at)
    VALUES ('ret',?,?,'other','cash',15000,'return_to_stock','completed',?,?)`).run(tenant, returned, day(0), day(0))
})
afterEach(() => {
  db.close()
  if (path.dirname(path.resolve(root)) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-control-report-')) rmSync(root, { recursive: true, force: true })
})

it('builds the period comparison and the staff totals from the till database', () => {
  const report = localControlReport(db, input(), 'owner')
  expect(report.current).toEqual({ receipts: 4, revenue: 124000, returns: 15000, discounts: 1000, profit: 15000, profit_known_revenue: 105000 })
  expect(report.previous).toMatchObject({ receipts: 1, revenue: 15000, profit: 5000 })
  expect(report.staff.map(row => [row.employee, row.receipts, row.revenue, row.below_cost_lines])).toEqual([['Олена', 3, 104000, 1], ['Іван', 1, 20000, 0]])
  expect(report.staff_previous).toEqual([expect.objectContaining({ employee: 'Іван', revenue: 15000 })])
})
it('finds sales below cost and with a low margin, but never judges a line with an unknown cost', () => {
  const report = localControlReport(db, input(), 'owner')
  expect(report.below_cost.map(line => [line.name, line.margin, line.employee])).toEqual([['Фільтр W79', -1000, 'Олена']])
  expect(report.low_margin.map(line => [line.name, line.margin, line.margin_pct])).toEqual([['Олива 5W40', 1000, 3.2]])
  expect(localControlReport(db, input({ margin_pct: 30 }), 'owner').low_margin.map(line => line.name)).toEqual(['Олива 5W40', 'Олива 5W40'])
})
it('lists stale stock and goods that are running out by the pace of sales', () => {
  const report = localControlReport(db, input(), 'owner')
  expect(report.stale.map(row => [row.name, row.stock_cost])).toEqual([['Лампа H7', 25000]])
  expect(report.running_out.map(row => [row.name, row.days_left, row.order_qty])).toEqual([['Олива 5W40', 0, 2]])
})
it('hides shop income from a manager, as the server did', () => {
  const report = localControlReport(db, input(), 'manager')
  expect(report.current.revenue).toBe(0)
  expect(report.staff).toEqual([])
  expect(report.below_cost).toHaveLength(1)
  expect(isDesktopChannelAllowed('desktop:pos:control-report', 'manager')).toBe(true)
  expect(isDesktopChannelAllowed('desktop:pos:control-report', 'cashier')).toBe(false)
  // ПК менеджера питає звіт у головного ПК.
  expect(isLanProxyChannel('desktop:pos:control-report')).toBe(true)
})
it('rejects a broken period instead of guessing', () => {
  expect(() => localControlReport(db, input({ period: { from: '2026-12-09', to: '2026-12-01' } }), 'owner')).toThrow('Некоректний період')
  expect(() => localControlReport(db, input({ stale_days: 3 }), 'owner')).toThrow('Некоректні умови')
})
