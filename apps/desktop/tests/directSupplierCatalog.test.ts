import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { SupplierAccessStore } from '../src/supplierDirect/accessStore'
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
  const state = { offline: false, truncated: false, page: 0, currency: 'UAH' }
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    if (state.offline) throw new Error('offline')
    if (url.includes('econnector.elit.cz')) return new Response(elit.replace('UAH', state.currency))
    if (url.endsWith('/profile/account')) return Response.json({ Success: true })
    if (url.endsWith('/pricelist/paged')) {
      state.page = JSON.parse(String(init?.body)).From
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
  return { open, access, state, fetchImpl }
}
it('verifies the four direct account contracts and rejects an unconfirmed ELIT response', async () => {
  const { fetchImpl, access } = setup()
  for (const provider of ['autotechnics', 'omega', 'gpl', 'elit'] as const) await verifyAccess(provider, access.get(provider)!, fetchImpl)
  await expect(verifyAccess('elit', credentials, async () => new Response('<return/>'))).rejects.toThrow()
})
it('loads three price lists, stores ELIT in UAH, preserves roles, barcode and Omega crosses offline after restart', async () => {
  const { open, state } = setup()
  const catalog = open()
  for (const provider of ['autotechnics', 'omega', 'gpl'] as const) await catalog.step(provider)
  expect(state.page).toBe(1)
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
it('serves search, crosses and barcodes directly even with a registered server link', async () => {
  const assistant = vi.fn()
  let handle!: (event: unknown, value: unknown) => unknown
  registerSupplierOffersRelay({ handle: (_, handler) => { handle = handler }, session: () => ({ id: 'x', role: 'cashier' }),
    link: () => ({ available: () => true, assistant }), isMainTill: () => true, preferLocal: () => true,
    copy: () => ({ search: () => ({ offers: [], at: null }) }), localLookup: async kind => ({ kind }) })
  for (const kind of ['search', 'crosses', 'by-barcode']) expect(await handle(null, { kind, q: 'W79' })).toMatchObject({ status: 200 })
  expect(assistant).not.toHaveBeenCalled()
})
