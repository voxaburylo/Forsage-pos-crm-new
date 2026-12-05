import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { shouldFillFromSku, shouldFillName } from './orderArticleLookup'
import {
  clearLineSourceCache, currentSourceKey, lineSourceOptions, lineWithOurCard, loadLineSources, ourCardForLine, shownSources, sourceHint, sourceLabel, sourcePatch,
} from './orderLineSources'

// 04.12.2026 (власник: «вибір постачальника з випадаючого списку, ціна в пріоритеті менша… очищення номенклатури
// хрестиком, потім можна ввести вручну»).
const offer = (supplier: string, id: string, price: number, stock: Array<[string, number, number | null]>, extra: Partial<SupplierOffer> = {}): SupplierOffer => ({
  supplier, supplier_id: 'sup-' + supplier, external_id: id, number: 'W 712/75', brand: 'MANN-FILTER', name: 'Фільтр масляний s', image_url: null,
  retail_price: price, purchase_price: Math.round(price * 0.7), total_qty: stock.reduce((sum, rest) => sum + rest[1], 0), product_id: null,
  stock: stock.map(([warehouse, qty, days]) => ({ warehouse, city: null, qty, days_to_ship: days })), ...extra,
})
const product = (id: string, sku: string, qty: number, extra: Partial<Product> = {}): Product => ({
  id, sku, name: 'Фільтр масляний MANN W712/75 s', barcode: null, brand_id: null, category_id: null, unit: 'шт', purchase_price: 20000, retail_price: 31000, qty_on_hand: qty,
  reorder_point: 0, notes: null, is_active: true, is_service: false, storage_bin: null, is_favorite: null, photo_url: null, specs: null, created_at: '', updated_at: '', ...extra,
})
const row = { name: 'Фільтр масляний s MANN-FILTER W 712/75 (Омега, Київ 1)', sku: 'W712/75', qty: '2', sell_price: '450.00', buy_price: '315.00', supplier_id: 'sup-Омега', expected_date: '', product_id: null, source_type: 'supplier' as const }
const now = new Date(2026, 11, 4)

