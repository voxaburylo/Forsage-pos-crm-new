import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
vi.mock('../../db/pg.js', () => ({ pool: { query: vi.fn() } }))
import { COPY_PAGE, copyRow, parseCopyRequest, priceCopyChanges, priceCopyHead, priceCopyPage } from '../supplierPriceCopy.js'

// 04.12.2026 (власник: «номенклатура має підтягуватись без інтернету із завантаженого прайса Автотехнікса»).
const CONNECTION = '279d782a-0000-4000-8000-000000000001'
const dbRow = (over: Record<string, unknown> = {}) => ({
  connection_id: CONNECTION, external_id: 'x1', number: 'W 79', number_code: 'W79', brand: 'MANN-FILTER', name: 'Фільтр масляний s',
  barcode: '4011558700706', image_url: null, purchase_price: '22000', retail_price: '31500', stock: [{ w: 'Київ 6', q: 5 }, { w: 'Харків 1', q: 0 }],
  total_qty: 5, product_id: null, hidden: false, ...over,
})

describe('the copy of supplier prices for the main PC', () => {
  it('a row keeps what the order form needs, in short field names; empty warehouses are dropped', () => {
    expect(copyRow(dbRow())).toEqual({ c: CONNECTION, e: 'x1', n: 'W 79', k: 'W79', b: 'MANN-FILTER', t: 'Фільтр масляний s', bc: '4011558700706', i: null,
      p: 22000, r: 31500, s: [{ w: 'Київ 6', q: 5 }], q: 5, pid: null })
    expect(copyRow(dbRow({ hidden: true, stock: null })).h).toBe(true)
    expect(copyRow(dbRow({ stock: 'broken' })).s).toEqual([])
  })

  it('the head lists enabled suppliers, their warehouses and the time of the base', async () => {
    const texts: string[] = []
    const head = await priceCopyHead('t', async (text) => {
      texts.push(text)
      if (text.includes('supplier_api_connections')) return { rows: [{ id: CONNECTION, name: 'Автотехнікс', supplier_id: 'sup-1', provider: 'autotechnics', total: '110462' }] }
      if (text.includes('supplier_warehouses')) return { rows: [{ connection_id: CONNECTION, code: 'Київ 6', name: 'Київ 6 s', city: 'Київ', days_to_ship: 1, is_active: true }] }
      return { rows: [{ now: '2026-12-04 14:20:01.123456+00' }] }
    })
    expect(head).toEqual({ now: '2026-12-04 14:20:01.123456+00', page: COPY_PAGE, max_per_connection: 300000,
      connections: [{ id: CONNECTION, name: 'Автотехнікс', supplier_id: 'sup-1', provider: 'autotechnics', total: 110462 }],
      // 05.12.2026: назва складу їде в копію — головний ПК показує її замість коду й зливає дублі.
      warehouses: [{ c: CONNECTION, w: 'Київ 6', n: 'Київ 6 s', city: 'Київ', d: 1, a: true }] })
    // Лише ввімкнені підключення; ключ постачальника не читається взагалі.
    expect(texts[0]).toContain('AND enabled')
    expect(texts.join(' ')).not.toMatch(/api_key/)
  })

  it('a full pass goes by the primary key, page after page, without hidden rows', async () => {
    const seen: Array<{ text: string; values: unknown[] }> = []
    const first = await priceCopyPage('t', CONNECTION, '', async (text, values) => { seen.push({ text, values }); return { rows: [dbRow({ external_id: 'a' }), dbRow({ external_id: 'b' })] } }, 2)
    expect(first.rows.map(row => row.e)).toEqual(['a', 'b'])
    expect(first.next).toBe('b')
    expect(seen[0].values).toEqual(['t', CONNECTION, ''])
    expect(seen[0].text).toContain('o.connection_id = $2 AND o.tenant_id = $1 AND o.external_id > $3 AND NOT o.hidden')
    expect(seen[0].text).toContain('ORDER BY o.external_id LIMIT 2')
    // Неповна порція — кінець прайсу.
    const last = await priceCopyPage('t', CONNECTION, 'b', async () => ({ rows: [dbRow({ external_id: 'c' })] }), 2)
    expect(last.next).toBeNull()
    // Порція ніколи не більша за домовлену — хоч би що просили.
    await priceCopyPage('t', CONNECTION, '', async (text) => { expect(text).toContain('LIMIT ' + COPY_PAGE); return { rows: [] } }, 999_999)
  })

  it('changes come by the time index; the cursor keeps the time exactly as the base gave it', async () => {
    const seen: Array<{ text: string; values: unknown[] }> = []
    const answer = await priceCopyChanges('t', '2026-12-04 10:00:00.000001+00', null, async (text, values) => {
      seen.push({ text, values })
      return { rows: [dbRow({ external_id: 'a', cursor_at: '2026-12-04 11:00:00.123456+00' }), dbRow({ external_id: 'b', hidden: true, cursor_at: '2026-12-04 11:00:00.123457+00' })] }
    }, 2)
    expect(seen[0].values).toEqual(['t', '2026-12-04 10:00:00.000001+00', null, null, null])
    expect(seen[0].text).toContain('ORDER BY o.updated_at, o.connection_id, o.external_id')
    // Приховані — з позначкою, щоб головний ПК прибрав їх із копії.
    expect(answer.rows.map(row => row.h)).toEqual([undefined, true])
    expect(answer.next).toEqual({ u: '2026-12-04 11:00:00.123457+00', c: CONNECTION, e: 'b' })
    await priceCopyChanges('t', '2026-12-04 10:00:00+00', answer.next, async (_text, values) => { expect(values.slice(2)).toEqual(['2026-12-04 11:00:00.123457+00', CONNECTION, 'b']); return { rows: [] } })
  })

  it('reads the request of the main PC and refuses anything odd', () => {
    expect(parseCopyRequest({ mode: 'head' })).toEqual({ mode: 'head' })
    expect(parseCopyRequest({ mode: 'full', connection: CONNECTION })).toEqual({ mode: 'full', connection: CONNECTION, after: '' })
    expect(parseCopyRequest({ mode: 'full', connection: CONNECTION, after: 'ITEM-77s' })).toEqual({ mode: 'full', connection: CONNECTION, after: 'ITEM-77s' })
    expect(parseCopyRequest({ mode: 'full', connection: 'not-a-uuid' })).toBeNull()
    expect(parseCopyRequest({ mode: 'full', connection: CONNECTION, after: 'x'.repeat(201) })).toBeNull()
    expect(parseCopyRequest({ mode: 'changes', since: '2026-12-04 10:00:00.5+00' })).toEqual({ mode: 'changes', since: '2026-12-04 10:00:00.5+00', after: null })
    expect(parseCopyRequest({ mode: 'changes', since: '2026-12-04T10:00:00.000Z', u: '2026-12-04 11:00:00.123457+00', c: CONNECTION, e: 'b' }))
      .toEqual({ mode: 'changes', since: '2026-12-04T10:00:00.000Z', after: { u: '2026-12-04 11:00:00.123457+00', c: CONNECTION, e: 'b' } })
    expect(parseCopyRequest({ mode: 'changes', since: "now()'; drop table s" })).toBeNull()
    expect(parseCopyRequest({ mode: 'changes', since: '2026-12-04 10:00:00+00', u: '2026-12-04 11:00:00+00' })).toBeNull()
    expect(parseCopyRequest({ mode: 'everything' })).toBeNull()
    expect(parseCopyRequest({})).toBeNull()
  })

  it('the route is for the main PC only (its own key) and only reads', () => {
    const routes = readFileSync(path.join(__dirname, '..', '..', 'routes', 'tillDevice.ts'), 'utf8')
    expect(routes).toContain("tillDeviceRouter.get('/supplier-price-copy', requireTillDevice,")
    const service = readFileSync(path.join(__dirname, '..', 'supplierPriceCopy.ts'), 'utf8')
    expect(service).not.toMatch(/INSERT |UPDATE |DELETE /)
  })
})
