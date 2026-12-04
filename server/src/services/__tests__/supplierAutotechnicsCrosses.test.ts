import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query }, runTransaction: async (work: (client: { query: typeof query }) => unknown) => work({ query }) }))
import { forgetAutotechnicsState, liveAutotechnics, normalizeStock, warehouseLookup } from '../supplierAutotechnics.js'
import {
  AUTOTECHNICS_CROSSES_PER_RUN, AUTOTECHNICS_CROSS_TYPE, autotechnicsCrossSet, fetchAutotechnicsCrosses, saveAutotechnicsCrosses, syncAutotechnicsCrossesStep,
} from '../supplierAutotechnicsCrosses.js'
import { searchCrosses } from '../supplierCrosses.js'
import type { OfferRow } from '../supplierApiService.js'

// 04.12.2026, слово власника: «у Автотехнікса теж мають бути крос-номери й працювати, як омегівські; і розділити, як
// в Омезі, — колодки до колодок, щоб до колодок не підвʼязались кроси масляного фільтра».
const offer = (external: string, number: string, brand: string, name: string): OfferRow => ({ external_id: external, number, number_code: number.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
  brand, name, barcode: null, image_url: null, purchase_price: 10000, retail_price: 0, stock: [], total_qty: 0 })
const SECRET = JSON.stringify({ login: 'shop', password: 'p4ss' })
const jwt = (exp: number) => 'h.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.s'
const item = (itemNo: string, brand: string, description: string) => ({ itemNo, itemNo2: '', brand, description, inStock: true, retail: 400, price: 300, stock: [{ location: 'Київ1', quantity: '2' }] })

describe('Autotechnics crosses from the search answer', () => {
  it('the searched number gets the other numbers as crosses — only the same kind of part (no pads for an oil filter)', () => {
    const set = autotechnicsCrossSet('2344000', [
      offer('UFI 23.440.00', '23.440.00', 'UFI', 'Фільтр масляний'),
      offer('FILTRON OP 557', 'OP 557', 'FILTRON', 'Фільтр масляний'),
      offer('KNECHT OC 90', 'OC 90', 'KNECHT', 'Фільтр оливи Knecht'),
      offer('BREMBO P 85 020', 'P 85 020', 'BREMBO', 'Колодки гальмівні передні'),
      offer('MANN W 79 air', 'C 2201', 'MANN', 'Фільтр повітряний'),
      offer('FILTRON OP 557 b', 'OP 557', 'filtron', 'Фільтр масляний'),
      offer('NONAME 1', 'ZX-1', '', 'Запчастина'),
    ])
    expect(set.crosses.get('UFI 23.440.00')).toEqual([
      { code: 'OP 557', code_key: 'OP557', brand: 'FILTRON', replacement_type: AUTOTECHNICS_CROSS_TYPE },
      { code: 'OC 90', code_key: 'OC90', brand: 'KNECHT', replacement_type: AUTOTECHNICS_CROSS_TYPE },
      // Невідомий вид — не заважаємо (як в Омеги).
      { code: 'ZX-1', code_key: 'ZX1', brand: '', replacement_type: AUTOTECHNICS_CROSS_TYPE },
    ])
    expect([...set.crosses.keys()]).toEqual(['UFI 23.440.00'])
    expect(set.oe).toEqual([])
  })

  it('a car maker OE number that no found item carries becomes their OE number — again only for the same kind of part', () => {
    const set = autotechnicsCrossSet('1520831U0B', [
      offer('UFI 23.440.00', '23.440.00', 'UFI', 'Фільтр масляний'),
      offer('FILTRON OP 557', 'OP 557', 'FILTRON', 'Фільтр масляний'),
      offer('BREMBO P 85 020', 'P 85 020', 'BREMBO', 'Колодки гальмівні'),
    ])
    expect(set.crosses.size).toBe(0)
    expect(set.oe).toEqual([
      { external_id: 'UFI 23.440.00', code: '1520831U0B', code_key: '1520831U0B' },
      { external_id: 'FILTRON OP 557', code: '1520831U0B', code_key: '1520831U0B' },
    ])
    // Короткий номер — не OE (надто легко збігається).
    expect(autotechnicsCrossSet('W79', [offer('A', 'OP 557', 'F', 'Фільтр масляний')]).oe).toEqual([])
  })
})

