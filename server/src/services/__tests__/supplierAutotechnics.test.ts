import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
import {
  applyAutotechnicsLeadDays, autotechnicsCredentials, autotechnicsLiveNeedles, autotechnicsLogin, autotechnicsNumber, autotechnicsOffer, forgetAutotechnicsState, liveAutotechnics, nextWorkdayDays,
  refreshAutotechnicsStep, tokenExpiresAt,
} from '../supplierAutotechnics.js'
import { connectionSchema, runSupplierSync, saveConnection, searchOffers } from '../supplierApiService.js'

// 03.12.2026 (власник: «додай API від Автотехнікса, логін і пароль введу в налаштуваннях»). Опис API — api.ad.ua/swagger.
const item = (over: Record<string, unknown> = {}) => ({ itemNo: 'UFI 23.440.00', itemNo2: '', brand: 'UFI', description: 'Фільтр масляний', inStock: true,
  retail: 420, price: 301.5, stock: [{ location: 'Київ2', quantity: '4' }, { location: 'ХРК', quantity: '' }, { location: 'ДНП1', quantity: '>10' }], ...over })
const jwt = (exp: number) => 'h.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.s'
const SECRET = JSON.stringify({ login: 'shop', password: 'p4ss' })

type Call = { url: string; body: any; auth: string | null }
function adServer(handlers: Record<string, (body: any) => { status?: number; body: unknown }>) {
  const calls: Call[] = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('https://api.ad.ua', '')
    const body = JSON.parse(String(init.body ?? '{}'))
    calls.push({ url: path, body, auth: (init.headers as Record<string, string>).Authorization ?? null })
    const answer = (handlers[path] ?? (() => ({ status: 404, body: {} })))(body)
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}
const login = () => ({ body: { data: { token: jwt(Math.floor(Date.now() / 1000) + 3600), custName: 'ФОРСАЖ' } } })

describe('Autotechnics supplier: a row becomes an offer', () => {
  it('purchase is the client price (not retail), stock per warehouse, number without the brand in front', () => {
    expect(autotechnicsOffer(item())).toEqual({ external_id: 'UFI 23.440.00', number: '23.440.00', number_code: '2344000', brand: 'UFI', name: 'Фільтр масляний',
      barcode: null, image_url: null, purchase_price: 30150, retail_price: 0, stock: [{ w: 'Київ2', q: 4 }, { w: 'ДНП1', q: 10 }], total_qty: 14 })
    // Другий номер, якщо Автотехнікс його дав, — номер деталі.
    expect(autotechnicsNumber(item({ itemNo: '555 SA-3811L', itemNo2: 'SA-3811L', brand: '555' }))).toBe('SA-3811L')
    // Номер без бренду попереду лишається як є.
    expect(autotechnicsNumber(item({ itemNo: 'W79', brand: 'MANN-FILTER' }))).toBe('W79')
    // 04.12.2026: другий номер «0» — це «немає»; номер — із коду рядка без бренду або без коду імпортера.
    expect(autotechnicsNumber(item({ itemNo: 'DS DCF234K', itemNo2: '0', brand: 'DENSO' }))).toBe('DCF234K')
    expect(autotechnicsNumber(item({ itemNo: 'ASH 44-10026', itemNo2: 0, brand: 'ASHIKA' }))).toBe('44-10026')
    expect(autotechnicsNumber(item({ itemNo: 'UFI 23.440.00', itemNo2: '0', brand: 'UFI' }))).toBe('23.440.00')
    // Одна літера чи цифри попереду — частина номера, а не код імпортера.
    expect(autotechnicsNumber(item({ itemNo: 'H 7 standart s', itemNo2: '-', brand: 'OSRAM' }))).toBe('H 7 standart s')
    expect(autotechnicsNumber(item({ itemNo: '0 986 452 041', itemNo2: '', brand: 'BOSCH' }))).toBe('0 986 452 041')
    expect(autotechnicsNumber(item({ itemNo: 'COF100101S', itemNo2: '0', brand: 'CHAMPION' }))).toBe('COF100101S')
    expect(autotechnicsOffer(item({ price: 0 }))).toBeNull()
    expect(autotechnicsOffer(item({ description: '' }))).toBeNull()
    expect(autotechnicsOffer(item({ itemNo: '' }))).toBeNull()
  })

  it('keeps the login and password only as stored JSON; a broken record asks the owner to enter them', () => {
    expect(autotechnicsCredentials(SECRET)).toEqual({ login: 'shop', password: 'p4ss' })
    expect(() => autotechnicsCredentials('nonsense')).toThrow('Логін і пароль Автотехнікса не збережено')
  })

  it('reads the token lifetime from the JWT, with 5 minutes to spare; unreadable — 50 minutes', () => {
    const now = Date.UTC(2026, 11, 3, 12)
    expect(tokenExpiresAt(jwt(now / 1000 + 3600), now)).toBe(now + 55 * 60_000)
    expect(tokenExpiresAt('not-a-jwt', now)).toBe(now + 50 * 60_000)
  })
})

