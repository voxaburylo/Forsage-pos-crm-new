import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isAssistantRequest } from '../src/link/tillDeviceLink'
import { registerSupplierOffersRelay, supplierOffersPath } from '../src/link/supplierOffersRelay'
import { PriceCopyStore } from '../src/supplierCopy/priceCopyStore'
import { barcodePrice, type BarcodeOfferRow } from '../src/supplierDirect/barcodePrice'
import { DirectCatalog } from '../src/supplierDirect/directCatalog'

// 26.12.2026 (власник): скан у приході → назва й ціна Автотехнікса.
const row = (external_id: string, extra: Partial<BarcodeOfferRow> = {}): BarcodeOfferRow =>
  ({ supplier: 'Автотехнікс', external_id, number: '218.580s', brand: 'ELRING', name: 'Кільце гумове', purchase_price: 15000, ...extra })
const retail = (purchase: number) => purchase * 2

describe('barcode → Autotechnics price', () => {
  it('asks the supplier by the article number and prefers the live price', async () => {
    const live = vi.fn(async () => [{ external_id: 'OTHER', purchase_price: 1 }, { external_id: 'EL 218.580', purchase_price: 15920 }])
    expect(await barcodePrice('4041248999844', true, { rows: () => [row('EL 218.580')], live, retail }))
      .toEqual({ barcode: '4041248999844', offers: [{ supplier: 'Автотехнікс', external_id: 'EL 218.580', number: '218.580s', brand: 'ELRING', name: 'Кільце гумове',
        purchase_price: 15920, retail_price: 31840, live: true }] })
    expect(live).toHaveBeenCalledWith('218.580s')
  })
  it('falls back to the loaded price list without internet', async () => {
    for (const live of [async () => null, async () => { throw new Error('offline') }, async () => [{ external_id: 'EL 218.580' }]])
      expect((await barcodePrice('4041248999844', true, { rows: () => [row('EL 218.580')], live, retail }))?.offers[0]).toMatchObject({ purchase_price: 15000, retail_price: 30000, live: false })
  })
  it('hides the purchase price from staff without the right', async () => {
    const answer = await barcodePrice('4041248999844', false, { rows: () => [row('EL 218.580')], live: async () => [{ external_id: 'EL 218.580', purchase_price: 15920 }], retail })
    expect(answer?.offers[0]).not.toHaveProperty('purchase_price')
    expect(answer?.offers[0].retail_price).toBe(31840)
  })
  it('takes only Autotechnics, once per item; several items are all returned and nobody is asked', async () => {
    const live = vi.fn(async () => null)
    expect(await barcodePrice('1', true, { rows: () => [row('x', { supplier: 'Омега' })], live, retail })).toBeNull()
    const two = await barcodePrice('1', true, { rows: () => [row('a'), row('a'), row('b')], live, retail })
    expect(two?.offers.map(offer => offer.external_id)).toEqual(['a', 'b'])
    expect(live).not.toHaveBeenCalled()
  })
})

describe('the command for receiving', () => {
  const cleanups: Array<() => void> = []
  afterEach(() => { for (const close of cleanups.splice(0).reverse()) close() })
  it('is a narrow read-only path, on the main PC and with the device key', () => {
    expect(supplierOffersPath({ kind: 'barcode-price', q: '4041248999844' })).toBe('/supplier-offers/barcode-price?q=4041248999844')
    expect(isAssistantRequest('GET', '/supplier-offers/barcode-price?q=4041248999844')).toBe(true)
    expect(isAssistantRequest('POST', '/supplier-offers/barcode-price?q=4041248999844')).toBe(false)
  })
  it('is answered from the main PC without the server and knows who is asking', async () => {
    const assistant = vi.fn(async () => ({ status: 200, content_type: 'application/json', text: '{"data":null}' }))
    const localLookup = vi.fn(async (_kind: string, q: string) => q === '4041248999844' ? { barcode: q, offers: [{ number: '218.580' }] } : null)
    let handle!: (event: unknown, value: unknown) => unknown
    registerSupplierOffersRelay({ handle: (_, handler) => { handle = handler }, session: () => ({ id: 'cashier-1', role: 'cashier' }),
      link: () => ({ available: () => true, assistant }), isMainTill: () => true, preferLocal: () => true, localLookup })
    expect(await handle(null, { kind: 'barcode-price', q: '4041248999844' })).toMatchObject({ status: 200 })
    expect(localLookup).toHaveBeenCalledWith('barcode-price', '4041248999844', 'cashier', 'cashier-1')
    expect(assistant).not.toHaveBeenCalled()
    // Немає в прайсах цього ПК — питаємо сервер.
    await handle(null, { kind: 'barcode-price', q: '9999999999994' })
    expect(assistant).toHaveBeenCalledTimes(1)
  })
  it('the picking lookup still does not reveal prices, although the rows now carry them', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'barcode-price-'))
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    const store = PriceCopyStore.open(root)
    cleanups.push(() => store.close())
    store.saveHead([{ id: 'c', supplier_id: null, name: 'Автотехнікс', provider: 'autotechnics', total: 1 }], [], 20)
    store.applyRows([{ c: 'c', e: 'EL 218.580', n: '218.580', k: '218580', b: 'ELRING', t: 'Кільце гумове', bc: '4041248999844', i: null, p: 15000, r: 20000, s: [], q: 0, pid: null }], 1)
    const catalog = new DirectCatalog({ root: () => root, access: () => null, copy: () => store, retail: () => null, canRun: () => false })
    cleanups.push(() => catalog.close())
    expect(catalog.barcodeRows('4041 248-999844')).toMatchObject([{ external_id: 'EL 218.580', purchase_price: 15000 }])
    expect(JSON.stringify(catalog.barcode('4041248999844'))).not.toContain('15000')
    expect(catalog.barcodeRows('EL 218.580')).toEqual([])
    expect(catalog.barcode('EL 218.580')).toBeNull()
  })
})