describe('Autotechnics crosses: saved like Omega crosses', () => {
  beforeEach(() => { query.mockReset(); query.mockResolvedValue({ rows: [] }); forgetAutotechnicsState() })

  it('replaces the crosses of the item, marks it checked, adds OE numbers only to items we have', async () => {
    const set = autotechnicsCrossSet('2344000', [offer('UFI 23.440.00', '23.440.00', 'UFI', 'Фільтр масляний'), offer('FILTRON OP 557', 'OP 557', 'FILTRON', 'Фільтр масляний')])
    await saveAutotechnicsCrosses({ id: 'ad', tenant_id: 't' }, { ...set, oe: [{ external_id: 'FILTRON OP 557', code: 'X1234', code_key: 'X1234' }] }, ['OTHER'])
    const sqls = query.mock.calls.map(call => String(call[0]).trim().split(/\s+/).slice(0, 3).join(' '))
    expect(sqls).toEqual(['DELETE FROM supplier_offer_crosses', 'INSERT INTO supplier_offer_crosses', 'UPDATE supplier_offers SET',
      'DELETE FROM supplier_offer_crosses', 'UPDATE supplier_offers SET', 'INSERT INTO supplier_offer_oe'])
    expect(JSON.parse(String(query.mock.calls[1][1][3]))).toEqual([{ code: 'OP 557', code_key: 'OP557', brand: 'FILTRON', replacement_type: AUTOTECHNICS_CROSS_TYPE }])
    expect(String(query.mock.calls[5][0])).toContain('WHERE EXISTS (SELECT 1 FROM supplier_offers o')
  })

  it('live search from the order form saves the analogs as crosses right away', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/provider = 'autotechnics' AND enabled/.test(sql)) return { rows: [{ id: 'ad', tenant_id: 't', api_key: SECRET }] }
      if (/calls_hour_count/.test(sql)) return { rows: [{ id: 'ad' }] }
      return { rows: [] }
    })
    const fetchImpl = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/auth/login')
      ? { data: { token: jwt(Math.floor(Date.now() / 1000) + 3600) } }
      : { data: { rows: [item('UFI 23.440.00', 'UFI', 'Фільтр масляний'), item('FILTRON OP 557', 'FILTRON', 'Фільтр масляний'), item('BREMBO P 85 020', 'BREMBO', 'Колодки гальмівні')] } }))) as unknown as typeof fetch
    await liveAutotechnics('t', ['2344000'], vi.fn(async () => undefined), { fetchImpl })
    const insert = query.mock.calls.find(call => String(call[0]).includes('INSERT INTO supplier_offer_crosses'))!
    expect(insert[1][2]).toBe('UFI 23.440.00')
    expect(JSON.parse(String(insert[1][3])).map((row: { code: string }) => row.code)).toEqual(['OP 557'])
  })

  it('crosses for one item: asks by its number, writes the fresh offers, marks checked even with no analogs', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/SELECT number FROM supplier_offers/.test(sql)) return { rows: [{ number: '23.440.00' }] }
      if (/calls_hour_count/.test(sql)) return { rows: [{ id: 'ad' }] }
      return { rows: [] }
    })
    const bodies: unknown[] = []
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(url.endsWith('/auth/login') ? { data: { token: jwt(Math.floor(Date.now() / 1000) + 3600) } } : { data: { rows: [] } }))
    }) as unknown as typeof fetch
    const write = vi.fn(async () => undefined)
    expect(await fetchAutotechnicsCrosses({ id: 'ad', tenant_id: 't', api_key: SECRET }, 'UFI 23.440.00', write, { fetchImpl })).toBe(true)
    expect(bodies[1]).toEqual({ code: '23.440.00' })
    expect(write).not.toHaveBeenCalled()
    expect(query.mock.calls.some(call => String(call[0]).includes('SET crosses_checked_at = now()') && call[1][1] === 'UFI 23.440.00')).toBe(true)
  })

  // 04.12.2026, слово власника: «вмикаємо викачування кросів — програма йде по артикулах, але так, щоб не отримати бан».
  it('in the background — ALL items: our cards first, then in stock, then the rest; at most 10 per run; no permit — stops', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/AND crosses_checked_at IS NULL\s+ORDER BY/.test(sql)) return { rows: [{ external_id: 'UFI 23.440.00' }] }
      if (/SELECT number FROM supplier_offers/.test(sql)) return { rows: [{ number: '23.440.00' }] }
      return { rows: [] } // takeCall: ліміт вичерпано
    })
    const fetchImpl = vi.fn() as unknown as typeof fetch
    expect(await syncAutotechnicsCrossesStep({ id: 'ad', tenant_id: 't', api_key: SECRET }, vi.fn(), { fetchImpl })).toEqual({ fetched: 0, stopped: 'limit' })
    expect(fetchImpl).not.toHaveBeenCalled()
    const pick = query.mock.calls.find(call => /AND crosses_checked_at IS NULL\s+ORDER BY/.test(String(call[0])))!
    expect(String(pick[0])).not.toContain('product_id IS NOT NULL AND')
    expect(String(pick[0])).toContain('ORDER BY (product_id IS NOT NULL) DESC, (total_qty > 0) DESC')
    expect(pick[1]).toEqual(['ad', AUTOTECHNICS_CROSSES_PER_RUN])
    expect(AUTOTECHNICS_CROSSES_PER_RUN * 12).toBeLessThanOrEqual(120) // запитів на годину — менше половини ліміту 250
  })

  it('Autotechnics says «wait» or blocks — crosses pause for an hour; while paused nothing is asked', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/AND crosses_checked_at IS NULL\s+ORDER BY/.test(sql)) return { rows: [{ external_id: 'A' }, { external_id: 'B' }] }
      if (/SELECT number FROM supplier_offers/.test(sql)) return { rows: [{ number: '23.440.00' }] }
      if (/calls_hour_count/.test(sql)) return { rows: [{ id: 'ad' }] }
      return { rows: [] }
    })
    const fetchImpl = vi.fn(async (url: string) => url.endsWith('/auth/login')
      ? new Response(JSON.stringify({ data: { token: jwt(Math.floor(Date.now() / 1000) + 3600) } }))
      : new Response('{}', { status: 429 })) as unknown as typeof fetch
    const now = Date.parse('2026-12-04T10:00:00Z')
    expect(await syncAutotechnicsCrossesStep({ id: 'ad', tenant_id: 't', api_key: SECRET }, vi.fn(), { fetchImpl, now })).toEqual({ fetched: 0, stopped: 'paused' })
    const pause = query.mock.calls.find(call => String(call[0]).includes('crosses_paused_until'))!
    expect(pause[1][1]).toContain('Кроси на паузі на годину')
    expect(pause[1][2]).toBe('2026-12-04T11:00:00.000Z')
    const calls = (fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length
    expect(await syncAutotechnicsCrossesStep({ id: 'ad', tenant_id: 't', api_key: SECRET, meta: { crosses_paused_until: '2026-12-04T11:00:00.000Z' } }, vi.fn(), { fetchImpl, now: now + 30 * 60_000 }))
      .toEqual({ fetched: 0, stopped: 'paused' })
    expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(calls)
  })
})

