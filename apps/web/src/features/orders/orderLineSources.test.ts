import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { refillQuery } from './orderLineRefill'
import {
  autoSourceOption, cardWithSource, clearLineSourceCache, currentSourceKey, lineSourceOptions, lineWithOurCard, loadLineSources, ourCardForLine, shownSources, sourceHint, sourceLabel, sourcePatch,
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
  it('offers a same-brand alternative with the whole quantity on one warehouse without changing manual fields', () => {
    const line = { ...row, qty: '4', sell_manual: true, sell_price: '399.00', source_manual: true }
    const enough = offer('GPL', 'g3', 41000, [['А', 4, 1]], { copy_at: '' })
    const short = offer('Омега', 'o1', 36500, [['А', 2, 1], ['Б', 2, 3]])
    const options = lineSourceOptions(line, [short,enough])
    const key = currentSourceKey(line, options)
    expect(options[0].supplier).toBe('GPL')
    expect(key).toBe(options[1].key)
    expect(autoSourceOption(line,options,key)).toBeNull()
    expect(sourceHint(key, options, 0, 4)).toBe('Доступно 2 з 4 шт · GPL має 4 шт по 410 грн · Копія')
    expect(sourcePatch(line,options[0],options)).not.toHaveProperty('sell_price')
    expect(sourceHint(key, options, 0, 5)).toBe('Доступно 2 з 5 шт')
    expect(sourceHint(key, [{...options[0],brand:'WIX'}, options[1]], 0, 4)).not.toContain('GPL')
  })
  const options = lineSourceOptions(row, [omega, gpl, offer('GPL', 'g2', 39000, [['ПЛТВ', 9, 1]], { number: 'OC 90' }), offer('Омега', 'o3', 30000, [], { total_qty: 0 })])

  it('uses the offer already seen on an out-of-stock card before the second request, including an offline price copy', () => {
    const card = { ...row, product_id: 'p1', supplier_id: '', sell_price: '390.00', buy_price: '0' }
    const chosen = cardWithSource(card, [omega, { ...gpl, copy_at: '2026-12-04T10:05:00Z' }])
    expect(chosen).toMatchObject({ product_id: 'p1', supplier_id: 'sup-GPL', buy_price: '287.00', sell_price: '410.00' })
    expect(autoSourceOption(chosen, [options[1]], 'supplier')).toBeNull()
    expect(cardWithSource({ ...card, sell_manual: true }, [omega])).toMatchObject({ supplier_id: 'sup-Омега', buy_price: '315.00', sell_price: '390.00' })
    expect(cardWithSource({ ...card, source_type: 'warehouse' }, [omega])).toMatchObject({ supplier_id: '', source_type: 'warehouse' })
    expect(cardWithSource(card, [{ ...omega, number: 'OC 90' }])).toBe(card)
    expect(cardWithSource(card, [])).toBe(card)
  })
  it('keeps a manual purchase and a pending supplier link when later results arrive', () => {
    const card = { ...row, product_id: 'p1', supplier_id: '' }
    expect(autoSourceOption({ ...card, buy_manual: true }, options, 'supplier')).toBeNull()
    expect(autoSourceOption({ ...card, source_manual: true }, options, 'supplier')).toBeNull()
    expect(autoSourceOption({ ...card, supplier_hint: 'Омега' }, options, 'supplier')).toBeNull()
  })

  it('one point per supplier with the same number, the cheapest first; no city, no stock count, no delivery term', () => {
    // 05.12.2026 (пакет 169, власник: «Автотехнікс, Омега чи свій — це один пункт, Київ, Дніпро не треба»).
    // Склад постачальника програма вибирає сама: найдешевший, за рівної ціни — де товару більше.
    expect(options.map(option => option.supplier + ' ' + option.warehouse)).toEqual(['GPL ПЛТВ', 'Омега Київ 1'])
    expect(sourceLabel(options[0])).toBe('GPL · 410 грн')
    // Менеджер бачить і продаж, і закупку.
    expect(sourceLabel(options[0], true)).toBe('GPL · 410 грн · закупка 287 грн')
    for (const option of options) expect(sourceLabel(option, true, true)).not.toMatch(/Київ|ПЛТВ|шт|дн\./)
    for (const option of options) expect(sourceLabel(option, true, true)).not.toContain('дн.')
    expect(lineSourceOptions({ name: 'x', sku: 'W7' }, [omega])).toEqual([])
  })

  it('the same number of another maker is another product: with several makers only the one named in the line stays', () => {
    const other = offer('GPL', 'g9', 20000, [['ПЛТВ', 3, 1]], { brand: 'SASIC' })
    expect(lineSourceOptions(row, [omega, other]).map(option => option.supplier)).toEqual(['Омега'])
    // Виробника в назві немає — показуємо всіх, з маркою в підписі.
    const both = lineSourceOptions({ name: 'Фільтр s', sku: 'W712/75' }, [omega, other])
    expect(both.map(option => option.brand)).toEqual(['SASIC', 'MANN-FILTER'])
    expect(sourceLabel(both[0], false, true)).toBe('GPL SASIC · 200 грн')
  })

  it('never offers a selling price below the purchase price', () => {
    const [cheap] = lineSourceOptions(row, [offer('GPL', 'g1', 20000, [['ПЛТВ', 6, 5]], { purchase_price: 26000 })])
    expect(cheap.sell).toBe(26000)
  })

  // 05.12.2026 (пакет 167, власник: «підтягує все з Автотехнікса, Омегу не дає»).
  it('at the same price Omega goes first; every supplier is one point, whatever the number of its warehouses', () => {
    const autotech = offer('Автотехнікс', 'a1', 32000, [['КИЕВ1', 40, 2], ['ДНЕПР2', 12, 2], ['ЛЬВОВ', 9, 2], ['ОДЕССА', 7, 2], ['ХАРЬКОВ', 5, 2]])
    const omegaSame = offer('Омега', 'o1', 32000, [['Київ 3', 3, null], ['Київ 1', 2, 3]])
    const dear = offer('GPL', 'g1', 36000, [['ПЛТВ', 6, 5]])
    const list = lineSourceOptions(row, [autotech, dear, omegaSame])
    // Раніше перші п'ять пунктів займали склади Автотехнікса (у них стоїть строк), Омега ховалась під «показати ще».
    expect(list.map(option => option.supplier + ' ' + option.warehouse)).toEqual(['Омега Київ 3', 'Автотехнікс КИЕВ1', 'GPL ПЛТВ'])
    expect(shownSources(list, 'supplier', false)).toHaveLength(3)
  })

  it('choosing a supplier sets it, the date, the purchase and the selling price, and removes a legacy supplier note for a linked supplier', () => {
    // Дешевша пропозиція оновлює закупку, ціну продажу не знижує.
    expect(sourcePatch(row, options[0], options, now)).toEqual({
      source_type: 'supplier', supplier_id: 'sup-GPL', supplier_hint: '', expected_date: '2026-12-09', buy_price: '287.00',
      // Стара примітка «(Омега, Київ 1)» замінюється короткою — лише постачальник.
      name: 'Фільтр масляний s MANN-FILTER W 712/75',
    })
    // Підключення без картки постачальника в програмі: рядок несе назву — бланк сам знайде чи створить картку.
    expect(sourcePatch(row, { ...options[0], supplier_id: null }, options, now)).toMatchObject({ supplier_id: '', supplier_hint: 'GPL' })
    // Назву ввели вручну — не чіпаємо; закупку не показують — лишається як була.
    const hidden = { ...options[0], buy: null }
    const manual = sourcePatch({ ...row, name: 'Мій фільтр s', name_manual: true }, hidden, options, now)
    expect(manual).not.toHaveProperty('name')
    expect(manual).not.toHaveProperty('buy_price')
    expect(manual).not.toHaveProperty('sell_price')
    expect(sourcePatch({ ...row, sell_price: '0' }, options[0], options, now)).toMatchObject({ sell_price: '410.00', sell_auto: true })
  })

  it('a line of our card keeps the card price unless the grid price of the new purchase is higher', () => {
    const card = { ...row, product_id: 'p1', name: 'Картка s', sell_price: '500', buy_price: '200' }
    const kept = sourcePatch(card, options[0], options, now)
    expect(kept).not.toHaveProperty('sell_price')
    expect(kept).not.toHaveProperty('name')
    expect(kept.buy_price).toBe('287.00')
    expect(sourcePatch({ ...card, sell_price: '250' }, options[0], options, now).sell_price).toBe('410.00')
    // 05.12.2026: ціна картки вища за закупку, але нижча за сітку цього складу — піднімаємо до сітки (не знижуємо ніколи).
    const raised = sourcePatch({ ...card, sell_price: '300' }, options[0], options, now)
    expect(raised).toMatchObject({ sell_price: '410.00', sell_auto: false })
  })

  it('knows which point is chosen now and hints at a cheaper one, without delivery terms', () => {
    expect(currentSourceKey({ source_type: 'warehouse', supplier_id: '' }, options, now)).toBe('warehouse')
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: '' }, options, now)).toBe('supplier')
    const kyiv = currentSourceKey({ source_type: 'supplier', supplier_id: 'sup-Омега', expected_date: '2026-12-07' }, options, now)
    expect(kyiv).toBe('offer:Омега|o1|Київ 1')
    // Один пункт на постачальника: дата, поставлена вручну, вибір не скидає.
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: 'sup-Омега', expected_date: '2026-12-20' }, options, now)).toBe(kyiv)
    expect(sourceHint(kyiv, options)).toBe('Є дешевше на 40 грн: GPL')
    expect(sourceHint(options[0].key, options)).toBe('')
    expect(sourceHint(options[1].key, options)).toBe('Є дешевше на 40 грн: GPL')
    expect(sourceHint('supplier', options)).toBe('')
    expect(sourceHint(kyiv, options, 3)).toBe('Є на нашому складі: 3 шт')
    // 05.12.2026 (пакет 167): підключення не прив'язані до карток постачальників — вибраний склад упізнаємо за
    // приміткою в назві рядка, а без неї — за назвою постачальника («GPL» = «Гпл»). Раніше список одразу
    // повертався на «постачальника вкажу сам».
    const free = options.map(option => ({ ...option, supplier_id: null }))
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: '', name: 'Фільтр s (Омега)' }, free, now)).toBe('offer:Омега|o1|Київ 1')
    // Рядки, збережені до 05.12.2026, з містом у примітці.
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: '', name: 'Фільтр s (Омега, Харків)' }, free, now)).toBe('offer:Омега|o1|Київ 1')
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: 'card-7', name: 'Картка s', expected_date: '2026-12-09' }, free, now, 'Гпл')).toBe('offer:GPL|g1|ПЛТВ')
    expect(currentSourceKey({ source_type: 'supplier', supplier_id: '', name: 'Картка s' }, free, now)).toBe('supplier')
  })

  it('eight warehouses of one supplier are one point', () => {
    const many = lineSourceOptions(row, [offer('Омега', 'o1', 45000, Array.from({ length: 8 }, (_, at) => ['Склад s' + at, 8 - at, at] as [string, number, number]))])
    expect(many.map(option => option.warehouse)).toEqual(['Склад s0'])
    expect(shownSources(many, 'supplier', false)).toHaveLength(1)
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
    const merged = lineWithOurCard([row, { ...row, product_id: 'p1', qty: '1', source_type: 'warehouse' as const, supplier_id: '', sell_price: '310' }], 0, product('p1', 'W 712/75', 4))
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

describe('the cross clears the whole line; a name typed by hand keeps no warehouse note', () => {
  // 05.12.2026 (пакет 167): після хрестика номер, вписаний у рядок, шукається знову (раніше — ніколи).
  it('after the cross a typed number is looked up again, in the name and in the article field', () => {
    const cleared = { name: 'W712/75', sku: '', supplier_id: '', buy_price: '0', name_manual: true }
    expect(refillQuery(cleared, 'name', true)).toBe('W712/75')
    expect(refillQuery({ ...cleared, name: '', sku: 'W712/75' }, 'sku', true)).toBe('W712/75')
    // Назва словами після хрестика лишається назвою, введеною вручну.
    expect(refillQuery({ ...cleared, name: 'Мій фільтр масляний для Логана' }, 'name', true)).toBeNull()
  })
  it('wiring: the cross clears the line; the line has one source list; the form draws lines through OrderLines', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    const line = read('./OrderLineRow.tsx')
    expect(line).toContain("onPatch(clearedLinePatch()); nameInput.current?.focus()")
    expect(line).toContain('data-order-line-name-clear')
    expect(line).toContain('<OrderLineSourcePicker row={row} index={index} showPurchase={showPurchase}')
    expect(line).not.toContain('<option value="warehouse">')
    const picker = read('./OrderLineSourcePicker.tsx')
    expect(picker).toContain('aria-label={`Джерело позиції ${index + 1}`}')
    expect(picker).toContain('...sourcePatch({ ...row, name }, option, options), source_manual: true')
    expect(read('./OrderLines.tsx')).toContain('lineWithOurCard(rows, idx, product)')
    expect(read('./OrderSearchTable.tsx')).toContain('data-chip-price')
  })
})
