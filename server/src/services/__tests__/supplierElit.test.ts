import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
import {
  ELIT_COMPANY, ELIT_SEED_GIVE_UP_AFTER, elitCheck, elitCredentials, elitList, elitNumber, elitOffers, elitPurchase, elitSyncStep, forgetElitState, liveElit, liveElitCrosses,
  nextSeedNumbers, xmlBlocks, xmlEscape, xmlText, xmlValue,
} from '../supplierElit.js'
import { connectionSchema } from '../supplierApiService.js'

// 06.12.2026 (власник: «у мене є логін і пароль, підключай ціни й залишки, викачуй, щоб уся база була в нас»).
// Опис — PDF «ELIT eConnector 1.75.0» і схема BuyerService?wsdl. Відповіді нижче — у тому вигляді, як їх дає Еліт.
const CREDS = { login: 'shop', password: 'p&ss<1>', company: ELIT_COMPANY }
const SECRET = JSON.stringify({ login: 'shop', password: 'p&ss<1>', company: ELIT_COMPANY })
const envelope = (inner: string) => `<?xml version='1.0' encoding='UTF-8'?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>${inner}</S:Body></S:Envelope>`
const listAnswer = (inner: string, login = 'AccessGranted') => envelope(`<ns2:getListOfItemsResponse xmlns:ns2="http://buyer.elit.cz/"><return><StatusCode>OK</StatusCode><LoginStatus>${login}</LoginStatus>${inner}</return></ns2:getListOfItemsResponse>`)
const item = (internal: string, active: string, vendor: string, description: string) =>
  `<Item><activeNo>${active}</activeNo><description>${description}</description><internalNo>${internal}</internalNo><oe>false</oe><unitPrice>0</unitPrice><vat>20</vat><vendor>${vendor}</vendor></Item>`
const info = (internal: string, over: { price?: string; discount?: string; vat?: string; currency?: string; stock?: string } = {}) =>
  `<ItemsInfo><closed>false</closed><currencyCode>${over.currency ?? 'UAH'}</currencyCode><discountPct>${over.discount ?? '10'}</discountPct><internalNo>${internal}</internalNo>`
  + `<MD>0</MD><MP>0</MP><retailPrice>${over.price ?? '200'}</retailPrice><vatPct>${over.vat ?? '20'}</vatPct>`
  + (over.stock ?? '<stock><internalNo>x</internalNo><location>KYIV</location><quantity>5</quantity></stock><stock><location>LVIV</location><quantity>&gt;10</quantity></stock><stock><location>ODESA</location><quantity>0</quantity></stock>')
  + `<stockByTime><location>KYIV</location><locationName>Київ склад</locationName><quantity>5</quantity></stockByTime></ItemsInfo>`

function elitServer(answer: (body: string) => { status?: number; text: string }) {
  const bodies: string[] = []
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body))
    const reply = answer(String(init.body))
    return new Response(reply.text, { status: reply.status ?? 200 })
  }) as unknown as typeof fetch
  return { bodies, fetchImpl }
}

beforeEach(() => { query.mockReset(); forgetElitState() })

describe('Elit SOAP: reading the XML', () => {
  it('finds blocks by the exact tag: «stock» is not «stockByTime», «Item» is not «ItemsInfo»; empty <tag/> is skipped', () => {
    const xml = '<return><Item><internalNo>1</internalNo></Item><Item/><ItemsInfo><stock><location>A</location></stock><stockByTime><location>B</location></stockByTime></ItemsInfo></return>'
    expect(xmlBlocks(xml, 'Item')).toEqual(['<internalNo>1</internalNo>'])
    expect(xmlBlocks(xml, 'ItemsInfo')).toHaveLength(1)
    expect(xmlBlocks(xml, 'stock').map(block => xmlValue(block, 'location'))).toEqual(['A'])
    expect(xmlBlocks(xml, 'stockByTime').map(block => xmlValue(block, 'location'))).toEqual(['B'])
  })

  it('decodes entities and escapes what we send (a password with & and < goes through intact)', () => {
    expect(xmlText('Свічка &amp; кліпси &lt;s&gt; &#1028;&#x0456;')).toBe('Свічка & кліпси <s> Єі')
    expect(xmlEscape('p&ss<1>"')).toBe('p&amp;ss&lt;1&gt;&quot;')
  })
})

