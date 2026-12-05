import { gunzipSync } from 'node:zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query }, runTransaction: async (work: (client: { query: typeof query }) => Promise<unknown>) => work({ query }) }))
import { forgetAutotechnicsState, warehouseLookup } from '../supplierAutotechnics.js'
import {
  PRICE_CHUNK_ROWS, PRICE_EVERY_MS, chunkPath, claimPriceDownload, createRowScanner, downloadAutotechnicsPrice, priceDownloadDue, priceRowToOffer, processPriceStep,
  type PriceStore,
} from '../supplierAutotechnicsPrice.js'
import { PAGE_SIZE_BY_PROVIDER, pricePassProgress, runSupplierSync } from '../supplierApiService.js'

// 04.12.2026, слово власника: «Автотехнікс хай вантажить увесь прайс, він має бути в нас у базі».
// Формат — з опису API (item/item-data): масив рядків, по ключу на склад (назва складу → кількість рядком).
const SECRET = JSON.stringify({ login: 'shop', password: 'p4ss' })
const jwt = (exp: number) => 'h.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.s'
const priceRow = (over: Record<string, unknown> = {}) => ({ Brand: '555', ItemNo: '555 SA-3811L', Name: 'Важіль підвіски', SalesOrderMultiple: 1.0, Price: 2183.8,
  CustomCategoryCode: '8708803598', Barcode: '4573548173056', CatBrandNo: 4010, CatBrand: '555', CatItemNo: 'SA-3811L',
  'Київ1': '', 'Київ2': '4', 'ДНП1': '>10', 'ХРК': '', ...over })
const WAREHOUSES = [{ code: 'КИЕВ1', name: 'Київ1' }, { code: 'ДНЕПР1', name: 'ДНП1' }, { code: 'ХРК1', name: 'ХРК' }]

function memoryStore(): PriceStore & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>()
  return {
    files,
    async put(path, bytes) { files.set(path, bytes) },
    async get(path) { const bytes = files.get(path); if (!bytes) throw new Error('немає ' + path); return bytes },
    async remove(paths) { for (const path of paths) files.delete(path) },
  }
}

describe('Autotechnics price: streaming reader', () => {
  it('finds every row however the text is cut — braces, quotes and backslashes inside names do not confuse it', () => {
    // Лапки, дужки й зворотні слеші в назві; у даних є літера «s» поруч зі слешем (правило CLAUDE.md про \s).
    const raw = String.raw`[{"ItemNo":"A s\\s","Name":"Фільтр \"Bosch\" {s} [x]"},{"ItemNo":"B","Name":"Колодки \\ s"}]`
    for (let cut = 1; cut < raw.length; cut++) {
      const rows: Record<string, unknown>[] = []
      const scanner = createRowScanner(row => rows.push(row))
      scanner.push(raw.slice(0, cut)); scanner.push(raw.slice(cut))
      expect(rows).toEqual([{ ItemNo: 'A s\\s', Name: 'Фільтр "Bosch" {s} [x]' }, { ItemNo: 'B', Name: 'Колодки \\ s' }])
    }
  })

  it('also reads rows wrapped as {"data":[…]}, one character at a time; a broken row is counted, not fatal', () => {
    const raw = '{"data":[' + JSON.stringify(priceRow()) + ',{"ItemNo": oops},' + JSON.stringify(priceRow({ ItemNo: '555 X' })) + '],"total":2}'
    const rows: Record<string, unknown>[] = []
    let bad = 0
    const scanner = createRowScanner(row => rows.push(row), () => { bad += 1 })
    for (const ch of raw) scanner.push(ch)
    expect(rows.map(row => row.ItemNo)).toEqual(['555 SA-3811L', '555 X'])
    expect(bad).toBe(1)
  })
})

