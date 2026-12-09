import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { LIVE_BUDGET_MS, OFFLINE_HOLD_MS, registerSupplierOffersRelay, SUPPLIER_OFFERS_CHANNEL } from '../src/link/supplierOffersRelay'
import { TillDeviceLink } from '../src/link/tillDeviceLink'
import { searchCopy } from '../src/supplierCopy/priceCopySearch'
import { PRICE_COPY_FILE, PriceCopyStore, type CopyRow } from '../src/supplierCopy/priceCopyStore'
import { CHANGES_EVERY_MS, copyCheckedAt, copyReady, FULL_EVERY_MS, IDLE_CHECK_MS, OFFLINE_RETRY_MS, PriceCopyRunner, priceCopyStep, readCopyState, STEP_PAUSE_MS, type CopyRequest } from '../src/supplierCopy/priceCopySync'
import { copyQuery, wireSupplierOffers } from '../src/supplierCopy/wiring'

// 04.12.2026 (власник: «номенклатура має підтягуватись без інтернету із завантаженого прайса Автотехнікса» — «Так, роби»).
const AUTO = '279d782a-0000-4000-8000-000000000001', OMEGA = '11111111-0000-4000-8000-000000000002', GPL = '22222222-0000-4000-8000-000000000003'
const connections = [
  { id: AUTO, name: 'Автотехнікс', supplier_id: 'sup-auto', provider: 'autotechnics', total: 4 },
  { id: OMEGA, name: 'Омега', supplier_id: 'sup-omega', provider: 'omega', total: 2 },
]
const warehouses = [
  { c: AUTO, w: 'Київ', city: 'Київ', d: 1, a: true }, { c: AUTO, w: 'Закритий', city: null, d: 0, a: false },
  { c: OMEGA, w: 'Харків 1', city: 'Харків', d: 2, a: true }, { c: OMEGA, w: 'Київ 6', city: 'Київ', d: 1, a: true },
]
const row = (over: Partial<CopyRow>): CopyRow => ({ c: AUTO, e: 'a1', n: 'W 79', k: 'W79', b: 'MANN-FILTER', t: 'Фільтр масляний s', bc: null, i: null, p: 22000, r: 31500,
  s: [{ w: 'Київ', q: 5 }], q: 5, pid: null, ...over })
const filled = () => {
  const store = PriceCopyStore.open(':memory:')
  store.saveHead(connections, warehouses, 300_000)
  store.applyRows([
    row({}),
    row({ e: 'a2', n: 'W79/1', k: 'W791', b: 'KNECHT', t: 'Фільтр оливи s', r: 28000, q: 0, s: [] }),
    row({ e: 'a3', n: '20011244B', k: '20011244B', b: 'CORTECO', t: 'Сальник распредвала s', r: 19900, p: 12000, s: [{ w: 'Київ', q: 2 }, { w: 'Закритий', q: 9 }], q: 11 }),
    row({ c: OMEGA, e: 'o1', n: 'W79', k: 'W79', b: 'BOSCH', t: 'Фільтр оливний s', r: 25000, p: 18000, s: [{ w: 'Харків 1', q: 7 }, { w: 'Київ 6', q: 1 }], q: 8 }),
  ], 1)
  store.finishFull(AUTO, 1, '2026-12-04T10:00:00.000Z')
  store.finishFull(OMEGA, 1, '2026-12-04T10:05:00.000Z')
  return store
}

