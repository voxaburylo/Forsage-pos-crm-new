import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { SupplierAccessStore } from '../src/supplierDirect/accessStore'
import { PriceCopyStore } from '../src/supplierCopy/priceCopyStore'
import { searchCopy } from '../src/supplierCopy/priceCopySearch'
import { DirectCatalog } from '../src/supplierDirect/directCatalog'
import { verifyAccess } from '../src/supplierDirect/verify'
import { registerSupplierOffersRelay } from '../src/link/supplierOffersRelay'
import { priceRowToOffer } from '../src/supplierDirect/feedRows'

const credentials = { login: 'fixture', password: 'test-only' }
const source = { Brand: 'MANN', CatItemNo: 'W79', ItemNo: 'MANN W79', Name: 'Фільтр масляний', Price: 100, Barcode: '4821234567890', Київ: 3 }
const elit = '<Envelope><return><StatusCode>OK</StatusCode><LoginStatus>AccessGranted</LoginStatus>' +
  '<Item><internalNo>12</internalNo><activeNo>W79</activeNo><description>Фільтр</description><vendor>MANN</vendor></Item>' +
  '<ItemsInfo><internalNo>12</internalNo><currencyCode>UAH</currencyCode><retailPrice>150</retailPrice><vatPct>20</vatPct>' +
  '<stock><location>Київ</location><quantity>7</quantity></stock></ItemsInfo></return></Envelope>'
const cleanups: Array<() => void> = []
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close() })
function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'direct-test-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const access = new SupplierAccessStore(root, { isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value), decryptString: data => data.toString() }, 'win32')
  for (const provider of ['autotechnics', 'gpl', 'elit'] as const) access.save(provider, credentials)
  access.save('omega', { key: 'fixture' })
  const state = { count: 1, offline: false, truncated: false, page: 0, currency: 'UAH', elitCalls: 0, requireInternal: false, refused: false }
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    if (state.offline) throw new Error('offline')
    if (url.includes('econnector.elit.cz')) {
      state.elitCalls++
      const body = String(init?.body)
      if (state.refused) return new Response(elit.replace('AccessGranted', 'UserNotAllowed'))
      if (state.requireInternal && body.includes('<b:getItem>')) return new Response('<Envelope><return><internalNo>12</internalNo></return></Envelope>')
      if (state.requireInternal && !body.includes('<itemNo>12</itemNo>')) return new Response('<Envelope><return><LoginStatus>AccessGranted</LoginStatus></return></Envelope>')
      return new Response(elit.replace('UAH', state.currency))
    }
    if (url.endsWith('/profile/account')) return Response.json({ Success: true })
    if (url.endsWith('/pricelist/paged')) {
      state.page = JSON.parse(String(init?.body)).From
      if (state.count > 1) return Response.json({ Total: state.count, Result: Array.from({ length: Math.min(1000, state.count - state.page * 1000) }, (_, i) => ({
        ProductId: state.page * 1000 + i + 1, Number: 'ABC' + (state.page * 1000 + i + 1), Description: 'Фільтр', Price: 42,
      })) })
      return Response.json({ Result: [{ ProductId: 1, Number: 'ASCD-ESC', Description: 'Фільтр масляний', Price: 100,
        Rests: [{ Key: 'K', Value: '2' }] }], Total: 1 })
    }
    if (url.endsWith('/getAllCrosses')) return Response.json({ Data: [{ Code: 'W79', Brand: 'MANN' }] })
    if (url.includes('/api/v2/prices?')) return Response.json({ data: [{ cid: 9, article: 'GF-82', name: 'Фільтр', prices: [{ price: 127 }],
      warehouses: [{ name: 'Київ', quantity: 8 }] }], meta: { total: 1, lastPage: 1 } })
    if (url.endsWith('/location/list')) return Response.json({ data: { rows: [{ code: 'K', name2: 'Київ' }] } })
    if (url.endsWith('/item/item-data')) return new Response(JSON.stringify([source]).slice(0, state.truncated ? -1 : undefined))
    if (url.includes('gpl.ua/') || url.endsWith('/auth/login')) return Response.json({ data: { token: 'fixture' } })
    throw new Error('Unexpected route')
  }
  const open = (copy: ConstructorParameters<typeof DirectCatalog>[0]['copy'] = () => null) => {
    const catalog = new DirectCatalog({ root: () => root, access: () => access, copy, retail: () => null, canRun: () => true, fetchImpl })
    catalog.refresh()
    cleanups.push(() => catalog.close())
    return catalog
  }
  return { open, access, state, fetchImpl, root }
}
it('reads zero-based Omega pages and restores a missing first page after an interrupted legacy pass', async () => {
  const { open, access, state, root } = setup()
  state.count = 1002
  const first = open()
  await first.step('omega')
  expect(state.page).toBe(0)
  expect(first.local('ABC1', 'owner', [])[0]?.number).toBe('ABC1')
  first.close()
  const second = open()
  await second.step('omega')
  expect(state.page).toBe(1)
  expect(second.status().omega.message).toContain('1002')
  second.close()
  const saved = access.status().find(row => row.provider === 'omega')!.saved_at!
  const store = PriceCopyStore.open(path.join(root, 'cache', 'direct', 'omega', String(Date.parse(saved))))
  const pass = Date.now()
  store.applyRows([1001, 1002].map(n => ({ c: 'omega', e: String(n), n: 'ABC' + n, k: 'ABC' + n, t: 'Фільтр', b: null,
    bc: null, i: null, p: 4200, r: 5200, s: [], q: 0, pid: null })), pass)
  store.finishFull('omega', pass, new Date().toISOString())
  store.setMeta('direct-job', JSON.stringify({ page: 2, pass, seen: 2, written: 2, total: 1002 }))
  store.close()
  const repair = open()
  await repair.step('omega')
  expect(state.page).toBe(0)
  expect(repair.status().omega.message).toContain('1002')
  expect(repair.local('ABC1002', 'cashier', [])[0]?.number).toBe('ABC1002')
})
it('continues from the validated first page when the Omega total has changed during recovery', async () => {
  const { open, access, state, root } = setup()
  const saved = access.status().find(row => row.provider === 'omega')!.saved_at!
  const store = PriceCopyStore.open(path.join(root, 'cache', 'direct', 'omega', String(Date.parse(saved))))
  store.setMeta('direct-job', JSON.stringify({ page: 2, pass: 1234, seen: 2, written: 2, total: 1002 }))
  store.close()
  state.count = 1003
  const first = open()
  await first.step('omega')
  expect(state.page).toBe(0)
  expect(first.status().omega.message).toContain('1000 із 1003')
  first.close()
  const second = open()
  await second.step('omega')
  expect(state.page).toBe(1)
  expect(second.status().omega.message).toContain('1003 позицій')
  expect(second.local('ABC1003', 'cashier', [])[0]?.number).toBe('ABC1003')
})