describe('Autotechnics price: a row becomes an offer', () => {
  it('number from CatItemNo, purchase = Price, warehouses by NAME turned into warehouse codes, barcode kept', () => {
    const skipped = new Set<string>()
    expect(priceRowToOffer(priceRow(), warehouseLookup(WAREHOUSES), skipped)).toEqual({ external_id: '555 SA-3811L', number: 'SA-3811L', number_code: 'SA3811L', brand: '555',
      name: 'Важіль підвіски', barcode: '4573548173056', image_url: null, purchase_price: 218380, retail_price: 0, stock: [{ w: 'ДНЕПР1', q: 10 }], total_qty: 10 })
    // «Київ2» серед складів клієнта немає (location/list) — не показуємо, але назву видно в журналі.
    expect([...skipped]).toEqual(['Київ2'])
  })

  it('no list of warehouses yet — the names stay as they are; without CatItemNo the brand is cut off ItemNo', () => {
    const offer = priceRowToOffer(priceRow({ CatItemNo: '', Barcode: '12' }), new Map())!
    expect(offer).toMatchObject({ number: 'SA-3811L', barcode: null, stock: [{ w: 'Київ2', q: 4 }, { w: 'ДНП1', q: 10 }], total_qty: 14 })
  })

  // 04.12.2026: у 12 036 товарів CatItemNo — «0»; аналоги показувались як «CHAMPION 0», «MAHLE 0».
  it('the catalogue number «0» means «none»: the number comes from the row code without the importer prefix', () => {
    expect(priceRowToOffer(priceRow({ ItemNo: 'DL SS21689-12B1', Brand: 'DELPHI', CatBrand: 'DELPHI', CatItemNo: '0' }), new Map()))
      .toMatchObject({ external_id: 'DL SS21689-12B1', number: 'SS21689-12B1', number_code: 'SS2168912B1' })
    expect(priceRowToOffer(priceRow({ ItemNo: 'AJ 12021100', Brand: 'AJUSA', CatBrand: 'AJUSA', CatItemNo: 0 }), new Map())).toMatchObject({ number: '12021100' })
    expect(priceRowToOffer(priceRow({ ItemNo: 'UFI 23.440.00', Brand: 'UFI', CatBrand: 'UFI', CatItemNo: '00' }), new Map())).toMatchObject({ number: '23.440.00' })
  })

  it('no code, no name or no price — not an offer', () => {
    const lookup = warehouseLookup(WAREHOUSES)
    expect(priceRowToOffer(priceRow({ ItemNo: '' }), lookup)).toBeNull()
    expect(priceRowToOffer(priceRow({ Name: ' ' }), lookup)).toBeNull()
    expect(priceRowToOffer(priceRow({ Price: 0 }), lookup)).toBeNull()
  })
})

describe('Autotechnics price: when to download', () => {
  it('once a day, never during a pass that is still being written', () => {
    const now = Date.parse('2026-12-04T10:00:00Z')
    expect(priceDownloadDue({ meta: {}, sync_started_at: null }, now)).toBe(true)
    expect(priceDownloadDue({ meta: { price_downloaded_at: new Date(now - PRICE_EVERY_MS + 60_000).toISOString() }, sync_started_at: null }, now)).toBe(false)
    expect(priceDownloadDue({ meta: { price_downloaded_at: new Date(now - PRICE_EVERY_MS).toISOString() }, sync_started_at: null }, now)).toBe(true)
    expect(priceDownloadDue({ meta: {}, sync_started_at: new Date(now).toISOString() }, now)).toBe(false)
  })

  it('two scheduler calls never download at the same time (a mark in the database)', async () => {
    query.mockReset()
    query.mockResolvedValueOnce({ rows: [{ id: 'ad' }] }).mockResolvedValueOnce({ rows: [] })
    expect(await claimPriceDownload('ad')).toBe(true)
    expect(await claimPriceDownload('ad')).toBe(false)
    expect(String(query.mock.calls[0][0])).toContain("meta->>'price_downloading_at' IS NULL")
  })

  it('progress in the settings counts stored parts; next download in a day', () => {
    expect(PAGE_SIZE_BY_PROVIDER.autotechnics).toBe(PRICE_CHUNK_ROWS)
    const now = Date.parse('2026-12-04T10:00:00Z')
    expect(pricePassProgress({ provider: 'autotechnics', sync_page: 3, sync_started_at: new Date(now - 600_000).toISOString(), last_full_sync_at: null, total_offers: 4 * PRICE_CHUNK_ROWS }, now))
      .toMatchObject({ fraction: 0.5, loading: true })
    expect(pricePassProgress({ provider: 'autotechnics', sync_page: 1, sync_started_at: null, last_full_sync_at: new Date(now).toISOString(), total_offers: 1 }, now).next_at)
      .toBe(new Date(now + 24 * 3_600_000).toISOString())
  })
})