describe('«Де взяти» in an order line', () => {
  const omega = offer('Омега', 'o1', 45000, [['Київ 1', 80, 3], ['Харків', 5, 1], ['Порожній s', 0, 1]])
  const gpl = offer('GPL', 'g1', 41000, [['ПЛТВ', 6, 5]])
  const options = lineSourceOptions(row, [omega, gpl, offer('GPL', 'g2', 39000, [['ПЛТВ', 9, 1]], { number: 'OC 90' }), offer('Омега', 'o3', 30000, [], { total_qty: 0 })])

  it('lists warehouses of the same number only, the cheapest first, then the faster one', () => {
    expect(options.map(option => option.supplier + ' ' + option.warehouse)).toEqual(['GPL ПЛТВ', 'Омега Харків', 'Омега Київ 1'])
    // 05.12.2026 (власник: «без строків поставки, ми їх і так знаємо»): у підписі складу строку немає.
    expect(sourceLabel(options[0])).toBe('GPL · ПЛТВ · 6 шт · 410 грн')
    expect(sourceLabel(options[0], true)).toBe('GPL · ПЛТВ · 6 шт · 410 грн · закупка 287 грн')
    for (const option of options) expect(sourceLabel(option, true, true)).not.toContain('дн.')
    expect(lineSourceOptions({ name: 'x', sku: 'W7' }, [omega])).toEqual([])
  })

  it('the same number of another maker is another product: with several makers only the one named in the line stays', () => {
    const other = offer('GPL', 'g9', 20000, [['ПЛТВ', 3, 1]], { brand: 'SASIC' })
    expect(lineSourceOptions(row, [omega, other]).map(option => option.supplier)).toEqual(['Омега', 'Омега'])
    // Виробника в назві немає — показуємо всіх, з маркою в підписі.
    const both = lineSourceOptions({ name: 'Фільтр s', sku: 'W712/75' }, [omega, other])
    expect(both.map(option => option.brand)).toEqual(['SASIC', 'MANN-FILTER', 'MANN-FILTER'])
    expect(sourceLabel(both[0], false, true)).toContain('GPL SASIC · ПЛТВ')
  })

  it('never offers a selling price below the purchase price', () => {
    const [cheap] = lineSourceOptions(row, [offer('GPL', 'g1', 20000, [['ПЛТВ', 6, 5]], { purchase_price: 26000 })])
    expect(cheap.sell).toBe(26000)
  })

  it('choosing a warehouse sets the supplier, the date, the purchase and the selling price, and renames the warehouse note', () => {
    expect(sourcePatch(row, options[0], options, now)).toEqual({
      source_type: 'supplier', supplier_id: 'sup-GPL', expected_date: '2026-12-09', buy_price: '287.00', sell_price: '410.00', sell_auto: false,
      name: 'Фільтр масляний s MANN-FILTER W 712/75 (GPL, ПЛТВ)',
    })
    // Назву ввели вручну — не чіпаємо; закупку не показують — лишається як була.
    const hidden = { ...options[0], buy: null }
    const manual = sourcePatch({ ...row, name: 'Мій фільтр s', name_manual: true }, hidden, options, now)
    expect(manual).not.toHaveProperty('name')
    expect(manual).not.toHaveProperty('buy_price')
    expect(manual.sell_price).toBe('410.00')
  })

  it('a line of our card keeps the card price unless it is below the new purchase price', () => {
    const card = { ...row, product_id: 'p1', name: 'Картка s', sell_price: '500', buy_price: '200' }
    const kept = sourcePatch(card, options[0], options, now)
    expect(kept).not.toHaveProperty('sell_price')
    expect(kept).not.toHaveProperty('name')
    expect(kept.buy_price).toBe('287.00')
    expect(sourcePatch({ ...card, sell_price: '250' }, options[0], options, now).sell_price).toBe('410.00')
  })

  it('knows which point is chosen now and hints at a cheaper one, without delivery terms', () => {
    expect(currentSourceKey({ source_type: 'warehouse', supplier_id: '' }, options, now)).toBe('warehouse')
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: '' }, options, now)).toBe('supplier')
    const kyiv = currentSourceKey({ source_type: 'supplier', supplier_id: 'sup-Омега', expected_date: '2026-12-07' }, options, now)
    expect(kyiv).toBe('offer:Омега|o1|Київ 1')
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: 'sup-Омега', expected_date: '2026-12-20' }, options, now)).toBe('supplier')
    expect(sourceHint(kyiv, options)).toBe('Є дешевше на 40 грн: GPL ПЛТВ')
    expect(sourceHint(options[0].key, options)).toBe('')
    expect(sourceHint(options[1].key, options)).toBe('Є дешевше на 40 грн: GPL ПЛТВ')
    expect(sourceHint('supplier', options)).toBe('')
    expect(sourceHint(kyiv, options, 3)).toBe('Є на нашому складі: 3 шт')
  })

  it('shows five points and the chosen one; the rest hide under «show more»', () => {
    const many = lineSourceOptions(row, [offer('Омега', 'o1', 45000, Array.from({ length: 8 }, (_, at) => ['Склад s' + at, 8 - at, at] as [string, number, number]))])
    expect(shownSources(many, 'supplier', false)).toHaveLength(5)
    expect(shownSources(many, many[7].key, false).map(option => option.key)).toContain(many[7].key)
    expect(shownSources(many, 'supplier', true)).toHaveLength(8)
  })

  it('our card with the same article and stock turns a free line into a stock line', () => {
    expect(ourCardForLine(row, [product('p1', 'W 712/75', 4), product('p2', 'OC90', 9)])?.id).toBe('p1')
    expect(ourCardForLine(row, [product('p1', 'W 712/75', 0)])).toBeNull()
    expect(ourCardForLine({ ...row, product_id: 'p1' }, [product('p1', 'W 712/75', 4)])).toBeNull()
    // Дві наші картки з таким артикулом — програма не вибирає сама.
    expect(ourCardForLine(row, [product('p1', 'W 712/75', 4), product('p3', 'W712-75', 1)])).toBeNull()
    const rows = [row, { ...row, name: 'Інше s', sku: 'X1' }]
    const [first] = lineWithOurCard(rows, 0, product('p1', 'W 712/75', 4))
    expect(first).toMatchObject({ product_id: 'p1', source_type: 'warehouse', supplier_id: '', expected_date: '', sell_price: '310.00', buy_price: '200.00', qty: '2', stock: 4, name: 'Фільтр масляний MANN W712/75 s' })
    // Ця картка вже є в іншому рядку — кількість додається туди.
    const merged = lineWithOurCard([row, { ...row, product_id: 'p1', qty: '1' }], 0, product('p1', 'W 712/75', 4))
    expect(merged).toHaveLength(1)
    expect(merged[0].qty).toBe('3')
  })

  it('asks the server once per number, keeps the answer five minutes, and retries after a failure', async () => {
    clearLineSourceCache()
    let time = 1_000
    const searchOffers = vi.fn(async () => [omega]), searchOurs = vi.fn(async () => [product('p1', 'W 712/75', 4)])
    const deps = { searchOffers, searchOurs, now: () => time }
    expect((await loadLineSources('W712/75', deps)).offers).toHaveLength(1)
    await loadLineSources('w 712-75', deps)
    expect(searchOffers).toHaveBeenCalledTimes(1)
    time += 6 * 60_000
    await loadLineSources('W712/75', deps)
    expect(searchOffers).toHaveBeenCalledTimes(2)
    expect(await loadLineSources('W7', deps)).toEqual({ offers: [], ours: [], offline: false })
    clearLineSourceCache()
    const failing = vi.fn(async () => { throw new Error('offline') })
    expect(await loadLineSources('W712/75', { ...deps, searchOffers: failing })).toMatchObject({ offers: [], offline: true })
    await loadLineSources('W712/75', { ...deps, searchOffers: failing })
    expect(failing).toHaveBeenCalledTimes(2)
  })
})