it('never restores stale quantities or barcodes after a supplier renumbers an item', async () => {
  const { open, root } = setup()
  const base = PriceCopyStore.open(root)
  cleanups.push(() => base.close())
  base.saveHead([{ id: 'cloud', supplier_id: 's', name: 'Наш постачальник', provider: 'autotechnics', total: 2 }], [], 20)
  const old = { c: 'cloud', e: source.ItemNo, n: 'W79OLD', k: 'W79OLD', b: 'MANN', t: source.Name,
    bc: '1234567890123', i: null, p: 9000, r: 12500, s: [{ w: 'Київ', q: 8 }], q: 8, pid: 'p' }
  base.applyRows([old, { ...old, e: 'REMOVED', n: 'DEL79', k: 'DEL79' }], 1)
  const catalog = open(() => base)
  await catalog.step('autotechnics')
  const local = (q: string) => catalog.local(q, 'cashier', searchCopy(base, q, false, 'old'))
  expect(local('W79OLD')[0]).toMatchObject({ number: 'W79', total_qty: 3, product_id: 'p' })
  expect(local('W79OLD')[0]).not.toHaveProperty('purchase_price')
  expect(local('DEL79')).toEqual([])
  expect(catalog.barcode(old.bc)).toBeNull()
  expect(catalog.barcode(source.Barcode)?.articles[0].number).toBe('W79')
  const zero = priceRowToOffer({ ...source, CatItemNo: 'WNEW', Київ: 0 }, new Map())!
  catalog.remember('WNEW', [zero])
  expect(local('W79OLD')[0]).toMatchObject({ number: 'WNEW', total_qty: 0, stock: [] })
})
it('verifies the four direct account contracts and rejects an unconfirmed ELIT response', async () => {
  const { fetchImpl, access } = setup()
  for (const provider of ['autotechnics', 'omega', 'gpl', 'elit'] as const) await verifyAccess(provider, access.get(provider)!, fetchImpl)
  await expect(verifyAccess('elit', credentials, async () => new Response('<return/>'))).rejects.toThrow()
})
it('asks ELIT for a known Omega analogue on the first lookup and keeps it offline without leaking costs', async () => {
  const { open, state } = setup()
  const catalog = open()
  await catalog.step('omega')
  const find = (c: DirectCatalog) => c.crosses('ASCD-ESC', 'cashier', (q, role) => c.local(q, role, []))
  const answer = await find(catalog)
  expect(answer?.crosses[0].supplier).toMatchObject([{ supplier: 'Еліт', number: 'W79', total_qty: 7 }])
  expect(answer?.crosses[0].supplier[0]).toHaveProperty('copy_at',expect.any(String))
  expect(JSON.stringify(answer)).not.toContain('purchase_price')
  await find(catalog)
  expect(state.elitCalls).toBe(1)
  catalog.close()
  state.offline = true
  const offline = open()
  expect((await find(offline))?.crosses).toEqual(answer?.crosses)
  expect(offline.status().elit.message).toContain('не відповів')
  expect(offline.status().elit.message).not.toContain('гривнях')
})