function streamOf(text: string, piece = 7_777): Response {
  const bytes = Buffer.from(text, 'utf8')
  return new Response(new ReadableStream({
    start(controller) {
      for (let from = 0; from < bytes.length; from += piece) controller.enqueue(new Uint8Array(bytes.subarray(from, from + piece)))
      controller.close()
    },
  }))
}

describe('Autotechnics price: download into stored parts', () => {
  beforeEach(() => { query.mockReset(); forgetAutotechnicsState() })
  const database = () => query.mockImplementation(async (sql: string) => {
    if (/calls_hour_count/.test(sql)) return { rows: [{ id: 'ad' }] }
    if (/SELECT code, name FROM supplier_warehouses/.test(sql)) return { rows: WAREHOUSES }
    return { rows: [] }
  })

  it('reads the whole price as a stream, splits it into gzip parts of 5000 rows and starts the pass', async () => {
    database()
    const rows = Array.from({ length: 2 * PRICE_CHUNK_ROWS + 3 }, (_, i) => priceRow({ ItemNo: '555 N' + i, CatItemNo: 'N' + i }))
    const calls: string[] = []
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(url.replace('https://api.ad.ua', '') + ' ' + ((init.headers as Record<string, string>).Authorization ? 'auth' : '-'))
      if (url.endsWith('/auth/login')) return new Response(JSON.stringify({ data: { token: jwt(Math.floor(Date.now() / 1000) + 3600) } }))
      return streamOf(JSON.stringify(rows))
    }) as unknown as typeof fetch
    const store = memoryStore()
    const meta = await downloadAutotechnicsPrice({ id: 'ad', tenant_id: 't', api_key: SECRET, meta: {} }, { fetchImpl, store, now: Date.parse('2026-12-04T03:00:00Z') })
    expect(calls).toEqual(['/api/v2/ecom/auth/login -', '/api/v2/ecom/item/item-data auth'])
    expect(meta).toMatchObject({ stamp: '20261204030000', chunks: 3, rows: 2 * PRICE_CHUNK_ROWS + 3, bad: 0, skipped_warehouses: ['Київ2'] })
    const first = JSON.parse(gunzipSync(store.files.get(chunkPath('ad', meta.stamp, 1))!).toString('utf8'))
    const last = JSON.parse(gunzipSync(store.files.get(chunkPath('ad', meta.stamp, 3))!).toString('utf8'))
    expect([first.length, last.length]).toEqual([PRICE_CHUNK_ROWS, 3])
    expect(first[0]).toMatchObject({ external_id: '555 N0', number: 'N0', stock: [{ w: 'ДНЕПР1', q: 10 }] })
    const start = query.mock.calls.find(call => String(call[0]).includes('SET sync_page = 1, sync_started_at = now()'))!
    expect(start[1][2]).toBe(2 * PRICE_CHUNK_ROWS + 3)
    expect(String(start[0])).toContain("- 'price_downloading_at'")
  })

  it('a failed download writes the reason and tries again in an hour, not every five minutes', async () => {
    database()
    const fetchImpl = vi.fn(async (url: string) => url.endsWith('/auth/login')
      ? new Response(JSON.stringify({ data: { token: jwt(Math.floor(Date.now() / 1000) + 3600) } }))
      : new Response('{}', { status: 500 })) as unknown as typeof fetch
    await expect(downloadAutotechnicsPrice({ id: 'ad', tenant_id: 't', api_key: SECRET }, { fetchImpl, store: memoryStore() })).rejects.toThrow('HTTP 500')
    const failed = query.mock.calls.find(call => String(call[0]).includes('SET last_error = $2'))!
    expect(failed[1][1]).toBe('Прайс: Автотехнікс не віддав прайс: HTTP 500')
    expect(failed[1][2]).toBe((PRICE_EVERY_MS - 3_600_000) / 1000)
  })

  it('a download cut off halfway leaves no stored parts behind and starts no pass', async () => {
    database()
    const text = JSON.stringify(Array.from({ length: PRICE_CHUNK_ROWS + 10 }, (_, i) => priceRow({ ItemNo: '555 N' + i })))
    const fetchImpl = vi.fn(async (url: string) => url.endsWith('/auth/login')
      ? new Response(JSON.stringify({ data: { token: jwt(Math.floor(Date.now() / 1000) + 3600) } }))
      : new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(Buffer.from(text.slice(0, text.length - 500)))); controller.error(new Error('reset')) } }))) as unknown as typeof fetch
    const store = memoryStore()
    await expect(downloadAutotechnicsPrice({ id: 'ad', tenant_id: 't', api_key: SECRET }, { fetchImpl, store })).rejects.toThrow('обірвалось')
    expect(store.files.size).toBe(0)
    expect(query.mock.calls.some(call => String(call[0]).includes('sync_started_at = now()'))).toBe(false)
  })

  it('while the price is downloading the settings say so instead of «loaded»', () => {
    const now = Date.parse('2026-12-04T10:00:00Z')
    expect(pricePassProgress({ provider: 'autotechnics', sync_page: 1, sync_started_at: null, last_full_sync_at: null, total_offers: 0, meta: { price_downloading_at: new Date(now - 60_000).toISOString() } }, now))
      .toEqual({ fraction: null, eta_ms: null, loading: true, next_at: null, note: 'качається прайс' })
    // Позначка давня (функцію зупинили) — не «качається».
    expect(pricePassProgress({ provider: 'autotechnics', sync_page: 1, sync_started_at: null, last_full_sync_at: null, total_offers: 0, meta: { price_downloading_at: new Date(now - 20 * 60_000).toISOString() } }, now).loading).toBe(false)
  })

  it('without the request permit Autotechnics is not asked', async () => {
    query.mockResolvedValue({ rows: [] })
    const fetchImpl = vi.fn() as unknown as typeof fetch
    await expect(downloadAutotechnicsPrice({ id: 'ad', tenant_id: 't', api_key: SECRET }, { fetchImpl, store: memoryStore() })).rejects.toThrow('Ліміт запитів')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('Autotechnics price: the pass writes one part per scheduler run', () => {
  beforeEach(() => { query.mockReset(); query.mockResolvedValue({ rows: [] }) })
  const meta = { stamp: '20261204030000', chunks: 2, rows: 3, bad: 0, skipped_warehouses: [], downloaded_at: '2026-12-04T03:04:00Z' }
  const stored = async () => {
    const store = memoryStore()
    const { gzipSync } = await import('node:zlib')
    await store.put(chunkPath('ad', meta.stamp, 1), gzipSync(JSON.stringify([{ external_id: 'A' }, { external_id: 'B' }])))
    await store.put(chunkPath('ad', meta.stamp, 2), gzipSync(JSON.stringify([{ external_id: 'C' }])))
    return store
  }

  it('part by part; after the last one — gone items to zero, link to our cards, categories, parts deleted', async () => {
    const store = await stored()
    const write = vi.fn(async () => undefined), link = vi.fn(async () => undefined), categorize = vi.fn(async () => undefined)
    const connection = { id: 'ad', tenant_id: 't', api_key: SECRET, meta: { price: meta }, sync_started_at: '2026-12-04T03:04:00Z', sync_page: 1 }
    expect(await processPriceStep(connection, write, { link, categorize }, { store })).toEqual({ ran: true, written: 2, page: 2, done: false })
    expect(write).toHaveBeenLastCalledWith('t', 'ad', [{ external_id: 'A' }, { external_id: 'B' }])
    expect(query.mock.calls.some(call => String(call[0]).includes('SET sync_page = $2') && call[1][1] === 2)).toBe(true)
    expect(link).not.toHaveBeenCalled()
    expect(await processPriceStep({ ...connection, sync_page: 2 }, write, { link, categorize }, { store })).toEqual({ ran: true, written: 1, page: 3, done: true })
    const zero = query.mock.calls.find(call => String(call[0]).includes("stock = '[]'::jsonb, total_qty = 0"))!
    expect(zero[1]).toEqual(['ad', '2026-12-04T03:04:00.000Z'])
    expect(link).toHaveBeenCalledTimes(1)
    expect(categorize).toHaveBeenCalledTimes(1)
    expect(query.mock.calls.some(call => String(call[0]).includes('last_full_sync_at = now()'))).toBe(true)
    expect(store.files.size).toBe(0)
  })

  it('a missing part cancels the pass (next download in an hour); a database failure keeps it for the next run', async () => {
    const store = memoryStore()
    const connection = { id: 'ad', tenant_id: 't', api_key: SECRET, meta: { price: meta }, sync_started_at: '2026-12-04T03:04:00Z', sync_page: 1 }
    await expect(processPriceStep(connection, vi.fn(), { link: vi.fn(), categorize: vi.fn() }, { store })).rejects.toThrow('немає')
    expect(query.mock.calls.some(call => String(call[0]).includes('sync_started_at = NULL, last_error = $2'))).toBe(true)
    query.mockClear()
    const full = await stored()
    await expect(processPriceStep(connection, vi.fn(async () => { throw new Error('база зайнята') }), { link: vi.fn(), categorize: vi.fn() }, { store: full })).rejects.toThrow('база зайнята')
    expect(query.mock.calls.some(call => String(call[0]).includes('sync_started_at = NULL'))).toBe(false)
  })

  it('nothing to do without a pass', async () => {
    expect(await processPriceStep({ id: 'ad', tenant_id: 't', api_key: SECRET, meta: {}, sync_started_at: null }, vi.fn(), { link: vi.fn(), categorize: vi.fn() }, { store: memoryStore() }))
      .toEqual({ ran: false })
  })
})

describe('Autotechnics price: the scheduler', () => {
  beforeEach(() => { query.mockReset(); forgetAutotechnicsState() })

  it('a due download is claimed and runs in the background; the scheduler answers at once', async () => {
    let claimed = 0
    query.mockImplementation(async (sql: string) => {
      if (/FROM supplier_api_connections WHERE enabled/.test(sql)) return { rows: [{ id: 'ad', tenant_id: 't', provider: 'autotechnics', api_key: SECRET, meta: {}, sync_page: 1, sync_started_at: null, last_full_sync_at: null }] }
      if (/price_downloading_at', now\(\)/.test(sql)) return { rows: ++claimed === 1 ? [{ id: 'ad' }] : [] }
      return { rows: [] }
    })
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 })) as unknown as typeof fetch
    const [result] = await runSupplierSync({ fetchImpl })
    expect(result).toMatchObject({ id: 'ad', price: 'downloading' })
    expect(claimed).toBe(1)
  })

  it('during a pass the scheduler writes the next stored part', async () => {
    query.mockImplementation(async (sql: string) => {
      if (/FROM supplier_api_connections WHERE enabled/.test(sql)) return { rows: [{ id: 'ad', tenant_id: 't', provider: 'autotechnics', api_key: SECRET, sync_page: 5, sync_started_at: '2026-12-04T03:04:00Z',
        last_full_sync_at: null, meta: { price: { stamp: 'x', chunks: 4, rows: 1, bad: 0, skipped_warehouses: [], downloaded_at: '2026-12-04T03:04:00Z' }, price_downloaded_at: new Date().toISOString() } }] }
      return { rows: [] }
    })
    const [result] = await runSupplierSync({ fetchImpl: vi.fn() as unknown as typeof fetch })
    // Частин 4, наступна — 5: прохід завершується (тут — без сховища: частин більше немає).
    expect(result).toMatchObject({ id: 'ad', price: { ran: true, done: true } })
  })
})