describe('the name cleared with the cross is typed by hand and is not replaced', () => {
  it('a manual name stops the lookup by the name and by the article', () => {
    const fresh = { name: 'W712/75', sku: '', supplier_id: '', buy_price: '0' }
    expect(shouldFillName(fresh)).toBe(true)
    expect(shouldFillName({ ...fresh, name_manual: true })).toBe(false)
    expect(shouldFillFromSku({ ...fresh, name: '', sku: 'W712/75' })).toBe(true)
    expect(shouldFillFromSku({ ...fresh, name: '', sku: 'W712/75', name_manual: true })).toBe(false)
  })
  it('wiring: the cross clears the name and marks it manual; the line has one source list; the form draws lines through OrderLines', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    const line = read('./OrderLineRow.tsx')
    expect(line).toContain("onPatch({ name: '', name_manual: true }); nameInput.current?.focus()")
    expect(line).toContain('data-order-line-name-clear')
    expect(line).toContain('<OrderLineSourcePicker row={row} index={index} showPurchase={showPurchase}')
    expect(line).not.toContain('<option value="warehouse">')
    const picker = read('./OrderLineSourcePicker.tsx')
    expect(picker).toContain('aria-label={`Джерело позиції ${index + 1}`}')
    expect(picker).toContain('onPatch(sourcePatch(row, option, options))')
    expect(read('./OrderLines.tsx')).toContain('lineWithOurCard(rows, idx, product)')
    expect(read('./OrderSearchTable.tsx')).toContain('data-chip-price')
  })
})
