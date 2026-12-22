import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { accessHint, cleanAccess, SUPPLIER_ACCESS_FILE, SupplierAccessStore } from '../src/supplierDirect/accessStore'
import { autotechnicsOffer, autotechnicsPartNumber, nextWorkdayDays } from '../src/supplierDirect/autotechnics'
import { registerSupplierAccessChannels, SUPPLIER_ACCESS_REMOVE, SUPPLIER_ACCESS_SAVE, SUPPLIER_ACCESS_STATUS } from '../src/supplierDirect/channels'
import { DirectSupplierSearch, LIVE_REPEAT_MS } from '../src/supplierDirect/liveSearch'
import { supplierRetail } from '../src/supplierDirect/retail'
import { mergeLiveOffers, registerSupplierOffersRelay, SUPPLIER_OFFERS_CHANNEL } from '../src/link/supplierOffersRelay'
import { isLanProxyChannel } from '../src/lan/localNetwork'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'

// 07.12.2026, пакет 181 (слова власника: «програми повинні працювати напряму без версель», «роби роботу без інтернета
// також»): головний ПК сам ходить до Автотехнікса своїм доступом, коли сервера на Vercel немає.

/** Замість шифрування Windows у тестах — оборотне перетворення, щоб перевірити, що на диску не відкритий текст. */
const fakeStorage = () => ({
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from([...Buffer.from(value, 'utf8')].map(byte => byte ^ 0x5a)),
  decryptString: (value: Buffer) => Buffer.from([...value].map(byte => byte ^ 0x5a)).toString('utf8'),
})
const tempRoot = () => mkdtempSync(path.join(os.tmpdir(), 'forsage-supplier-access-'))

describe('supplier access lives only on the main PC, encrypted', () => {
  it('saves, reads back and shows only a hint; the file holds no plain password', () => {
    const root = tempRoot()
    const store = new SupplierAccessStore(root, fakeStorage(), 'win32', () => new Date('2026-12-07T16:00:00Z'))
    store.save('autotechnics', { login: 'shops_login', password: 'secret-pass-s' })
    store.save('omega', { key: 'omega_key_12345678' })
    expect(store.get('autotechnics')).toEqual({ login: 'shops_login', password: 'secret-pass-s' })
    const raw = readFileSync(path.join(root, SUPPLIER_ACCESS_FILE)).toString('utf8')
    expect(raw).not.toContain('secret-pass-s')
    expect(raw).not.toContain('omega_key_12345678')
    const status = store.status()
    expect(status).toEqual([
      { provider: 'autotechnics', saved: true, hint: 'sho…', saved_at: '2026-12-07T16:00:00.000Z' },
      { provider: 'omega', saved: true, hint: '…5678', saved_at: '2026-12-07T16:00:00.000Z' },
      { provider: 'gpl', saved: false, hint: null, saved_at: null },
      { provider: 'elit', saved: false, hint: null, saved_at: null },
    ])
    expect(JSON.stringify(status)).not.toContain('secret')
    store.remove('autotechnics'); store.remove('omega')
    expect(existsSync(path.join(root, SUPPLIER_ACCESS_FILE))).toBe(false)
  })

  it('without Windows protected storage nothing is written', () => {
    const store = new SupplierAccessStore(tempRoot(), { ...fakeStorage(), isEncryptionAvailable: () => false }, 'win32')
    expect(store.available()).toBe(false)
    expect(() => store.save('gpl', { login: 'a', password: 'bbbbs' })).toThrow('Захищене сховище Windows недоступне')
    expect(new SupplierAccessStore(tempRoot(), fakeStorage(), 'linux').available()).toBe(false)
  })

  it('checks what was typed', () => {
    expect(cleanAccess('omega', { key: '  abc_DEF-12s ' })).toEqual({ key: 'abc_DEF-12s' })
    expect(() => cleanAccess('omega', { key: 'short' })).toThrow('Ключ Омеги')
    expect(() => cleanAccess('gpl', { login: ' ', password: 'pass' })).toThrow('Вкажіть логін')
    expect(() => cleanAccess('autotechnics', { login: 'shop', password: 'abc' })).toThrow('пароль')
    expect(cleanAccess('autotechnics', { login: ' shop ', password: ' p s ' })).toEqual({ login: 'shop', password: ' p s ' })
    expect(accessHint({ login: 'ab', password: 'x' })).toBe('a…')
  })
})

