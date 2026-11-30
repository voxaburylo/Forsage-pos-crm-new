import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
import { catalogOrder, catalogQuerySchema, listSiteCatalog } from '../siteCatalogService.js'
import { shortestDays, stockLines, type WarehouseInfo } from '../siteCatalogStock.js'

// 29.11.2026, власник (скрин «Сайт → Каталог»): «у товарах має бути зрозуміло, що за постачальник і на якому складі який залишок».
const CONN = '44444444-4444-4444-8444-444444444444'
const KYIV: WarehouseInfo = { code: 'Київ 1', name: 'Київ 1', days_to_ship: 3, is_active: true }
const LVIV: WarehouseInfo = { code: 'Львів 1', name: 'Львів 1', days_to_ship: null, is_active: true }
const OFF: WarehouseInfo = { code: 'Одеса 1', name: 'Одеса 1', days_to_ship: 1, is_active: false }
const warehouses = new Map([[KYIV.code, KYIV], [LVIV.code, LVIV], [OFF.code, OFF]])

describe('supplier stock by warehouse', () => {
  beforeEach(() => query.mockReset())

  it('only warehouses that have the goods and are switched on; the biggest stock first; unknown codes keep their code', () => {
    const lines = stockLines([{ w: 'Львів 1', q: 2 }, { w: 'Київ 1', q: 12 }, { w: 'Одеса 1', q: 50 }, { w: 'Харків 2', q: 0 }, { w: 'Новий', q: 1 }, null, 'bad'], warehouses)
    expect(lines).toEqual([
      { warehouse: 'Київ 1', qty: 12, days: 3 },
      { warehouse: 'Львів 1', qty: 2, days: null },
      { warehouse: 'Новий', qty: 1, days: null },
    ])
    expect(stockLines(null, warehouses)).toEqual([])
    expect(stockLines([{ w: 'Київ 1', q: 1 }], undefined)).toEqual([{ warehouse: 'Київ 1', qty: 1, days: null }])
  })

  it('the shortest shipping time is taken only from warehouses that gave one', () => {
    expect(shortestDays([{ warehouse: 'a', qty: 1, days: null }, { warehouse: 'b', qty: 1, days: 5 }, { warehouse: 'c', qty: 1, days: 3 }])).toBe(3)
    expect(shortestDays([{ warehouse: 'a', qty: 1, days: null }])).toBeNull()
  })

  it('«biggest stock first» sorts by quantity, then by name as before; the default is by name', () => {
    expect(catalogQuerySchema.parse({}).sort).toBe('name')
    expect(catalogQuerySchema.safeParse({ sort: 'price; DROP' }).success).toBe(false)
    expect(catalogOrder('ours', 'qty')).toBe('p.qty_on_hand DESC, lower(p.name), p.id')
    expect(catalogOrder('supplier', 'qty')).toBe('o.total_qty DESC, lower(COALESCE(o.custom_name, o.name)), o.external_id')
    expect(catalogOrder('supplier', 'name')).toBe('lower(COALESCE(o.custom_name, o.name)), o.external_id')
  })

  it('a page row carries the warehouses of a supplier offer and the last supplier of our goods (one extra query each)', async () => {
    const PRODUCT = '55555555-5555-4555-8555-555555555555'
    query.mockImplementation(async (sql: string = '') => {
      if (sql.startsWith('SELECT count(*)::int AS n FROM products')) return { rows: [{ n: 1 }] }
      if (sql.startsWith('SELECT count(*)::int AS n FROM supplier_offers')) return { rows: [{ n: 1 }] }
      if (sql.includes("'ours' AS kind")) return { rows: [{ kind: 'ours', id: PRODUCT, name: 'Олива', price: 100, qty: 4 }] }
      if (sql.includes("'supplier' AS kind")) return { rows: [{ kind: 'supplier', id: CONN + ':A1', name: 'Фільтр', price: 200, qty: 14, supplier: 'Омега', connection_id: CONN, stock: [{ w: 'Львів 1', q: 2 }, { w: 'Київ 1', q: 12 }] }] }
      if (sql.includes('FROM supplier_warehouses')) return { rows: [{ connection_id: CONN, ...KYIV }, { connection_id: CONN, ...LVIV }] }
      if (sql.includes('FROM supply_invoice_items')) return { rows: [{ product_id: PRODUCT, supplier: 'Vitol', posted_at: new Date('2026-11-20T10:00:00Z') }] }
      return { rows: [] }
    })
    const out = await listSiteCatalog('t', 'owner', catalogQuerySchema.parse({ sort: 'qty' }))
    expect(out.rows[0]).toMatchObject({ kind: 'ours', last_supplier: 'Vitol', last_received: '2026-11-20T10:00:00.000Z' })
    expect(out.rows[1]).toMatchObject({ kind: 'supplier', supplier: 'Омега', days: 3, stock: [{ warehouse: 'Київ 1', qty: 12, days: 3 }, { warehouse: 'Львів 1', qty: 2, days: null }] })
    expect(out.rows[1]).not.toHaveProperty('connection_id')
    const invoices = query.mock.calls.find(call => String(call[0]).includes('FROM supply_invoice_items'))
    expect(String(invoices?.[0])).toContain("inv.status = 'posted' AND inv.deleted_at IS NULL")
    expect(invoices?.[1]).toEqual(['t', [PRODUCT]])
    expect(String(query.mock.calls.find(call => String(call[0]).includes("'supplier' AS kind"))?.[0])).toContain('ORDER BY o.total_qty DESC')
  })
})
