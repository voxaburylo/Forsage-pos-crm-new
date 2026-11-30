import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query }, runTransaction: async (work: (client: { query: typeof query }) => unknown) => work({ query }) }))
import { searchCrosses } from '../supplierCrosses.js'

// 30.11.2026, власник: «вбив артикул — і показують, на якому складі є товар: на нашому, на Омезі чи на GPL, назва товару —
// щоб менеджеру з підбору запчастин було зручно й швидко».
const OMEGA = '11111111-1111-4111-8111-111111111111', GPL = '22222222-2222-4222-8222-222222222222'

describe('analogs carry whose they are and the warehouses', () => {
  beforeEach(() => query.mockReset())

  it('each supplier analog: supplier name, its warehouses with stock and days; hidden goods are not suggested', async () => {
    query.mockImplementation(async (sql: string = '') => {
      if (sql.includes('o.crosses_checked_at, c.tenant_id')) return { rows: [] }
      if (sql.includes('FROM supplier_offer_crosses x')) return { rows: [{ code: 'OC 90', code_key: 'OC90', brand: 'KNECHT', replacement_type: null, src_name: 'Фільтр масляний', own_name: null }] }
      if (sql.startsWith('SELECT name FROM products')) return { rows: [] }
      if (sql.includes('qty_on_hand, retail_price, regexp_replace')) return { rows: [{ id: 'p1', name: 'Фільтр масляний KNECHT OC 90', sku: 'OC 90', qty_on_hand: '2', retail_price: '30000', sku_key: 'OC90' }] }
      if (sql.includes('c.name AS supplier_name')) return { rows: [
        { number_code: 'OC90', connection_id: OMEGA, supplier_name: 'Омега', supplier_id: 's-omega', external_id: '101', number: 'OC 90', brand: 'KNECHT', name: 'Фільтр масляний OC 90', retail_price: '28500', purchase_price: '19800', total_qty: '30', stock: [{ w: 'Львів 2', q: 25 }, { w: 'Київ 1', q: 5 }] },
        { number_code: 'OC90', connection_id: GPL, supplier_name: 'GPL', supplier_id: null, external_id: 'g7', number: 'OC90', brand: 'Knecht', name: 'Фільтр оливи OC90', retail_price: '29000', purchase_price: '20000', total_qty: '6', stock: [{ w: 'ПЛТВ', q: 6 }] },
      ] }
      if (sql.includes('FROM supplier_warehouses')) return { rows: [
        { connection_id: OMEGA, code: 'Київ 1', name: 'Київ 1', days_to_ship: 3, is_active: true },
        { connection_id: OMEGA, code: 'Львів 2', name: 'Львів 2', days_to_ship: null, is_active: true },
        { connection_id: GPL, code: 'ПЛТВ', name: 'ПЛТВ', days_to_ship: 3, is_active: true },
      ] }
      return { rows: [] }
    })
    const answer = await searchCrosses('t', 'W712/95', false)
    expect(answer.crosses).toHaveLength(1)
    const [cross] = answer.crosses
    expect(cross.ours).toEqual([{ id: 'p1', name: 'Фільтр масляний KNECHT OC 90', sku: 'OC 90', qty_on_hand: 2, retail_price: 30000 }])
    expect(cross.supplier.map(offer => [offer.supplier, offer.supplier_id, offer.stock])).toEqual([
      ['Омега', 's-omega', [{ warehouse: 'Львів 2', city: null, qty: 25, days_to_ship: null }, { warehouse: 'Київ 1', city: null, qty: 5, days_to_ship: 3 }]],
      ['GPL', null, [{ warehouse: 'ПЛТВ', city: null, qty: 6, days_to_ship: 3 }]],
    ])
    expect(cross.supplier[0]).not.toHaveProperty('purchase_price') // касир не бачить закупки
    const offers = String(query.mock.calls.find(call => String(call[0]).includes('c.name AS supplier_name'))?.[0])
    expect(offers).toContain('NOT o.hidden')
    expect(offers).toContain('COALESCE(o.custom_price, o.retail_price) AS retail_price')
  })
})
