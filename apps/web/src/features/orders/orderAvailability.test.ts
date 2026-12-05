import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { buildAvailability, codeKey, sortedStock, supplierColumns, supplierOfferFields } from './orderAvailabilityModel'

// 30.11.2026, власник: «вбив артикул — і показують, на якому складі є товар: на нашому, на Омезі чи на GPL, назва товару —
// щоб менеджеру з підбору запчастин було зручно й швидко».
const offer = (over: Partial<SupplierOffer>): SupplierOffer => ({ supplier: 'Омега', supplier_id: 's-omega', external_id: '1', number: 'W712/95', brand: 'MANN', name: 'Фільтр масляний',
  image_url: null, retail_price: 37000, total_qty: 80, product_id: null, stock: [{ warehouse: 'Київ 1', city: 'Київ', qty: 80, days_to_ship: 3 }], ...over })
const product = (over: Partial<Product>) => ({ id: 'p1', name: 'Фільтр масляний MANN W712/95', sku: 'W712/95', qty_on_hand: 14, qty_available: 14, retail_price: 37000, ...over }) as Product
const crosses: SupplierCrossAnswer = { query: 'W71295', pending: false, crosses: [
  { code: 'OC 90', brand: 'KNECHT', replacement_type: null, ours: [], supplier: [
    { external_id: '101', number: 'OC 90', brand: 'KNECHT', name: 'Фільтр масляний OC 90', image_url: null, retail_price: 28500, total_qty: 25, supplier: 'Омега', supplier_id: 's-omega', stock: [{ warehouse: 'Львів 2', city: null, qty: 25, days_to_ship: null }] },
    { external_id: 'g7', number: 'OC90', brand: 'Knecht', name: 'Фільтр оливи OC90', image_url: null, retail_price: 29000, total_qty: 6, supplier: 'GPL', supplier_id: null, stock: [{ warehouse: 'ПЛТВ', city: null, qty: 6, days_to_ship: 3 }] },
  ] },
  { code: 'WL7168', brand: 'WIX', replacement_type: null, ours: [{ id: 'p9', name: 'Фільтр WIX WL7168', sku: 'WL7168', qty_on_hand: 2, retail_price: 33000 }], supplier: [] },
  { code: 'H 14 W', brand: 'HENGST', replacement_type: null, ours: [], supplier: [] },
] }

describe('«where is it» table in the order form', () => {
  it('the searched article first with our stock and each supplier; analogs: ours in stock, then suppliers, then numbers without stock', () => {
    const rows = buildAvailability({ query: 'w 712/95', direct: [offer({})], local: [product({}), product({ id: 'p2', sku: 'OTHER' })], crosses })
    expect(rows.map(row => [row.isQuery, row.code, row.oursQty, row.offers.map(o => o.supplier).join('+'), row.inStock])).toEqual([
      [true, 'W712/95', 14, 'Омега', true],
      [false, 'WL7168', 2, '', true],
      [false, 'OC 90', 0, 'Омега+GPL', true],
      [false, 'H 14 W', 0, '', false],
    ])
    expect(rows[0].ours[0].product?.id).toBe('p1') // наш залишок — з каси, картку можна додати одразу
    expect(rows[2].name).toBe('Фільтр масляний OC 90')
    expect(rows[2].days).toBe(3)
    expect(rows[2].price).toBe(28500)
    expect(supplierColumns(rows)).toEqual(['Омега', 'GPL'])
  })

  it('our card found only in the cloud copy takes the exact stock from the till when the till found it too', () => {
    const rows = buildAvailability({ query: 'W712/95', direct: [], local: [product({ id: 'p9', sku: 'WL7168', qty_available: 5, qty_on_hand: 5 })], crosses })
    expect(rows.find(row => row.code === 'WL7168')?.oursQty).toBe(5)
  })

  it('without supplier answers it still shows our own stock for the article; a word query shows nothing', () => {
    expect(buildAvailability({ query: 'W712/95', direct: [], local: [product({})], crosses: null }).map(row => [row.isQuery, row.oursQty])).toEqual([[true, 14]])
    expect(buildAvailability({ query: 'W7', direct: [offer({})], local: [], crosses })).toEqual([])
  })

  it('warehouses: the fastest first, then where there are more; empty ones are not offered', () => {
    expect(sortedStock(offer({ stock: [
      { warehouse: 'Львів 2', city: null, qty: 25, days_to_ship: null }, { warehouse: 'Київ 1', city: null, qty: 5, days_to_ship: 3 },
      { warehouse: 'Київ 5', city: null, qty: 9, days_to_ship: 3 }, { warehouse: 'Одеса 1', city: null, qty: 0, days_to_ship: 1 },
    ] })).map(rest => rest.warehouse)).toEqual(['Київ 5', 'Київ 1', 'Львів 2'])
    expect(codeKey(' 0 986-452/041 ')).toBe('0986452041')
  })

  it('a supplier warehouse becomes an order line «under order»: name with the supplier only (05.12.2026), date from days, no stock card', () => {
    const fields = supplierOfferFields({ offer: offer({ purchase_price: 19800 }), warehouse: { warehouse: 'Київ 1', city: null, qty: 80, days_to_ship: 3 } }, new Date(2026, 10, 30, 12))
    expect(fields).toEqual({ source_type: 'supplier', name: 'Фільтр масляний MANN W712/95 (Омега)', sku: 'W712/95', supplier_id: 's-omega',
      supplier_hint: '', expected_date: '2026-12-03', buy_price: '198.00', sell_price: '370.00', sell_auto: true })
  })

  it('wiring: one block instead of two, arrows move between buttons, our goods are added through the till card', () => {
    const form = readFileSync(new URL('./OrderFormPage.tsx', import.meta.url), 'utf8')
    expect(form).not.toContain('SupplierCrossHints')
    expect(form).toContain('onPickOurs={ours => { void addAvailableOurs(ours) }}')
    expect(form).toMatch(/async function addAvailableOurs[\s\S]{0,300}productApi\.get\(ours\.id\)/)
    // 30.11.2026 (пакет Б): «Де є» стала частиною єдиної таблиці результатів (OrderSearchTable.tsx).
    const view = readFileSync(new URL('./OrderSearchTable.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./useSupplierAnswers.ts', import.meta.url), 'utf8')
    expect(view).toContain('onKeyDown={moveFocus}')
    expect(view).toContain("'/api/v1/supplier-offers/crosses?q='")
  })
})