describe('Elit: a row becomes an offer', () => {
  it('purchase = base price minus the client discount, plus VAT; number without the brand in front; stock per warehouse with names', () => {
    expect(elitPurchase(info('1'))).toBe(21600) // 200 × 0,9 × 1,2
    expect(elitPurchase(info('1', { discount: '0', vat: '0' }))).toBe(20000)
    expect(elitPurchase(info('1', { price: '0' }))).toBe(0)
    expect(elitNumber('NGK 2756', 'NGK')).toBe('2756')
    expect(elitNumber('12 N 7439', 'NET')).toBe('12 N 7439')
    const parsed = elitOffers({ items: [item('E1', 'BOSCH 0 986 452 041', 'BOSCH', 'Фільтр масляний s')], infos: [info('E1')] })
    expect(parsed.offers).toEqual([{ external_id: 'E1', number: '0 986 452 041', number_code: '0986452041', brand: 'BOSCH', name: 'Фільтр масляний s', barcode: null, image_url: null,
      purchase_price: 21600, retail_price: 0, stock: [{ w: 'KYIV', q: 5 }, { w: 'LVIV', q: 10 }], total_qty: 15 }])
    expect(parsed.warehouses).toEqual([{ code: 'KYIV', name: 'Київ склад' }, { code: 'LVIV', name: 'LVIV' }])
    expect(parsed.sample).toMatchObject({ internalNo: 'E1', retailPrice: '200', discountPct: '10', vatPct: '20', currencyCode: 'UAH', purchase_kop: 21600 })
    expect(parsed.foreign).toBeNull()
  })

  it('a price not in hryvnias is not written (needs the owner rate); a row without its info or price is skipped', () => {
    const parsed = elitOffers({ items: [item('E1', 'A1', 'X', 'Назва'), item('E2', 'A2', 'X', 'Назва'), item('E3', 'A3', 'X', 'Назва')], infos: [info('E1', { currency: 'EUR' }), info('E3', { price: '0' })] })
    expect(parsed.offers).toEqual([])
    expect(parsed.foreign).toBe('EUR')
  })
})

describe('Elit: login and the request we send', () => {
  it('sends ELIT_UA, the escaped login and the numbers; AccessGranted — fine', async () => {
    const server = elitServer(() => ({ text: listAnswer(item('E1', 'W 79', 'MANN', 'Фільтр') + info('E1')) }))
    const answer = await elitList(CREDS, ['W 79', 'W79'], { fetchImpl: server.fetchImpl })
    expect(answer.items).toHaveLength(1)
    expect(server.bodies[0]).toContain('<CompanyName>ELIT_UA</CompanyName><Login>shop</Login><Password>p&amp;ss&lt;1&gt;</Password>')
    expect(server.bodies[0]).toContain('<items><itemNo>W 79</itemNo><qty>1</qty></items><items><itemNo>W79</itemNo><qty>1</qty></items>')
  })

  it('a refused login explains what to do (the answer Elit really gives to an unknown login, 06.12.2026)', async () => {
    const refused = elitServer(() => ({ text: envelope('<ns2:getListOfItemsResponse xmlns:ns2="http://buyer.elit.cz/"><return><StatusCode>Login_Unsuccessful</StatusCode><LoginStatus>UserNotAllowed</LoginStatus></return></ns2:getListOfItemsResponse>') }))
    await expect(elitCheck(CREDS, { fetchImpl: refused.fetchImpl })).rejects.toThrow('econnector@elit.cz')
    const wrong = elitServer(() => ({ text: listAnswer('', 'WrongPassword') }))
    await expect(elitCheck(CREDS, { fetchImpl: wrong.fetchImpl })).rejects.toThrow('Еліт не прийняв пароль')
    const fault = elitServer(() => ({ status: 500, text: envelope('<S:Fault><faultcode>S:Server</faultcode><faultstring>Bad login</faultstring></S:Fault>') }))
    await expect(elitCheck(CREDS, { fetchImpl: fault.fetchImpl })).rejects.toThrow('Еліт не прийняв логін або пароль')
    await expect(elitCheck(CREDS, { fetchImpl: elitServer(() => ({ status: 502, text: 'Bad gateway' })).fetchImpl })).rejects.toThrow('Еліт відповів з помилкою')
  })

  it('keeps the login and password only as stored JSON; the settings accept the Elit provider', () => {
    expect(elitCredentials(SECRET)).toEqual(CREDS)
    expect(elitCredentials(JSON.stringify({ login: 'a', password: 'b' })).company).toBe('ELIT_UA')
    expect(() => elitCredentials('nonsense')).toThrow('Логін і пароль Еліта не збережено')
    expect(connectionSchema.parse({ provider: 'elit', login: 'shop', password: 'secret' })).toMatchObject({ provider: 'elit', name: 'Еліт', enabled: true })
  })
})