it('reports a failed Omega cross query without hiding the local original', async () => {
  const { open, state } = setup()
  const catalog = open()
  await catalog.step('omega')
  state.offline = true
  const read = (q: string, role: string) => catalog.local(q, role, [])
  const check = () => catalog.crosses('ASCD-ESC', 'cashier', read)
  expect(await check()).toMatchObject({ incomplete: true, crosses: [] })
  expect(read('ASCD-ESC', 'cashier')).toMatchObject([{ total_qty: 2 }])
  expect(await check()).toMatchObject({ pending: true })
})

it('uses getItem for an empty single lookup and retries the returned internal number', async () => {
  const { open, state } = setup()
  state.requireInternal = true
  const catalog = open()
  expect((await catalog.elit('W79', 'manager', 3500))[0]).toMatchObject({ supplier: 'Еліт', total_qty: 7 })
  expect(state.elitCalls).toBe(3)
})

it('uses the original ELIT article when the short response has no price and saves the result offline', async () => {
  const { root, access, open } = setup()
  const base = PriceCopyStore.open(path.join(root, 'shared'))
  cleanups.push(() => base.close())
  base.saveHead([{ id: 'cloud', supplier_id: 's', name: 'Еліт', provider: 'elit', total: 1 }], [], 10)
  base.applyRows([{ c: 'cloud', e: '12', n: '317 428', k: '317428', b: 'SACHS', t: 'Амортизатор', bc: null,
    i: null, p: 100, r: 150, s: [], q: 0, pid: null }], 1)
  const calls: string[] = []
  const catalog = new DirectCatalog({ root: () => root, access: () => access, copy: () => base, retail: () => null,
    canRun: () => true, fetchImpl: async (_, init) => {
      const body = String(init?.body)
      calls.push(body)
      if (body.includes('<b:getItem>')) return new Response('<Envelope><return><internalNo>12</internalNo></return></Envelope>')
      const answer = elit.replace('W79', '317 428').replace('MANN', 'SACHS').replace('Фільтр', 'Амортизатор')
      return new Response(body.includes('<itemNo>12</itemNo>') ? answer : answer.replace(/<ItemsInfo>.*<\/ItemsInfo>/, ''))
    } })
  cleanups.push(() => catalog.close())
  catalog.refresh()
  expect((await catalog.elit('317428', 'manager', 3500))[0]).toMatchObject({ number: '317 428', total_qty: 7 })
  expect(calls[1]).toContain('<activeItemNo>317 428</activeItemNo>')
  catalog.close()
  const restored = open(() => base)
  expect(restored.local('317 428', 'cashier', [])).toMatchObject([{ number: '317 428', total_qty: 7 }])
  expect(restored.local('317428', 'cashier', [])[0]).not.toHaveProperty('purchase_price')
})

it('does not run getItem per cross or confuse a refused eConnector login with a currency error', async () => {
  const { open, state } = setup()
  state.requireInternal = true
  const catalog = open()
  await catalog.step('omega')
  await catalog.crosses('ASCD-ESC', 'owner', (q, role) => catalog.local(q, role, []))
  expect(state.elitCalls).toBe(1)
  state.requireInternal = false
  state.refused = true
  expect(await catalog.elit('W79', 'manager', 3000)).toEqual([])
  expect(catalog.status().elit.message).toContain('eConnector')
  expect(catalog.status().elit.error).toBe(true)
})