describe('Autotechnics rows are read as the server reads them', () => {
  it('part number: «0» means no number — taken from the row code', () => {
    expect(autotechnicsPartNumber('W 79', 'MANN W 79', 'MANN')).toBe('W 79')
    expect(autotechnicsPartNumber('0', 'UFI 23.440.00', 'UFI')).toBe('23.440.00')
    expect(autotechnicsPartNumber('0', 'AJ 12021100', 'AJUSA')).toBe('12021100')
    expect(autotechnicsPartNumber('', 'H 7', 'OSRAM')).toBe('H 7')
  })

  it('offer: purchase is the customer price in kopecks, stock only positive', () => {
    expect(autotechnicsOffer({ itemNo: 'MANN W 79', itemNo2: 'W 79', brand: 'MANN-FILTER', description: 'Фільтр масляний s', price: '123,45',
      stock: [{ location: 'Київ1', quantity: '>10' }, { location: 'ДНП1', quantity: 0 }] }))
      .toEqual({ external_id: 'MANN W 79', number: 'W 79', number_code: 'W79', brand: 'MANN-FILTER', name: 'Фільтр масляний s', purchase_price: 12345,
        stock: [{ w: 'Київ1', q: 10 }], total_qty: 10 })
    expect(autotechnicsOffer({ itemNo: 'X 1', itemNo2: 'X1', description: 'Без ціни', price: 0 })).toBeNull()
  })

  it('delivery: Saturday — 2 days, other days — 1 (Kyiv time)', () => {
    expect(nextWorkdayDays(Date.parse('2026-12-05T10:00:00Z'))).toBe(2) // субота
    expect(nextWorkdayDays(Date.parse('2026-12-04T10:00:00Z'))).toBe(1) // пʼятниця
    expect(nextWorkdayDays(Date.parse('2026-12-06T10:00:00Z'))).toBe(1) // неділя
  })
})

describe('retail price by the shop markup grid — the same as the server', () => {
  it('grid rule, else +30%, rounding, never below purchase', () => {
    const retail = supplierRetail({ markup_rules: [{ minPrice: 0, maxPrice: 10_000, markupPct: 50 }], price_rounding_enabled: true, price_rounding_step: 500, price_rounding_dir: 'up' })
    expect(retail(5_000)).toBe(7_500)
    expect(retail(5_010)).toBe(8_000)
    expect(retail(20_000)).toBe(26_000)
    expect(supplierRetail(null)(1_234)).toBe(2_000) // 22.12.2026: єдине правило — вгору до 5 грн
    expect(supplierRetail({ markup_rules: [{ minPrice: 0, maxPrice: 100_000, markupPct: -20 }] })(1_000)).toBe(1_000)
    expect(supplierRetail({ price_rounding_enabled: true, price_rounding_step: 1_000 })(1_000)).toBe(2_000)
  })
})

const response = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as unknown as Response
const token = (exp: number) => 'h.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.s'