describe('Elit: live search from the order form', () => {
  const connection = { id: 'c1', tenant_id: 't1', api_key: SECRET, meta: {} }

  it('checks 52 analogues in two limited calls, deduplicates numbers and keeps direct search independent', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("provider = 'elit'")) return { rows: [connection] }
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'c1' }] }
      return { rows: [] }
    })
    const numbers = ['W79', 'W 79', ...Array.from({ length: 51 }, (_, i) => 'AB' + (100 + i))]
    const server = elitServer(body => ({ text: listAnswer(body.includes('<itemNo>W79</itemNo>') ? item('E1', 'MANN W 79', 'MANN', 'Фільтр') + info('E1') + item('EXTRA', 'MANN OTHER', 'MANN', 'Інша деталь') + info('EXTRA') : '') }))
    const write = vi.fn(async () => undefined)
    await liveElitCrosses('t1', numbers, write, { fetchImpl: server.fetchImpl })
    expect(server.bodies.map(body => body.split('<itemNo>').length - 1)).toEqual([50, 2])
    expect(write).toHaveBeenCalledWith('t1', 'c1', [expect.objectContaining({ number_code: 'W79', external_id: 'E1' })])
    await liveElitCrosses('t1', numbers, write, { fetchImpl: server.fetchImpl })
    expect(server.bodies).toHaveLength(2)
    await liveElit('t1', 'W79', ['W79'], write, { fetchImpl: server.fetchImpl })
    expect(server.bodies).toHaveLength(3)
  })

  it('does not call a disabled account or spend another request after a refusal', async () => {
    const server = elitServer(() => ({ text: listAnswer('', 'UserNotAllowed') }))
    const write = vi.fn(async () => undefined)
    query.mockResolvedValue({ rows: [] })
    await liveElitCrosses('t1', ['W79'], write, { fetchImpl: server.fetchImpl })
    expect(server.bodies).toHaveLength(0)
    query.mockImplementation(async (sql: string) => ({ rows: sql.includes("provider = 'elit'") ? [connection] : [{ id: 'c1' }] }))
    await liveElitCrosses('t1', Array.from({ length: 80 }, (_, i) => 'KIT' + i), write, { fetchImpl: server.fetchImpl })
    expect(server.bodies).toHaveLength(1)
    expect(write).not.toHaveBeenCalled()
  })

  it('asks the number as typed and as a code, writes what it found, and remembers the asked number for 10 minutes', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("provider = 'elit'")) return { rows: [connection] }
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'c1' }] }
      return { rows: [] }
    })
    const server = elitServer(() => ({ text: listAnswer(item('E1', 'MANN W 79', 'MANN', 'Фільтр масляний') + info('E1')) }))
    const write = vi.fn(async () => undefined)
    const found = await liveElit('t1', 'w 79', ['W79'], write, { fetchImpl: server.fetchImpl })
    expect(found).toEqual({ connectionId: 'c1', externalIds: ['E1'] })
    expect(server.bodies[0]).toContain('<itemNo>W 79</itemNo>')
    expect(server.bodies[0]).toContain('<itemNo>W79</itemNo>')
    expect(write).toHaveBeenCalledWith('t1', 'c1', [expect.objectContaining({ external_id: 'E1', number: 'W 79', purchase_price: 21600 })])
    // Склади з назвами й зразок цін для звірки — у базу.
    expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO supplier_warehouses'))).toBe(true)
    expect(query.mock.calls.some(([sql]) => String(sql).includes('elit_sample'))).toBe(true)
    await liveElit('t1', 'w 79', ['W79'], write, { fetchImpl: server.fetchImpl })
    expect(server.bodies).toHaveLength(1)
  })

  it('nothing by the number — tries the Elit number (getItem); any trouble keeps the form working and is noted', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("provider = 'elit'")) return { rows: [connection] }
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'c1' }] }
      return { rows: [] }
    })
    const server = elitServer(body => {
      if (body.includes('getItem>') || body.includes('<b:getItem>')) return { text: envelope('<ns2:getItemResponse xmlns:ns2="http://buyer.elit.cz/"><return><activeNo>NET 12 N 7439</activeNo><internalNo>E9</internalNo></return></ns2:getItemResponse>') }
      if (body.includes('<itemNo>E9</itemNo>')) return { text: listAnswer(item('E9', 'NET 12 N 7439', 'NET', 'Ремкомплект') + info('E9')) }
      return { text: listAnswer('') }
    })
    const write = vi.fn(async () => undefined)
    expect(await liveElit('t1', 'NET 12 N 7439', ['12N7439'], write, { fetchImpl: server.fetchImpl })).toEqual({ connectionId: 'c1', externalIds: ['E9'] })
    expect(server.bodies).toHaveLength(3)

    const broken = elitServer(() => ({ status: 500, text: envelope('<S:Fault><faultstring>Bad login</faultstring></S:Fault>') }))
    expect(await liveElit('t1', 'K 503', ['K503'], write, { fetchImpl: broken.fetchImpl })).toEqual({ connectionId: 'c1', externalIds: [] })
    expect(query.mock.calls.some(([sql, args]) => String(sql).includes('last_error') && String((args as unknown[])[1]).startsWith('Пошук: Еліт не прийняв'))).toBe(true)
  })

  it('no Elit connection — nothing is asked', async () => {
    query.mockResolvedValue({ rows: [] })
    const server = elitServer(() => ({ text: listAnswer('') }))
    expect(await liveElit('t1', 'W79', ['W79'], vi.fn(), { fetchImpl: server.fetchImpl })).toBeNull()
    expect(server.bodies).toHaveLength(0)
  })
})