describe('Autotechnics login', () => {
  it('sends login, pwd and the company name; says plainly when the password is wrong or the user is blocked', async () => {
    const ok = adServer({ '/api/v2/ecom/auth/login': login })
    expect((await autotechnicsLogin({ login: 'shop', password: 'p4ss' }, { fetchImpl: ok.fetchImpl })).customer).toBe('ФОРСАЖ')
    expect(ok.calls[0].body).toEqual({ login: 'shop', pwd: 'p4ss', company: 'autotechnics' })
    const wrong = adServer({ '/api/v2/ecom/auth/login': () => ({ status: 401, body: { errors: [{ title: 'Unauthorized' }] } }) })
    await expect(autotechnicsLogin({ login: 'shop', password: 'x' }, { fetchImpl: wrong.fetchImpl })).rejects.toThrow('Автотехнікс не прийняв логін або пароль')
    const blocked = adServer({ '/api/v2/ecom/auth/login': () => ({ status: 423, body: { errors: [{ detail: 'Заблоковано' }] } }) })
    await expect(autotechnicsLogin({ login: 'shop', password: 'x' }, { fetchImpl: blocked.fetchImpl })).rejects.toThrow('Автотехнікс заблокував користувача: Заблоковано')
  })

  it('saving checks the login with Autotechnics first; a wrong password never replaces a working one', async () => {
    query.mockReset()
    const wrong = adServer({ '/api/v2/ecom/auth/login': () => ({ status: 401, body: {} }) })
    await expect(saveConnection('t', 'u', { provider: 'autotechnics', name: 'Автотехнікс', enabled: true, login: 'shop', password: 'bad1' }, { fetchImpl: wrong.fetchImpl }))
      .rejects.toThrow('Автотехнікс не прийняв логін або пароль')
    expect(query).not.toHaveBeenCalled()
    await expect(saveConnection('t', 'u', { provider: 'autotechnics', name: 'Автотехнікс', enabled: true, login: 'shop' }, {})).rejects.toThrow('Вкажіть і логін, і пароль Автотехнікса')
  })

  it('a good login is stored, the warehouses get their names, and only the login is shown back', async () => {
    query.mockReset(); forgetAutotechnicsState()
    query.mockImplementation(async (sql: string) => {
      if (/SELECT id FROM supplier_api_connections WHERE tenant_id = \$1 AND provider = \$2/.test(sql)) return { rows: [] }
      if (/SELECT id, tenant_id, api_key FROM supplier_api_connections/.test(sql)) return { rows: [{ id: 'ad', tenant_id: 't', api_key: SECRET }] }
      if (/FROM supplier_api_connections c WHERE c.tenant_id/.test(sql)) return { rows: [{ id: 'ad', provider: 'autotechnics', name: 'Автотехнікс', api_key: SECRET, meta: {}, enabled: true }] }
      return { rows: [] }
    })
    const server = adServer({ '/api/v2/ecom/auth/login': login, '/api/v2/ecom/location/list': () => ({ body: { data: { rows: [{ code: 'Київ2', name2: 'Київ, Лівий берег' }, { code: 'ХРК', name2: 'Харків' }] } } }) })
    const [shown] = await saveConnection('t', 'u', { provider: 'autotechnics', name: 'Автотехнікс', enabled: true, login: 'shop', password: 'p4ss' }, { fetchImpl: server.fetchImpl })
    const insert = query.mock.calls.find(call => String(call[0]).startsWith('INSERT INTO supplier_api_connections'))!
    expect(insert[1].slice(1, 4)).toEqual(['autotechnics', 'Автотехнікс', SECRET])
    const warehouses = query.mock.calls.find(call => String(call[0]).includes('INSERT INTO supplier_warehouses'))!
    expect(JSON.parse(warehouses[1][2])).toEqual([{ code: 'Київ2', name: 'Київ, Лівий берег', city: 'Київ,' }, { code: 'ХРК', name: 'Харків', city: 'Харків' }])
    expect(server.calls[1]).toMatchObject({ url: '/api/v2/ecom/location/list', body: { page: 1 } })
    expect(server.calls[1].auth).toMatch(/^Bearer h\./)
    // Короткий логін (до 4 знаків) не показується навіть частково — як у GPL.
    expect(shown.key_hint).toBe('логін …')
    expect(JSON.stringify(shown)).not.toContain('p4ss')
    expect(connectionSchema.safeParse({ provider: 'autotechnics', login: 'shop', password: 'p4ss' }).success).toBe(true)
  })
})