function directSetup(over: { access?: boolean; fetch?: (url: string, init: RequestInit) => Promise<Response> } = {}) {
  const state = { now: Date.parse('2026-12-07T16:00:00Z') }
  const calls: Array<{ url: string; body: unknown }> = []
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) })
    if (over.fetch) return over.fetch(url, init)
    if (url.endsWith('/auth/login')) return response(200, { data: { token: token(state.now / 1000 + 3600) } })
    return response(200, { data: { rows: [
      { itemNo: 'MANN W 79', itemNo2: 'W 79', brand: 'MANN-FILTER', description: 'Фільтр масляний', price: 100, stock: [{ location: 'КИЕВ1', quantity: 3 }, { location: 'Київ1', quantity: 2 }] },
      { itemNo: 'UFI 23.440.00', itemNo2: '0', brand: 'UFI', description: 'Фільтр аналог', price: 90, stock: [] },
    ] } })
  })
  const copy = {
    connections: () => [{ id: 'conn-ad', name: 'Автотехнікс', supplier_id: 'sup-1', provider: 'autotechnics', total: 1, full_at: null, skipped: false, rows: 1 }],
    warehouses: () => [{ connection_id: 'conn-ad', code: 'КИЕВ1', name: 'Київ 1', city: 'Київ', days_to_ship: 3, is_active: true },
      { connection_id: 'conn-ad', code: 'Київ1', name: 'Київ 1', city: 'Київ', days_to_ship: 3, is_active: true }],
    byNumber: () => [{ connection_id: 'conn-ad', supplier: 'Автотехнікс', supplier_id: 'sup-1', external_id: 'MANN W 79', number: 'W 79', brand: 'MANN', name: 'old',
      image_url: 'https://img/w79.jpg', purchase_price: 1, retail_price: 2, stock: [], total_qty: 0, product_id: 'card-1' }],
  }
  const events: string[] = []
  const search = new DirectSupplierSearch({
    access: () => over.access === false ? null : { get: () => ({ login: 'shop', password: 'pass-s' }) },
    copy: () => copy, retailSettings: () => ({ markup_rules: [{ minPrice: 0, maxPrice: 1_000_000, markupPct: 40 }] }),
    fetchImpl: fetchImpl as unknown as typeof fetch, now: () => state.now, onEvent: event => { events.push(event) },
  })
  return { search, calls, state, events, fetchImpl }
}

describe('live search from the main PC (Autotechnics, its own access)', () => {
  it('keeps letter prefixes when a supplier article is typed with spaces', async () => {
    const { search, calls } = directSetup()
    await search.search('OX 123/1D', 'manager', 7_000)
    expect(calls[1].body).toEqual({ code: 'OX1231D' })
  })

  it('answers like the copy: our price by the grid, today’s delivery, warehouse names, our card and photo', async () => {
    const { search, calls } = directSetup()
    const offers = await search.search('ман W79', 'manager', 7_000)
    expect(calls.map(call => call.url.replace('https://api.ad.ua', ''))).toEqual(['/api/v2/ecom/auth/login', '/api/v2/ecom/item/search'])
    expect(calls[1].body).toEqual({ code: 'W79' })
    expect(offers).toHaveLength(2)
    expect(offers![0]).toMatchObject({ supplier: 'Автотехнікс', supplier_id: 'sup-1', external_id: 'MANN W 79', number: 'W 79', retail_price: 14_000, purchase_price: 10_000,
      product_id: 'card-1', image_url: 'https://img/w79.jpg', total_qty: 5, live: true,
      stock: [{ warehouse: 'Київ 1', city: 'Київ', qty: 5, days_to_ship: 1, active: true }] })
    expect(offers![1]).toMatchObject({ number: '23.440.00', product_id: null, image_url: null })
  })

  it('a cashier does not see the purchase price', async () => {
    const offers = await directSetup().search.search('W79', 'cashier', 7_000)
    expect(offers![0]).not.toHaveProperty('purchase_price')
  })

  it('the same number is not asked again for 10 minutes; the login is reused', async () => {
    const { search, calls, state } = directSetup()
    await search.search('W79', 'manager', 7_000)
    await search.search('W 79', 'manager', 7_000)
    expect(calls).toHaveLength(2)
    state.now += LIVE_REPEAT_MS + 1
    await search.search('W79', 'manager', 7_000)
    expect(calls.map(call => call.url.endsWith('/auth/login'))).toEqual([true, false, false])
  })

  it('an expired login is renewed once', async () => {
    let searches = 0
    const { search, calls } = directSetup({ fetch: async url => {
      if (url.endsWith('/auth/login')) return response(200, { data: { token: token(Date.parse('2026-12-07T17:00:00Z') / 1000) } })
      searches += 1
      return searches === 1 ? response(401, {}) : response(200, { data: { rows: [] } })
    } })
    expect(await search.search('W79', 'manager', 7_000)).toEqual([])
    expect(calls.filter(call => call.url.endsWith('/auth/login'))).toHaveLength(2)
  })

  it('no internet or a wrong password: no live answer, the reason is kept for the settings screen', async () => {
    const offline = directSetup({ fetch: async () => { throw new Error('getaddrinfo ENOTFOUND api.ad.ua') } })
    expect(await offline.search.search('W79', 'manager', 7_000)).toBeNull()
    expect(offline.search.status().last_error).toContain('Автотехнікс не відповів')
    expect(offline.events).toEqual(['supplier-direct-search-failed'])
    const refused = directSetup({ fetch: async () => response(401, {}) })
    expect(await refused.search.search('W79', 'manager', 7_000)).toBeNull()
    expect(refused.search.status().last_error).toBe('Автотехнікс не прийняв логін або пароль')
  })

  it('no access saved, no number in the query or no time left — not asked at all', async () => {
    const none = directSetup({ access: false })
    expect(await none.search.search('W79', 'manager', 7_000)).toBeNull()
    const words = directSetup()
    expect(await words.search.search('фільтр масляний', 'manager', 7_000)).toBeNull()
    expect(await words.search.search('W79', 'manager', 500)).toBeNull()
    expect(none.calls.length + words.calls.length).toBe(0)
  })
})