describe('«Analogs» in the order form ask each supplier its own way', () => {
  beforeEach(() => { query.mockReset(); forgetAutotechnicsState() })

  it('an Autotechnics item is asked through Autotechnics search, never through the Omega cross method; GPL is not asked', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/SELECT o.connection_id, o.external_id, o.crosses_checked_at/.test(sql)) return { rows: [
        { connection_id: 'ad', external_id: 'UFI 23.440.00', crosses_checked_at: null, tenant_id: 't', api_key: SECRET, provider: 'autotechnics' },
        { connection_id: 'gpl', external_id: '77', crosses_checked_at: null, tenant_id: 't', api_key: SECRET, provider: 'gpl' }] }
      if (/SELECT number FROM supplier_offers/.test(sql)) return { rows: [{ number: '23.440.00' }] }
      if (/calls_hour_count/.test(sql)) return { rows: [{ id: 'x' }] }
      if (/markup_rules|FROM settings|tenant_settings/.test(sql)) return { rows: [] }
      return { rows: [] }
    })
    const urls: string[] = []
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url)
      return new Response(JSON.stringify(url.endsWith('/auth/login') ? { data: { token: jwt(Math.floor(Date.now() / 1000) + 3600) } } : { data: { rows: [] } }))
    }) as unknown as typeof fetch
    const result = await searchCrosses('t', '23.440.00', false, { fetchImpl })
    expect(urls).toEqual(['https://api.ad.ua/api/v2/ecom/auth/login', 'https://api.ad.ua/api/v2/ecom/item/search'])
    expect(result.pending).toBe(false)
  })
})

describe('warehouse names become warehouse codes', () => {
  it('the search answer and the price use the codes from the warehouse list (lead time is found by code)', () => {
    const lookup = warehouseLookup([{ code: 'КИЕВ1', name: 'Київ1' }, { code: 'ДНЕПР1', name: 'ДНП1' }])
    const [row] = normalizeStock([{ ...offer('A', 'A1', 'B', 'Фільтр'), stock: [{ w: 'Київ1', q: 2 }, { w: 'КИЕВ1', q: 1 }, { w: 'Невідомий', q: 3 }] }], lookup)
    expect(row.stock).toEqual([{ w: 'КИЕВ1', q: 3 }, { w: 'Невідомий', q: 3 }])
  })
})