describe('Autotechnics live search from the order form', () => {
  beforeEach(() => { query.mockReset(); forgetAutotechnicsState() })
  const connected = (extra: (sql: string, values: unknown[]) => { rows: unknown[] } | undefined = () => undefined) => query.mockImplementation(async (sql: string, values: unknown[]) => {
    const own = extra(String(sql), values)
    if (own) return own
    if (/provider = 'autotechnics' AND enabled/.test(sql)) return { rows: [{ id: 'ad', tenant_id: 't', api_key: SECRET }] }
    if (/calls_hour_count/.test(sql)) return { rows: [{ id: 'ad' }] }
    return { rows: [] }
  })

  it('asks Autotechnics, writes what it found, and shows analogs found by the OE number too', async () => {
    const analog = { connection_id: 'ad', supplier: 'Автотехнікс', supplier_id: null, external_id: 'FILTRON OP 557', number: 'OP 557', brand: 'FILTRON', name: 'Фільтр масляний',
      image_url: null, purchase_price: 25000, retail_price: 32500, stock: [{ w: 'Київ2', q: 2 }], total_qty: 2, product_id: null, updated_at: '2026-12-03T10:00:00Z' }
    connected(sql => /o.external_id = ANY\(\$3::text\[\]\)/.test(sql) ? { rows: [analog] } : undefined)
    const server = adServer({ '/api/v2/ecom/auth/login': login,
      '/api/v2/ecom/item/search': () => ({ body: { data: { rows: [item(), item({ itemNo: 'FILTRON OP 557', brand: 'FILTRON', price: 250 })], total: 2 } } }) })
    const found = await searchOffers('t', '23.440.00', true, { fetchImpl: server.fetchImpl })
    expect(server.calls.map(call => call.url)).toEqual(['/api/v2/ecom/auth/login', '/api/v2/ecom/item/search'])
    expect(server.calls[1].body).toEqual({ code: '2344000' })
    const write = query.mock.calls.find(call => String(call[0]).startsWith('INSERT INTO supplier_offers'))!
    const written = JSON.parse(String(write[1][2]))
    expect(written.map((offer: any) => offer.external_id)).toEqual(['UFI 23.440.00', 'FILTRON OP 557'])
    // Ціна продажу — за єдиною сіткою (без правил +30%, вгору до 5 грн): 301,50 → 391,95 → 395.
    expect(written[0]).toMatchObject({ purchase_price: 30150, retail_price: 39500 })
    expect(found.map(row => row.external_id)).toEqual(['FILTRON OP 557'])
    expect(found[0].purchase_price).toBe(25000)
  })

  it('the Autotechnics code with a maker word in front ("ASH 44-13020") asks the number itself; a short prefix (OX 123/1D) stays', async () => {
    // 10.12.2026 (власник: «ASH 44-13020 … з Техніксу не підтягнуло»): перший запит ішов на «ASH4413020».
    connected()
    const server = adServer({ '/api/v2/ecom/auth/login': login, '/api/v2/ecom/item/search': () => ({ body: { data: { rows: [] } } }) })
    await searchOffers('t', 'ASH 44-13020', true, { fetchImpl: server.fetchImpl })
    expect(server.calls.filter(call => call.url === '/api/v2/ecom/item/search').map(call => call.body)).toEqual([{ code: '4413020' }])
    expect(autotechnicsLiveNeedles('ASH 44-13020', ['ASH4413020', '4413020'], ['ASH'])).toEqual(['4413020'])
    expect(autotechnicsLiveNeedles('OX 123/1D', ['OX1231D', '1231D'], ['OX'])).toEqual(['OX1231D', '1231D'])
    expect(autotechnicsLiveNeedles('23.440.00', ['2344000'], [])).toEqual(['2344000'])
  })

  it('the same number is not asked again for 10 minutes, and the token is reused', async () => {
    connected()
    const server = adServer({ '/api/v2/ecom/auth/login': login, '/api/v2/ecom/item/search': () => ({ body: { data: { rows: [item()] } } }) })
    const write = vi.fn(async () => undefined)
    await liveAutotechnics('t', ['2344000'], write, { fetchImpl: server.fetchImpl })
    await liveAutotechnics('t', ['2344000'], write, { fetchImpl: server.fetchImpl })
    await liveAutotechnics('t', ['W79'], write, { fetchImpl: server.fetchImpl })
    expect(server.calls.map(call => call.url)).toEqual(['/api/v2/ecom/auth/login', '/api/v2/ecom/item/search', '/api/v2/ecom/item/search'])
  })

  it('a failure at Autotechnics never breaks the search: the reason goes to the settings, the database still answers', async () => {
    connected()
    const server = adServer({ '/api/v2/ecom/auth/login': () => ({ status: 401, body: {} }) })
    expect(await searchOffers('t', '23.440.00', false, { fetchImpl: server.fetchImpl })).toEqual([])
    const error = query.mock.calls.find(call => String(call[0]).startsWith('UPDATE supplier_api_connections SET last_error'))!
    expect(error[1][1]).toBe('Пошук: Автотехнікс не прийняв логін або пароль')
  })

  it('without the request permit (limit) Autotechnics is not asked at all', async () => {
    connected(sql => /calls_hour_count/.test(sql) ? { rows: [] } : undefined)
    const server = adServer({ '/api/v2/ecom/auth/login': login })
    await liveAutotechnics('t', ['2344000'], vi.fn(), { fetchImpl: server.fetchImpl })
    expect(server.calls).toEqual([])
  })

  it('an expired token is renewed once, without passing 401 to the web', async () => {
    connected()
    let searches = 0
    const server = adServer({ '/api/v2/ecom/auth/login': login,
      '/api/v2/ecom/item/search': () => (++searches === 1 ? { status: 401, body: {} } : { body: { data: { rows: [item()] } } }) })
    const result = await liveAutotechnics('t', ['2344000'], vi.fn(async () => undefined), { fetchImpl: server.fetchImpl })
    expect(result?.externalIds).toEqual(['UFI 23.440.00'])
    expect(server.calls.map(call => call.url)).toEqual(['/api/v2/ecom/auth/login', '/api/v2/ecom/item/search', '/api/v2/ecom/auth/login', '/api/v2/ecom/item/search'])
  })
})