describe('the order form gets the copy and the live answer together', () => {
  const setup = (over: { copy?: boolean; direct?: Array<{ supplier: string; external_id: string; live?: true }> | null } = {}) => {
    const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
    const assistant = vi.fn(async () => ({ status: 402, content_type: 'text/plain', text: 'Payment required' }))
    const copyOffers = [{ supplier: 'Омега', external_id: 'o-1' }, { supplier: 'Автотехнікс', external_id: 'MANN W 79', name: 'old' }]
    const direct = vi.fn(async (_q: string, _role: string, budget: number) => { expect(budget).toBeLessThanOrEqual(7_000); return over.direct === undefined ? [{ supplier: 'Автотехнікс', external_id: 'MANN W 79', live: true as const }, { supplier: 'Автотехнікс', external_id: 'UFI 1', live: true as const }] : over.direct })
    registerSupplierOffersRelay({ handle: (channel, handler) => { handlers.set(channel, handler) }, session: () => ({ id: 'staff-1', role: 'manager' }), isMainTill: () => true,
      link: () => ({ available: () => true, assistant }), copy: () => over.copy === false ? null : { search: () => ({ offers: copyOffers, at: '2026-12-06T20:00:00.000Z' }) },
      direct: () => ({ search: direct }), now: () => 1_000, setTimer: () => 1, clearTimer: () => undefined })
    return { run: handlers.get(SUPPLIER_OFFERS_CHANNEL)!, direct }
  }

  it('paused server: live rows replace the same copy rows, new ones are added', async () => {
    const answer = await setup().run(null, { kind: 'search', q: 'W79' }) as { text: string }
    expect(JSON.parse(answer.text)).toEqual({ data: [{ supplier: 'Омега', external_id: 'o-1' }, { supplier: 'Автотехнікс', external_id: 'MANN W 79', live: true },
      { supplier: 'Автотехнікс', external_id: 'UFI 1', live: true }], copy: { at: '2026-12-06T20:00:00.000Z' } })
  })

  it('no copy yet: the live answer alone; neither — the server’s answer as before', async () => {
    const onlyLive = await setup({ copy: false }).run(null, { kind: 'search', q: 'W79' }) as { text: string }
    expect(JSON.parse(onlyLive.text).data).toHaveLength(2)
    expect(await setup({ copy: false, direct: null }).run(null, { kind: 'search', q: 'W79' })).toMatchObject({ status: 402 })
  })

  it('merge keeps at most 30 rows', () => {
    const copy = Array.from({ length: 30 }, (_, index) => ({ supplier: 'Омега', external_id: 'o' + index }))
    expect(mergeLiveOffers(copy, [{ supplier: 'Автотехнікс', external_id: 'a' }])).toHaveLength(30)
  })
})