describe('the copy of supplier prices on the main PC', () => {
  it('lives in its own file next to the till base, never in the till base; a broken file is simply started anew', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'forsage-price-copy-'))
    try {
      const store = PriceCopyStore.open(root)
      expect(store.filePath).toBe(path.join(root, 'cache', 'supplier-prices.db'))
      expect(PRICE_COPY_FILE).not.toContain('forsage.db')
      store.saveHead(connections, warehouses, 300_000)
      store.applyRows([row({})], 1)
      expect(store.count()).toBe(1)
      store.close()
      // Той самий файл відкривається знову з даними.
      const again = PriceCopyStore.open(root)
      expect(again.count()).toBe(1)
      again.close()
      // Зіпсований файл — це кеш: видаляється, копія починається з порожньої.
      for (const suffix of ['-wal', '-shm']) rmSync(store.filePath + suffix, { force: true })
      writeFileSync(store.filePath, 'this is not a database s')
      const fresh = PriceCopyStore.open(root)
      expect(fresh.count()).toBe(0)
      fresh.close()
      // Схема бази каси цією копією не зачеплена.
      const schema = readFileSync(path.join(__dirname, '..', 'src', 'db', 'schema.ts'), 'utf8')
      expect(schema).not.toContain('supplier-prices')
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('finds by the number the way the server does: exact first, then «starts with», the named maker on top, warehouses by speed', () => {
    const store = filled()
    const at = '2026-12-04T10:05:00.000Z'
    const found = searchCopy(store, 'W79', true, at)
    // Точний збіг: Омега (дешевша) і Автотехнікс; «W79/1» без залишку — за ними.
    expect(found.map(offer => offer.external_id)).toEqual(['o1', 'a1'])
    expect(found[0]).toEqual({ supplier: 'Омега', supplier_id: 'sup-omega', external_id: 'o1', number: 'W79', brand: 'BOSCH', name: 'Фільтр оливний s', image_url: null,
      retail_price: 25000, purchase_price: 18000, total_qty: 8, product_id: null,
      stock: [{ warehouse: 'Київ 6', city: 'Київ', qty: 1, days_to_ship: 1, active: true }, { warehouse: 'Харків 1', city: 'Харків', qty: 7, days_to_ship: 2, active: true }],
      updated_at: at, description: null, category_name: null })
    // Слово-виробник піднімає свій рядок; кирилицею — теж.
    expect(searchCopy(store, 'ман W 79', true, at).map(offer => offer.external_id)).toEqual(['a1', 'o1'])
    // Від 5 знаків — і ті, що починаються з номера.
    expect(searchCopy(store, '20011244', true, at).map(offer => offer.number)).toEqual(['20011244B'])
    expect(searchCopy(store, 'W791', true, at).map(offer => offer.external_id)).toEqual(['a2'])
    // Вимкнений склад не показуємо.
    expect(searchCopy(store, 'Corteco 20011244B', true, at)[0].stock).toEqual([{ warehouse: 'Київ', city: 'Київ', qty: 2, days_to_ship: 1, active: true }])
    // 05.12.2026 (пакет 167): склад під двома кодами («КИЕВ1» і «Київ1») — один рядок із назвою з довідника.
    const named = PriceCopyStore.open(':memory:')
    named.saveHead(connections, [{ c: AUTO, w: 'КИЕВ1', n: 'Київ1', city: 'Київ', d: 2, a: true }, { c: AUTO, w: 'Київ1', n: 'Київ1', city: 'Київ', d: 1, a: true }, { c: AUTO, w: 'ЦЕНТР s', n: null, city: null, d: 2, a: true }], 300_000)
    named.applyRows([row({ s: [{ w: 'КИЕВ1', q: 4 }, { w: 'Київ1', q: 3 }, { w: 'ЦЕНТР s', q: 1 }], q: 8 })], 1)
    expect(searchCopy(named, 'W79', false, at)[0].stock).toEqual([
      { warehouse: 'Київ1', city: 'Київ', qty: 7, days_to_ship: 1, active: true }, { warehouse: 'ЦЕНТР s', city: null, qty: 1, days_to_ship: 2, active: true }])
    named.close()
    // Закупку — лише тим, кому її показує сервер.
    expect(searchCopy(store, 'W79', false, at).every(offer => !('purchase_price' in offer))).toBe(true)
    // Назва словами й невідомий номер — порожньо.
    expect(searchCopy(store, 'фільтр масляний', true, at)).toEqual([])
    expect(searchCopy(store, 'QQ-404s', true, at)).toEqual([])
    store.close()
  })

  it('reads an article by the same rule as the server and the web', () => {
    const body = (file: string) => { const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); return text.slice(text.indexOf('const key = ')) }
    const till = body(path.join(__dirname, '..', 'src', 'supplierCopy', 'articleQuery.ts'))
    expect(till).toBe(body(path.join(__dirname, '..', '..', '..', 'server', 'src', 'services', 'supplierArticleQuery.ts')))
    expect(till).toBe(body(path.join(__dirname, '..', '..', 'web', 'src', 'features', 'orders', 'articleQuery.ts')))
  })

  it('loads step by step: head, a full pass per supplier, then changes; it resumes where it stopped', async () => {
    const store = PriceCopyStore.open(':memory:')
    let now = Date.parse('2026-12-04T12:00:00.000Z')
    const asked: CopyRequest[] = []
    let offline = false
    const pages: Record<string, { rows: CopyRow[]; next: unknown }> = {
      [AUTO + '|']: { rows: [row({ e: 'a1' }), row({ e: 'a2', k: 'W791', n: 'W79/1' })], next: 'a2' },
      [AUTO + '|a2']: { rows: [row({ e: 'a3', k: '20011244B', n: '20011244B' })], next: null },
      [OMEGA + '|']: { rows: [row({ c: OMEGA, e: 'o1' }), row({ c: GPL, e: 'g1' })], next: null },
    }
    let changes: { rows: CopyRow[]; next: unknown } = { rows: [], next: null }
    const fetch = async (request: CopyRequest) => {
      if (offline) throw new Error('offline')
      asked.push(request)
      if (request.mode === 'head') return { now: '2026-12-04 12:00:00.000001+00', page: 2000, max_per_connection: 300_000, warehouses,
        connections: [...connections, { id: GPL, name: 'GPL', supplier_id: null, provider: 'gpl', total: 838_544 }] }
      if (request.mode === 'full') return pages[request.connection + '|' + request.after]
      return changes
    }
    const events: string[] = []
    const deps = { store, fetch, now: () => now, onEvent: (event: string) => { events.push(event) } }

    // 1. Заголовок: постачальники записані, GPL завеликий — пропущено; починається повний прохід першого.
    expect(await priceCopyStep(deps)).toBe('working')
    expect(store.connections().map(c => [c.name, c.skipped])).toEqual([['GPL', true], ['Автотехнікс', false], ['Омега', false]])
    expect(copyReady(store)).toBe(false)
    // 2. Перша порція; зв'язок зникає — стан лишається, наступний крок бере ту саму другу порцію.
    expect(await priceCopyStep(deps)).toBe('working')
    expect(readCopyState(store).full).toMatchObject({ connection: AUTO, after: 'a2' })
    offline = true
    await expect(priceCopyStep(deps)).rejects.toThrow('offline')
    offline = false
    expect(await priceCopyStep(deps)).toBe('working')
    expect(readCopyState(store).full).toBeNull()
    expect(copyReady(store)).toBe(true)
    // 3. Знову заголовок → повний прохід другого постачальника (рядок чужого й пропущеного постачальника не береться).
    expect(await priceCopyStep(deps)).toBe('working')
    expect(await priceCopyStep(deps)).toBe('working')
    expect(store.count()).toBe(4)
    // 4. Повних проходів не лишилось → зміни від часу ПЕРШОГО заголовка (що змінилось під час копіювання — не губиться).
    changes = { rows: [row({ e: 'a1', r: 33000 }), row({ e: 'a2', k: 'W791', n: 'W79/1', h: true })], next: { u: '2026-12-04 12:01:00.5+00', c: AUTO, e: 'a2' } }
    expect(await priceCopyStep(deps)).toBe('working')
    expect(await priceCopyStep(deps)).toBe('working')
    expect(asked[asked.length - 1]).toEqual({ mode: 'changes', since: '2026-12-04 12:00:00.000001+00', cursor: null })
    changes = { rows: [], next: null }
    expect(await priceCopyStep(deps)).toBe('idle')
    expect(asked[asked.length - 1]).toEqual({ mode: 'changes', since: '2026-12-04 12:00:00.000001+00', cursor: { u: '2026-12-04 12:01:00.5+00', c: AUTO, e: 'a2' } })
    // Ціна оновилась, прихований товар зник із копії.
    expect(searchCopy(store, 'W79', true, 'x').find(offer => offer.external_id === 'a1')?.retail_price).toBe(33000)
    expect(searchCopy(store, 'W791', true, 'x')).toEqual([])
    expect(copyCheckedAt(store)).toBe('2026-12-04T12:00:00.000Z')
    expect(events).toEqual(['price-copy-full-start', 'price-copy-full-done', 'price-copy-full-start', 'price-copy-full-done', 'price-copy-changes-done'])

    // 5. Усе свіже — сервер не турбуємо; за три години — лише зміни; за тиждень — повна звірка.
    const before = asked.length
    now += CHANGES_EVERY_MS - 1
    expect(await priceCopyStep(deps)).toBe('idle')
    expect(asked.length).toBe(before)
    now += 1
    expect(await priceCopyStep(deps)).toBe('working')
    expect(asked[asked.length - 1]).toEqual({ mode: 'head' })
    expect(await priceCopyStep(deps)).toBe('idle')
    expect(asked[asked.length - 1]).toMatchObject({ mode: 'changes', since: '2026-12-04 12:00:00.000001+00' })
    now += FULL_EVERY_MS
    expect(await priceCopyStep(deps)).toBe('working')
    expect(readCopyState(store).full).toMatchObject({ connection: AUTO, after: '' })
    // Повний прохід прибирає те, чого в прайсі вже немає: a2 повернувся, а a1 у новому прайсі відсутній.
    pages[AUTO + '|'] = { rows: [row({ e: 'a2', k: 'W791', n: 'W79/1' }), row({ e: 'a3', k: '20011244B', n: '20011244B' })], next: null }
    expect(await priceCopyStep(deps)).toBe('working')
    expect(searchCopy(store, 'W79', true, 'x').map(offer => offer.external_id)).toEqual(['o1'])
    expect(searchCopy(store, 'W791', true, 'x').map(offer => offer.external_id)).toEqual(['a2'])
    store.close()
  })

  it('a supplier that was switched off disappears from the copy with its goods', () => {
    const store = filled()
    store.saveHead([connections[1]], warehouses, 300_000)
    expect(store.connections().map(c => c.name)).toEqual(['Омега'])
    expect(searchCopy(store, 'W79', true, 'x').map(offer => offer.supplier)).toEqual(['Омега'])
    expect(store.warehouses().every(warehouse => warehouse.connection_id === OMEGA)).toBe(true)
    store.close()
  })

  it('the background loader pauses between steps, retries later without a connection and never throws', async () => {
    const store = PriceCopyStore.open(':memory:')
    const timers: number[] = []
    const events: Array<[string, Record<string, unknown>]> = []
    let mode: 'offline' | 'ok' | 'blocked' = 'offline'
    const runner = new PriceCopyRunner({ store, canRun: () => mode !== 'blocked',
      fetch: async request => { if (mode === 'offline') throw new Error('net::ERR_INTERNET_DISCONNECTED'); return request.mode === 'head' ? { now: '2026-12-04 12:00:00+00', page: 2000, max_per_connection: 300_000, connections: [], warehouses: [] } : { rows: [], next: null } },
      setTimer: (_run, ms) => { timers.push(ms); return timers.length }, clearTimer: () => undefined,
      onEvent: (event, details) => { events.push([event, details]) } })
    runner.start(120_000)
    expect(timers).toEqual([120_000])
    expect(await runner.tick()).toBe(OFFLINE_RETRY_MS)
    expect(await runner.tick()).toBe(OFFLINE_RETRY_MS)
    // Та сама помилка двічі — один запис у журнал.
    expect(events).toEqual([['price-copy-error', { error: 'net::ERR_INTERNET_DISCONNECTED' }]])
    mode = 'blocked'
    expect(await runner.tick()).toBe(IDLE_CHECK_MS)
    mode = 'ok'
    // Постачальників немає — копіювати нічого, наступна перевірка нескоро.
    expect(await runner.tick()).toBe(IDLE_CHECK_MS)
    expect(STEP_PAUSE_MS).toBeGreaterThanOrEqual(5_000)
    runner.stop()
    expect(await runner.tick()).toBe(0)
    store.close()
  })

  it('the request of the loader becomes the address parameters the server reads', () => {
    expect(copyQuery({ mode: 'head' })).toEqual({ mode: 'head' })
    expect(copyQuery({ mode: 'full', connection: AUTO, after: 'ITEM 7s' })).toEqual({ mode: 'full', connection: AUTO, after: 'ITEM 7s' })
    expect(copyQuery({ mode: 'changes', since: '2026-12-04 12:00:00+00', cursor: null })).toEqual({ mode: 'changes', since: '2026-12-04 12:00:00+00' })
    expect(copyQuery({ mode: 'changes', since: 's', cursor: { u: 'u', c: AUTO, e: 'e 1' } })).toEqual({ mode: 'changes', since: 's', u: 'u', c: AUTO, e: 'e 1' })
  })

  it('the device link fetches the copy with the key of the PC, read-only, and reports a refusal as an error', async () => {
    const seen: Array<{ url: string; init: { method: string; headers: Record<string, string> } }> = []
    let status = 200
    const link = new TillDeviceLink({
      fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
      request: async (url: string, init: { method: string; headers: Record<string, string> }) => { seen.push({ url, init }); return { status, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ data: { rows: [], next: null } }) } },
      apiUrl: () => 'https://server.example/', deviceId: () => 'device-1', readKey: () => ({ token: 'k'.repeat(40), tenant_id: 't' }), writeKey: () => undefined,
      execute: async () => null, canRun: () => true,
    } as unknown as ConstructorParameters<typeof TillDeviceLink>[0])
    expect(await link.priceCopy({ mode: 'full', connection: AUTO, after: 'ITEM 7s' })).toEqual({ rows: [], next: null })
    expect(seen[0].url).toBe('https://server.example/api/v1/till-device/supplier-price-copy?mode=full&connection=' + AUTO + '&after=ITEM+7s')
    expect(seen[0].init.method).toBe('GET')
    expect(seen[0].init.headers.Authorization).toBe('Device device-1.' + 'k'.repeat(40))
    status = 401
    await expect(link.priceCopy({ mode: 'head' })).rejects.toThrow('HTTP 401')
  })
})