describe('Autotechnics: the scheduler refreshes what was found', () => {
  beforeEach(() => { query.mockReset(); forgetAutotechnicsState() })

  it('asks item/list for the oldest 100 of OUR cards, zeroes what Autotechnics no longer has, then links to our cards', async () => {
    let batch = 0
    query.mockImplementation(async (sql: string) => {
      if (/SELECT o.external_id FROM supplier_offers o LEFT JOIN supplier_offer_seen/.test(sql)) return { rows: ++batch === 1 ? [{ external_id: 'UFI 23.440.00' }, { external_id: 'OLD 1' }] : [] }
      if (/calls_hour_count/.test(sql)) return { rows: [{ id: 'ad' }] }
      return { rows: [] }
    })
    const server = adServer({ '/api/v2/ecom/auth/login': login, '/api/v2/ecom/item/list': () => ({ body: { data: { rows: [item()] } } }) })
    const write = vi.fn(async () => undefined), link = vi.fn(async () => undefined), categorize = vi.fn(async () => undefined)
    const result = await refreshAutotechnicsStep({ id: 'ad', tenant_id: 't', api_key: SECRET, last_full_sync_at: null }, write, { link, categorize }, { fetchImpl: server.fetchImpl })
    expect(result).toMatchObject({ refreshed: 1, missing: 1, linked: true })
    expect(server.calls[1]).toMatchObject({ url: '/api/v2/ecom/item/list', body: { page: 1, items: ['UFI 23.440.00', 'OLD 1'] } })
    // 04.12.2026: решту товарів оновлює добовий прайс — тут лише привʼязані до наших карток.
    const pick = query.mock.calls.find(call => /SELECT o.external_id FROM supplier_offers o LEFT JOIN supplier_offer_seen/.test(String(call[0])))!
    expect(String(pick[0])).toContain('o.product_id IS NOT NULL')
    const zero = query.mock.calls.find(call => String(call[0]).includes("stock = '[]'::jsonb, total_qty = 0"))!
    expect(zero[1]).toEqual(['ad', ['OLD 1']])
    expect(link).toHaveBeenCalledTimes(1)
    expect(categorize).toHaveBeenCalledTimes(1)
  })

  it('between daily price downloads the scheduler asks Autotechnics nothing when nothing is due — no paged price list', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/FROM supplier_api_connections WHERE enabled/.test(sql)) return { rows: [{ id: 'ad', tenant_id: 't', provider: 'autotechnics', api_key: SECRET, sync_page: 1, sync_started_at: null,
        last_full_sync_at: new Date().toISOString(), meta: { price_downloaded_at: new Date().toISOString() } }] }
      return { rows: [] }
    })
    const fetchImpl = vi.fn() as unknown as typeof fetch
    const [result] = await runSupplierSync({ fetchImpl })
    expect(result).toMatchObject({ id: 'ad', refreshed: { refreshed: 0, missing: 0 }, crosses: { fetched: 0 } })
    expect(result).not.toHaveProperty('price')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  // 04.12.2026, слово власника: «з понеділка по пʼятницю доставка 1 день (з пʼятниці на суботу теж 1 день),
  // у суботу — на понеділок, тобто 2 дні».
  it('lead time: Monday to Friday 1 day, Saturday 2 days (to Monday), Sunday 1 day; by Kyiv time', () => {
    const at = (iso: string) => nextWorkdayDays(Date.parse(iso))
    expect([at('2026-12-03T10:00:00Z'), at('2026-12-04T10:00:00Z'), at('2026-12-05T10:00:00Z'), at('2026-12-06T10:00:00Z'), at('2026-12-07T10:00:00Z')])
      .toEqual([1, 1, 2, 1, 1]) // чт, пт, сб, нд, пн
    // Пʼятниця 23:30 за UTC — це вже субота 01:30 у Києві.
    expect(at('2026-12-04T23:30:00Z')).toBe(2)
  })

  it('the scheduler puts that number into every Autotechnics warehouse; changed — the site sees it', async () => {
    query.mockImplementation(async (sql: string) => ({ rows: /UPDATE supplier_warehouses SET days_to_ship/.test(sql) ? [{ id: 'w1' }] : [] }))
    expect(await applyAutotechnicsLeadDays('ad', Date.parse('2026-12-05T10:00:00Z'))).toBe(2)
    const set = query.mock.calls.find(call => String(call[0]).includes('UPDATE supplier_warehouses SET days_to_ship'))!
    expect(set[1]).toEqual(['ad', 2])
    expect(String(set[0])).toContain('days_to_ship IS DISTINCT FROM $2')
    expect(query.mock.calls.some(call => String(call[0]).includes('UPDATE supplier_offers SET updated_at = now() WHERE connection_id = $1 AND total_qty > 0'))).toBe(true)
    query.mockReset()
    query.mockResolvedValue({ rows: [] })
    await refreshAutotechnicsStep({ id: 'ad', tenant_id: 't', api_key: SECRET, last_full_sync_at: new Date().toISOString() }, vi.fn(), { link: vi.fn(), categorize: vi.fn() }, { now: Date.parse('2026-12-05T10:00:00Z') })
    expect(query.mock.calls[0][1]).toEqual(['ad', 2])
  })

  it('the database allows the new provider (migration)', () => {
    const sql = readFileSync(new URL('../../../../supabase/migrations/20261203120000_supplier_autotechnics.sql', import.meta.url), 'utf8')
    expect(sql).toContain("CHECK (provider IN ('omega', 'gpl', 'autotechnics'))")
  })
})