describe('access commands: owner only, this PC only', () => {
  const setup = (over: { role?: string; main?: boolean; verify?: () => Promise<void> } = {}) => {
    const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
    const store = new SupplierAccessStore(tempRoot(), fakeStorage(), 'win32')
    const changed = vi.fn()
    registerSupplierAccessChannels({ handle: (channel, handler) => { handlers.set(channel, handler) }, session: () => ({ role: over.role ?? 'owner' }),
      isMainTill: () => over.main !== false, store: () => store, verify: over.verify ?? (async () => undefined),
      live: () => ({ last_ok_at: null, last_error: null, last_error_at: null }), changed })
    return { handlers, store, changed }
  }

  it('the owner saves a checked login; the answer has only a hint', async () => {
    const { handlers, store, changed } = setup()
    const answer = await handlers.get(SUPPLIER_ACCESS_SAVE)!(null, { provider: 'autotechnics', login: 'shop', password: 'pass-s' }) as { providers: Array<{ provider: string; saved: boolean; hint: string | null }> }
    expect(answer.providers[0]).toMatchObject({ provider: 'autotechnics', saved: true, hint: 'sho…' })
    expect(JSON.stringify(answer)).not.toContain('pass-s')
    expect(store.get('autotechnics')).toEqual({ login: 'shop', password: 'pass-s' })
    expect(changed).toHaveBeenCalledWith('autotechnics')
    await handlers.get(SUPPLIER_ACCESS_REMOVE)!(null, { provider: 'autotechnics' })
    expect(store.get('autotechnics')).toBeNull()
  })

  it('a login the supplier refused is not saved', async () => {
    const { handlers, store } = setup({ verify: async () => { throw new Error('Автотехнікс не прийняв логін або пароль') } })
    await expect(handlers.get(SUPPLIER_ACCESS_SAVE)!(null, { provider: 'autotechnics', login: 'shop', password: 'wrong-s' })).rejects.toThrow('не прийняв')
    expect(store.get('autotechnics')).toBeNull()
  })

  it('not the owner, or not the main PC — refused', async () => {
    await expect(Promise.resolve().then(() => setup({ role: 'manager' }).handlers.get(SUPPLIER_ACCESS_STATUS)!(null, null))).rejects.toThrow('лише власник')
    await expect(setup({ main: false }).handlers.get(SUPPLIER_ACCESS_SAVE)!(null, { provider: 'gpl', login: 'a', password: 'bbbbs' })).rejects.toThrow('лише на головному ПК')
    expect(await setup({ main: false }).handlers.get(SUPPLIER_ACCESS_STATUS)!(null, null)).toMatchObject({ main_till: false, providers: [] })
  })

  it('never goes over the shop network or the web; owner role only', () => {
    expect(isLanProxyChannel(SUPPLIER_ACCESS_SAVE)).toBe(false)
    expect(isLanProxyChannel(SUPPLIER_ACCESS_STATUS)).toBe(false)
    expect(webRpcChannelAllowed(SUPPLIER_ACCESS_SAVE)).toBe(false)
    expect(isDesktopChannelAllowed(SUPPLIER_ACCESS_SAVE, 'owner')).toBe(true)
    for (const role of ['admin', 'manager', 'cashier']) expect(isDesktopChannelAllowed(SUPPLIER_ACCESS_SAVE, role)).toBe(false)
    const api = readFileSync(path.join(__dirname, '..', 'src', 'desktopApi.ts'), 'utf8')
    expect(api).toContain("ipcRenderer.invoke('desktop:supplier-access:save', input)")
  })
})