it('loads three price lists, stores ELIT in UAH, preserves roles, barcode and Omega crosses offline after restart', async () => {
  const { open, state } = setup()
  const catalog = open()
  for (const provider of ['autotechnics', 'omega', 'gpl'] as const) await catalog.step(provider)
  expect(state.page).toBe(0)
  expect(catalog.local('ASCD-ESC', 'owner', [])[0]).toMatchObject({ purchase_price: 10000, total_qty: 2 })
  expect(catalog.local('GF82', 'owner', [])[0]).toMatchObject({ purchase_price: 12700, total_qty: 8 })
  expect(catalog.local('W79', 'cashier', [])[0]).toMatchObject({ total_qty: 3 })
  expect((await catalog.elit('W79', 'cashier', 2000))[0]).toMatchObject({ total_qty: 7, live: true })
  const crosses = await catalog.crosses('ASCD-ESC', 'cashier', (q, role) => catalog.local(q, role, []))
  expect(crosses?.crosses[0]).toMatchObject({ code: 'W79', replacement_type: 'Омега' })
  catalog.close()
  state.offline = true
  const offline = open()
  expect(offline.barcode('4821234567890')?.articles[0]).toMatchObject({ number: 'W79' })
  const found = offline.local('W79', 'cashier', [])
  expect(found).toHaveLength(2)
  expect(JSON.stringify(found)).not.toContain('purchase_price')
  expect((await offline.crosses('ASCD-ESC', 'cashier', (q, role) => offline.local(q, role, [])))?.crosses).toEqual(crosses?.crosses)
  await offline.step('gpl')
  expect(offline.status().gpl.error).toBe(true)
  expect(offline.local('GF82', 'owner', [])).toHaveLength(1)
})
it('does not replace a good list with a truncated stream or foreign ELIT prices', async () => {
  const { open, state } = setup()
  const catalog = open()
  await catalog.step('autotechnics')
  state.truncated = true
  state.currency = 'EUR'
  await catalog.step('autotechnics')
  expect(catalog.status().autotechnics.error).toBe(true)
  expect(await catalog.elit('W79', 'owner', 3000)).toEqual([])
  expect(catalog.local('W79', 'owner', [])).toHaveLength(1)
})
it('finishes a complete first price list even when the shared copy counted more rows', async () => {
  const { open } = setup()
  const copy = { connections: () => [{ id: 'cloud', provider: 'autotechnics', name: 'Автотехнікс', supplier_id: null, total: 149617 }], warehouses: () => [] }
  const catalog = open(() => copy as never)
  await catalog.step('autotechnics')
  expect(catalog.status().autotechnics.error).toBeFalsy()
  expect(catalog.status().autotechnics.message).toContain('Прайс оновлено')
  expect(catalog.local('W79', 'owner', [])).toHaveLength(1)
})
it('persists a proposed filter analogue without mixing pads, keeps the original barcode, isolates removed accounts', async () => {
  const { open, access } = setup()
  const catalog = open()
  await catalog.step('autotechnics')
  const offer = (code: string, name: string) => priceRowToOffer({ ...source, Name: name, ItemNo: 'MANN ' + code, CatItemNo: code, Barcode: null }, new Map())!
  catalog.remember('W79', [offer('W79', source.Name), offer('W80', source.Name), offer('BAD45', 'Колодки гальмівні')])
  catalog.close()
  const offline = open()
  const answer = await offline.crosses('W79', 'cashier', (q, role) => offline.local(q, role, []))
  expect(answer?.crosses.map(c => c.code)).toEqual(['W80'])
  expect(offline.barcode('4821234567890')?.articles[0].number).toBe('W79')
  access.remove('autotechnics')
  offline.changed('autotechnics')
  expect(offline.local('W79', 'owner', [])).toEqual([])
})
it.each(['search', 'crosses', 'by-barcode'])('asks the server once after an empty local %s and reuses the empty result on failure', async kind => {
  const answer = { status: 200, text: '{"data":["W80"]}', content_type: 'application/json' }
  const assistant = vi.fn().mockResolvedValueOnce(answer).mockRejectedValueOnce(new Error('offline'))
  const search = vi.fn(() => ({ offers: [], at: null }))
  const localLookup = vi.fn(async () => ({ crosses: [], articles: [] }))
  let handle!: (event: unknown, value: unknown) => unknown
  registerSupplierOffersRelay({ handle: (_, handler) => { handle = handler }, session: () => ({ id: 'x', role: 'cashier' }),
    link: () => ({ available: () => true, assistant }), isMainTill: () => true, preferLocal: () => true,
    copy: () => ({ search }), localLookup })
  expect(await handle(null, { kind, q: 'W79' })).toEqual(answer)
  expect(await handle(null, { kind, q: 'W79' })).toMatchObject({ status: 200 })
  expect(assistant).toHaveBeenCalledTimes(2)
  expect(kind === 'search' ? search : localLookup).toHaveBeenCalledTimes(2)
})
it('serves search, crosses and barcodes directly even with a registered server link', async () => {
  const assistant = vi.fn()
  let handle!: (event: unknown, value: unknown) => unknown
  registerSupplierOffersRelay({ handle: (_, handler) => { handle = handler }, session: () => ({ id: 'x', role: 'cashier' }),
    link: () => ({ available: () => true, assistant }), isMainTill: () => true, preferLocal: () => true,
    copy: () => ({ search: () => ({ offers: [{ number: 'W79' }], at: null }) }),
    localLookup: async kind => kind === 'crosses' ? { crosses: [{ code: 'W80' }] } : { articles: [{ number: 'W79' }] } })
  for (const kind of ['search', 'crosses', 'by-barcode']) expect(await handle(null, { kind, q: 'W79' })).toMatchObject({ status: 200 })
  expect(assistant).not.toHaveBeenCalled()
})