describe('the order form gets supplier goods from the copy when the server cannot be reached', () => {
  const setup = (over: { copyReady?: boolean } = {}) => {
    const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
    const state = { now: 1_000_000, role: 'manager', copy: over.copyReady !== false }
    let fire: (() => void) | null = null
    const assistant = vi.fn<(input: { path: string }) => Promise<{ status: number; content_type: string; text: string }>>()
    const search = vi.fn((query: string, role: string) => state.copy ? { offers: [{ number: query, seen_by: role }], at: '2026-12-04T10:05:00.000Z' } : null)
    registerSupplierOffersRelay({ handle: (channel, handler) => { handlers.set(channel, handler) }, session: () => ({ id: 'staff-7', role: state.role }),
      isMainTill: () => true, link: () => ({ available: () => true, assistant }), copy: () => ({ search }), now: () => state.now,
      setTimer: (run, ms) => { expect(ms).toBe(LIVE_BUDGET_MS); fire = run; return 1 }, clearTimer: () => { fire = null } })
    return { run: handlers.get(SUPPLIER_OFFERS_CHANNEL)!, assistant, search, state, timeout: () => fire?.() }
  }
  const live = { status: 200, content_type: 'application/json', text: '{"data":[{"number":"W79"}]}' }
  const copied = (query: string, role = 'manager') => ({ status: 200, content_type: 'application/json', text: JSON.stringify({ data: [{ number: query, seen_by: role }], copy: { at: '2026-12-04T10:05:00.000Z' } }) })

  it('with the internet the answer is the server’s, untouched', async () => {
    const { run, assistant, search } = setup()
    assistant.mockResolvedValue(live)
    expect(await run(null, { kind: 'search', q: 'W79' })).toEqual(live)
    expect(search).not.toHaveBeenCalled()
  })

  it('no connection: the copy answers, marked as a copy, and for a minute the server is not waited for', async () => {
    const { run, assistant, search, state } = setup()
    assistant.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'))
    expect(await run(null, { kind: 'search', q: ' W79 ' })).toEqual(copied('W79'))
    expect(search).toHaveBeenCalledWith('W79', 'manager')
    expect(await run(null, { kind: 'search', q: 'OC90' })).toEqual(copied('OC90'))
    expect(assistant).toHaveBeenCalledTimes(1)
    // Хвилина минула — знову пробуємо сервер; він повернувся — відповідь його.
    state.now += OFFLINE_HOLD_MS
    assistant.mockResolvedValue(live)
    expect(await run(null, { kind: 'search', q: 'W79' })).toEqual(live)
    expect(assistant).toHaveBeenCalledTimes(2)
  })

  it('a slow or failing server: the copy answers after the budget; a refusal (4xx) is passed as is', async () => {
    const slow = setup()
    let release: (answer: typeof live) => void = () => undefined
    slow.assistant.mockReturnValue(new Promise(resolve => { release = resolve }))
    const pending = slow.run(null, { kind: 'search', q: 'W79' })
    await Promise.resolve()
    slow.timeout()
    expect(await pending).toEqual(copied('W79'))
    // Сервер мовчить — наступний номер не чекає 6 секунд: хвилину відповідає копія.
    expect(await slow.run(null, { kind: 'search', q: 'OC90s' })).toEqual(copied('OC90s'))
    expect(slow.assistant).toHaveBeenCalledTimes(1)
    release(live)
    const broken = setup()
    broken.assistant.mockResolvedValue({ status: 502, content_type: 'text/html', text: 'Bad gateway s' })
    expect(await broken.run(null, { kind: 'search', q: 'W79' })).toEqual(copied('W79'))
    const refused = setup()
    refused.assistant.mockResolvedValue({ status: 403, content_type: 'application/json', text: '{"error":{}}' })
    expect(await refused.run(null, { kind: 'search', q: 'W79' })).toMatchObject({ status: 403 })
    expect(refused.search).not.toHaveBeenCalled()
  })

  // 07.12.2026: Vercel призупинив сервер (тариф) — на кожен запит 402 DEPLOYMENT_DISABLED. Бланк показував
  // «постачальників не видно», хоча копія прайсів на головному ПК була.
  it('a paused server (402) is «no server», not a refusal: the copy answers and the server is not waited for a minute', async () => {
    const paused = setup()
    paused.assistant.mockResolvedValue({ status: 402, content_type: 'text/plain', text: 'The deployment is disabled s' })
    expect(await paused.run(null, { kind: 'search', q: 'W79' })).toEqual(copied('W79'))
    expect(await paused.run(null, { kind: 'search', q: 'OC90s' })).toEqual(copied('OC90s'))
    expect(paused.assistant).toHaveBeenCalledTimes(1)
    const noCopy = setup({ copyReady: false })
    noCopy.assistant.mockResolvedValue({ status: 402, content_type: 'text/plain', text: 'The deployment is disabled s' })
    expect(await noCopy.run(null, { kind: 'search', q: 'W79' })).toMatchObject({ status: 402 })
  })

  it('no copy yet: the error is the same as before; crosses, details and barcodes never come from the copy', async () => {
    const empty = setup({ copyReady: false })
    empty.assistant.mockRejectedValue(new Error('offline'))
    await expect(empty.run(null, { kind: 'search', q: 'W79' })).rejects.toThrow('offline')
    const other = setup()
    other.assistant.mockRejectedValue(new Error('offline'))
    for (const kind of ['crosses', 'details', 'by-barcode']) await expect(other.run(null, { kind, q: '4009026510575' })).rejects.toThrow('offline')
    expect(other.search).not.toHaveBeenCalled()
  })

  it('wired on the main PC: the copy is searched with the rights of the person asking; the manager PC opens no file', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'forsage-price-wire-'))
    try {
      mkdirSync(path.join(root, 'cache'), { recursive: true })
      const seed = PriceCopyStore.open(root)
      seed.saveHead(connections, warehouses, 300_000)
      seed.applyRows([row({})], 1)
      seed.finishFull(AUTO, 1, '2026-12-04T10:00:00.000Z')
      seed.close()
      const handlers = new Map<string, (event: unknown, input: unknown) => unknown>()
      const state = { role: 'cashier', main: true }
      const link = { available: () => true, assistant: async () => { throw new Error('offline') }, priceCopy: async () => { throw new Error('offline') } }
      const wired = wireSupplierOffers({ handle: (channel, handler) => { handlers.set(channel, handler) }, session: () => ({ id: 's', role: state.role }),
        isMainTill: () => state.main, link: () => link, dataRoot: () => root, canSync: () => true })
      wired.runner.stop()
      const run = handlers.get(SUPPLIER_OFFERS_CHANNEL)!
      const answer = await run(null, { kind: 'search', q: 'ман W79' }) as { status: number; text: string }
      const body = JSON.parse(answer.text) as { data: Array<Record<string, unknown>>; copy: { at: string } }
      expect(body.copy.at).toBe('2026-12-04T10:00:00.000Z')
      expect(body.data.map(offer => offer.number)).toEqual(['W 79'])
      // Касир закупки не бачить, менеджер — бачить (як на сервері).
      expect('purchase_price' in body.data[0]).toBe(false)
      state.role = 'manager'
      expect(JSON.parse((await run(null, { kind: 'search', q: 'W79' }) as { text: string }).text).data[0].purchase_price).toBe(22000)
      wired.close()
      // Не головний ПК: команда відповідає «не цим шляхом», файл копії не створюється.
      const other = mkdtempSync(path.join(os.tmpdir(), 'forsage-price-manager-'))
      try {
        const managerHandlers = new Map<string, (event: unknown, input: unknown) => unknown>()
        const manager = wireSupplierOffers({ handle: (channel, handler) => { managerHandlers.set(channel, handler) }, session: () => ({ id: 's', role: 'manager' }),
          isMainTill: () => false, link: () => link, dataRoot: () => other, canSync: () => true })
        expect(await managerHandlers.get(SUPPLIER_OFFERS_CHANNEL)!(null, { kind: 'search', q: 'W79' })).toBeNull()
        expect(await manager.runner.tick()).toBe(IDLE_CHECK_MS)
        manager.close()
        expect(() => readFileSync(path.join(other, PRICE_COPY_FILE))).toThrow()
      } finally { rmSync(other, { recursive: true, force: true }) }
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('main.ts only calls the wiring module', () => {
    const main = readFileSync(path.join(__dirname, '..', 'src', 'main.ts'), 'utf8')
    expect(main).toContain("import { wireSupplierOffers } from './supplierCopy/wiring'")
    expect(main).toContain('wireSupplierOffers({ handle: handleDesktopIpc, session: requireDesktopSession, isMainTill, link: getTillDeviceLink,')
    expect(main).not.toContain('registerSupplierOffersRelay')
  })
})