describe('Elit: building the whole base from numbers', () => {
  it('our cards first, then other suppliers (Autotechnics, Omega, GPL), each by its own cursor; all done — starts over', async () => {
    query.mockImplementation(async (sql: string, args: unknown[]) => {
      if (sql.includes('FROM supplier_api_connections')) return { rows: [{ id: 'ad' }, { id: 'om' }] }
      if (sql.includes('FROM products')) return { rows: args[1] === '' ? [{ number: 'W 79', cursor: 'W 79' }, { number: 'K503', cursor: 'K503' }] : [] }
      if (sql.includes('FROM supplier_offers')) return { rows: args[1] === 'om' && args[2] === '' ? [{ number: 'OC 90', cursor: 'OC90' }] : [] }
      return { rows: [] }
    })
    const first = await nextSeedNumbers('t1', 'el', { phase: 'cards', after: '', asked: 0, found: 0 })
    expect(first).toEqual({ numbers: ['W 79', 'K503'], seed: { phase: 'cards', after: 'K503', asked: 0, found: 0 } })
    const second = await nextSeedNumbers('t1', 'el', first.seed)
    expect(second).toEqual({ numbers: ['OC 90'], seed: { phase: 'om', after: 'OC90', asked: 0, found: 0 } })
    const third = await nextSeedNumbers('t1', 'el', second.seed)
    expect(third.numbers).toEqual([])
    expect(third.seed).toMatchObject({ phase: 'cards', after: '', done: true })
  })

  it('stops with an explanation when the first numbers find nothing (Elit may not search by maker numbers)', async () => {
    let card = 0
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM supplier_api_connections WHERE tenant_id')) return { rows: [] }
      if (sql.includes('FROM products')) { card += 1; return { rows: Array.from({ length: 50 }, (_, i) => ({ number: 'N' + card + '-' + i, cursor: 'N' + card + '-' + String(i).padStart(2, '0') })) } }
      if (sql.includes('RETURNING id')) return { rows: [{ id: 'el' }] }
      return { rows: [] }
    })
    const server = elitServer(() => ({ text: listAnswer('') }))
    const connection = { id: 'el', tenant_id: 't1', api_key: SECRET, meta: { elit_seed: { phase: 'cards', after: '', asked: ELIT_SEED_GIVE_UP_AFTER - 100, found: 0 } }, last_full_sync_at: new Date().toISOString() }
    const result = await elitSyncStep(connection, vi.fn(async () => undefined), { link: vi.fn(), categorize: vi.fn() }, { fetchImpl: server.fetchImpl })
    expect(result.seeded?.seed.note).toContain('набір бази зупинено')
    expect(server.bodies).toHaveLength(2)
  })
})
