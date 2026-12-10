import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { cheapestOffer, itemPurchaseText, purchaseText, rowPurchase, supplierFromPurchase } from './orderPriceView'
import { lineSourceOptions, manyMakers, sourceLabel } from './orderLineSources'

// 05.12.2026 (пакет 169, власник: «по замовленнях менеджер має бачити ціну закупки й ціну продажу»).
const offer = (supplier: string, retail: number, purchase: number | undefined, qty = 3): SupplierOffer => ({
  supplier, supplier_id: null, external_id: supplier + retail, number: 'W79', brand: 'MANN-FILTER', name: 'Фільтр масляний s', image_url: null,
  retail_price: retail, purchase_price: purchase, total_qty: qty, product_id: null, stock: [{ warehouse: 'Київ 1', city: null, qty, days_to_ship: 1 }],
})
const product = { id: 'p1', purchase_price: 24000, retail_price: 36500 } as Product

describe('purchase next to the selling price in orders', () => {
  const offers = [offer('Автотехнікс', 33000, 25000), offer('Омега', 32000, 24500), offer('GPL', 20000, 15000, 0)]

  it('the purchase belongs to the price the row shows', () => {
    // Наша картка — закупка картки.
    expect(rowPurchase({ kind: 'ours', ours: { id: 'p1', name: 'Фільтр s', sku: 'W79', qty: 2, price: 36500, product }, offers })).toBe(24000)
    // Товар постачальника — закупка найдешевшого з тих, що є (GPL без залишку не рахується).
    expect(cheapestOffer(offers)?.supplier).toBe('Омега')
    expect(rowPurchase({ kind: 'supplier', ours: null, offers })).toBe(24500)
    expect(supplierFromPurchase({ offers })).toBe(24500)
  })

  it('an unknown or hidden purchase writes nothing', () => {
    expect(rowPurchase({ kind: 'supplier', ours: null, offers: [offer('Омега', 32000, undefined)] })).toBeNull()
    expect(rowPurchase({ kind: 'ours', ours: { id: 'p1', name: 's', sku: null, qty: 0, price: 0, product: { ...product, purchase_price: 0 } }, offers: [] })).toBeNull()
    expect(purchaseText(24500, true)).toMatch(/^закупка 245,00/)
    expect(purchaseText(24500, false)).toBe('')
    expect(purchaseText(null, true)).toBe('')
    expect(purchaseText(Number.NaN, true)).toBe('')
  })

  it('a saved order line says when the purchase was never entered; a service has none', () => {
    expect(itemPurchaseText({ buy_price: 24000, item_type: 'product' }, true)).toMatch(/^закупка 240,00/)
    expect(itemPurchaseText({ buy_price: 0, item_type: 'product' }, true)).toBe('закупка не вказана')
    expect(itemPurchaseText({ item_type: 'product' }, true)).toBe('закупка не вказана')
    expect(itemPurchaseText({ buy_price: 0, item_type: 'service' }, true)).toBe('')
    expect(itemPurchaseText({ buy_price: 24000, item_type: 'product' }, false)).toBe('')
  })

  it('MANN and MANN-FILTER are one maker in «Де взяти»; kopecks go after a comma', () => {
    const line = { name: 'Фільтр масляний s', sku: 'W79' }
    const options = lineSourceOptions(line, [{ ...offer('Автотехнікс', 32000, 24321), brand: 'MANN' }, offer('Омега', 32500, 24828)])
    expect(manyMakers(options)).toBe(false)
    expect(options.map(option => sourceLabel(option, true, manyMakers(options)))).toEqual(['Автотехнікс · 320 грн · закупка 243,21 грн', 'Омега · 325 грн · закупка 248,28 грн'])
    expect(manyMakers([...options, { ...options[0], brand: 'SASIC' }])).toBe(true)
  })

  it('wiring: the search, the full table, the order line on a phone and a saved order show the purchase', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(read('./OrderSearchFocusList.tsx')).toContain('data-search-purchase')
    expect(read('./OrderSearchTable.tsx')).toContain('showPurchase={showPurchase} focus={focus}')
    expect(read('./OrderSearchTable.tsx')).toContain('data-chip-purchase')
    // Плашка постачальника — без міста складу.
    expect(read('./OrderSearchTable.tsx')).not.toContain('{rest.warehouse} —')
    expect(read('./OrderLineRow.tsx')).toContain('<div className="col-span-2 -order-1 lg:order-3" data-order-line-buy-block>')
    expect(read('./OrderDetailPage.tsx')).toContain('data-order-item-purchase')
  })
})
