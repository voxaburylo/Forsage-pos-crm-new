import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import {
  analogCardPatch, analogOfferPatch, analogPick, analogPlaces, analogPlainPatch, buildLineAnalogs, carriesNumber, clearLineAnalogCache, emptyCode,
  linesWithAnalogCard, loadLineAnalogs,
} from './orderLineAnalogs'

// 05.12.2026, власник: «якщо хочу змінити — натискаю стрілочку зліва на початку вводу номенклатури і вибираю аналог,
// наприклад по Віксу, — тоді й артикул міняється на віксовський».
it('loads saved cross numbers by card id, removes aliases and retries an empty provider answer immediately', async () => {
  clearLineAnalogCache()
  const cardNumbers = vi.fn(async () => [
    { number: 'W 79' }, { number: '77801', source: 'Старий артикул програми' },
    { number: 'OC 195', brand: 'MAHLE' }, { number: 'OC-195', brand: 'Mahle' },
  ])
  const deps = { cardNumbers, cardAnalogs: async () => [], searchOurs: async () => [],
    crosses: vi.fn(async () => ({ query: 'W79', pending: false, crosses: [] })) }
  const row = { sku: 'W79', product_id: 'part' }
  const first = await loadLineAnalogs(row, deps)
  expect(cardNumbers).toHaveBeenCalledWith('part')
  expect(first.analogs.map(a => [a.code, a.inStock])).toEqual([['OC 195', false]])
  await loadLineAnalogs(row, deps)
  expect(deps.crosses).toHaveBeenCalledTimes(2)
  const offline = await loadLineAnalogs(row, { ...deps, crosses: async () => { throw new Error('offline') } })
  expect(offline.analogs).toEqual(first.analogs)
  expect(offline.offline).toBe(true)
  const byId = await loadLineAnalogs({ sku: '77801', product_id: 'part' }, deps)
  expect(byId.analogs.map(a => a.code)).toContain('OC 195')
  expect(deps.crosses).toHaveBeenCalledTimes(2)
})

const product = (id: string, sku: string, name: string, qty: number, extra: Partial<Product> = {}): Product => ({
  id, sku, name, barcode: null, brand_id: null, category_id: null, unit: 'шт', purchase_price: 20000, retail_price: 31000, qty_on_hand: qty,
  reorder_point: 0, notes: null, is_active: true, is_service: false, storage_bin: null, is_favorite: null, photo_url: null, specs: null, created_at: '', updated_at: '', ...extra,
})
const supplier = (name: string, number: string, brand: string, qty: number, price: number, extra: Partial<SupplierOffer> = {}): SupplierOffer => ({
  supplier: name, supplier_id: 'sup-' + name, external_id: name + number, number, brand, name: 'Фільтр масляний s ' + brand + ' ' + number, image_url: null,
  retail_price: price, purchase_price: Math.round(price * 0.7), total_qty: qty, product_id: null,
  stock: qty ? [{ warehouse: 'Далекий s', city: null, qty: 1, days_to_ship: 5 }, { warehouse: 'Київ 1', city: 'Київ', qty, days_to_ship: 1 }] : [], ...extra,
})
const cross = (code: string, brand: string, ours: Array<{ id: string; name: string; sku: string; qty: number; price?: number }>, offers: SupplierOffer[]) => ({
  code, brand, replacement_type: null,
  ours: ours.map(item => ({ id: item.id, name: item.name, sku: item.sku, qty_on_hand: item.qty, retail_price: item.price ?? 33000 })),
  supplier: offers,
})
const answer = (crosses: SupplierCrossAnswer['crosses'], pending = false): SupplierCrossAnswer => ({ query: 'W67', crosses, pending })

describe('analogs of an order line', () => {
  const wixCard = product('wix', '77301', 'Фільтр масляний s WIX WL7074', 2, { retail_price: 29000 })
  const crosses = answer([
    cross('WL7074', 'WIX', [{ id: 'wix', name: 'стара назва з хмари', sku: '77301', qty: 9 }], [supplier('Омега', 'WL7074', 'WIX', 6, 30000)]),
    cross('OC 90', 'KNECHT', [], [supplier('Омега', 'OC 90', 'KNECHT', 4, 45000), supplier('GPL', 'OC90', 'KNECHT', 3, 41000)]),
    cross('0', 'CHAMPION', [], [supplier('Автотехнікс', '0', 'CHAMPION', 5, 20000)]),
    cross('OP540', 'FILTRON', [], [supplier('Омега', 'OP540', 'FILTRON', 0, 25000)]),
    cross('W67', 'MANN', [{ id: 'own', name: 'Фільтр масляний s MANN W67', sku: '77290', qty: 1 }], []),
  ])

  it('lists what we have first, then what suppliers have, then numbers without stock; a «0» number is not an analog', () => {
    const list = buildLineAnalogs({ sku: 'W67', productId: 'own', crosses, local: [wixCard] })
    expect(list.map(analog => [analog.brand, analog.code])).toEqual([['WIX', 'WL7074'], ['KNECHT', 'OC 90'], ['FILTRON', 'OP540'], ['MANN', 'W67']])
    expect(list.some(analog => analog.brand === 'CHAMPION')).toBe(false)
    // Наш залишок — з каси (2), а не з хмарної копії (9); назва теж з каси.
    expect(list[0]).toMatchObject({ oursId: 'wix', oursQty: 2, name: 'Фільтр масляний s WIX WL7074', price: 29000, inStock: true })
    expect(analogPlaces(list[0])).toEqual({ ours: 'у нас 2 шт', suppliers: 'Омега' })
    expect(analogPlaces(list[1])).toEqual({ ours: '', suppliers: 'Омега, GPL' })
    expect(list[1].price).toBe(41000)
    expect(list[2]).toMatchObject({ inStock: false, offers: [], price: null })
    // Картка самого рядка аналогом собі не стає: лишається лише номер іншого виробника без нашої картки.
    expect(list[3]).toMatchObject({ oursId: null, name: '' })
    expect(emptyCode('000')).toBe(true)
    expect(emptyCode('s0')).toBe(false)
  })

  it('without the server the analogs from our own base are still offered', () => {
    const list = buildLineAnalogs({ sku: '', productId: 'own', crosses: null, local: [wixCard, product('own', '77290', 'сам товар s', 1), product('srv', 'S1', 'Послуга s', 0, { is_service: true })] })
    expect(list.map(analog => analog.oursId)).toEqual(['wix'])
    expect(list[0]).toMatchObject({ code: '', brand: '', oursQty: 2 })
    expect(carriesNumber({ sku: '77290', name: 'Фільтр s MANN W67' }, 'w-67')).toBe(true)
    expect(carriesNumber({ sku: '77301', name: 'Фільтр s WIX WL7074' }, 'W67')).toBe(false)
  })

  it('picking our card makes the line that card with the maker number as its article; quantity stays', () => {
    const list = buildLineAnalogs({ sku: 'W67', productId: 'own', crosses, local: [wixCard] })
    expect(analogPick(list[0])).toEqual({ kind: 'card', id: 'wix', product: wixCard })
    const patch = analogCardPatch(wixCard, 'WL7074', '2')
    expect(patch).toMatchObject({ product_id: 'wix', name: 'Фільтр масляний s WIX WL7074', sku: 'WL7074', stock: 2, source_type: 'warehouse', sell_price: '290.00', buy_price: '200.00', name_manual: false, sell_auto: false })
    // Потрібно більше, ніж є, — рядок «під замовлення» (постачальника виберуть у «Де взяти»).
    expect(analogCardPatch(wixCard, 'WL7074', '5').source_type).toBe('supplier')
    // У картці справжній артикул виробника — лишаємо його.
    expect(analogCardPatch(product('k', 'OC90', 'Фільтр s', 1), 'OC 90', '1').sku).toBe('OC90')

    const rows = [{ name: 'Фільтр масляний s MANN W67', sku: 'W67', qty: '3', product_id: 'own' }, { name: 'інше s', sku: 'X1', qty: '1', product_id: null }]
    const next = linesWithAnalogCard(rows, 0, wixCard, 'WL7074')
    const agreed = linesWithAnalogCard([{ ...rows[0], sell_manual: true, sell_price: '365.50', buy_manual: true }], 0, wixCard, 'WL7074')
    expect(agreed[0]).toMatchObject({ sell_price: '365.50', sell_manual: true, buy_manual: false, product_id: 'wix' })
    expect(next[0]).toMatchObject({ product_id: 'wix', sku: 'WL7074', qty: '3', source_type: 'supplier' })
    expect(next[1]).toBe(rows[1])
    // Ця картка вже є в іншому рядку — кількість додається туди, рядок прибирається.
    const merged = linesWithAnalogCard([rows[0], { name: 'WIX s', sku: 'WL7074', qty: '2', product_id: 'wix' }], 0, wixCard, 'WL7074')
    expect(merged).toEqual([{ name: 'WIX s', sku: 'WL7074', qty: '5', product_id: 'wix' }])
  })

  it('no card of ours: the cheapest supplier with its nearest warehouse, never below the purchase price', () => {
    const list = buildLineAnalogs({ sku: 'W67', productId: 'own', crosses, local: [] })
    const knecht = list.find(analog => analog.brand === 'KNECHT')!
    const pick = analogPick(knecht)
    expect(pick).toMatchObject({ kind: 'offer', pick: { offer: { supplier: 'GPL', number: 'OC90' }, warehouse: { warehouse: 'Київ 1' } } })
    if (pick.kind !== 'offer') throw new Error('offer expected')
    const patch = analogOfferPatch(pick.pick, new Date(2026, 11, 5))
    expect(patch).toMatchObject({ sku: 'OC90', source_type: 'supplier', supplier_id: 'sup-GPL', sell_price: '410.00', buy_price: '287.00', product_id: null, name_manual: false })
    expect(patch.name).toContain('KNECHT OC90')
    expect(patch.stock).toBeUndefined()
    const cheap = analogOfferPatch({ offer: supplier('Омега', 'A1s', 'X', 2, 10000, { purchase_price: 15000 }), warehouse: null })
    expect(cheap.sell_price).toBe('150.00')

    const none = list.find(analog => analog.brand === 'FILTRON')!
    expect(analogPick(none)).toEqual({ kind: 'plain' })
    // Назва — з прайсу постачальника (товар там є, але без залишку); без назви лишились би виробник і номер.
    expect(analogPlainPatch(none)).toMatchObject({ name: 'Фільтр масляний s FILTRON OP540', sku: 'OP540', source_type: 'supplier', supplier_id: '', sell_price: '0', product_id: null })
    expect(analogPlainPatch({ name: '', brand: 'MANN', code: 'W67', price: 31000 })).toMatchObject({ name: 'MANN W67', sku: 'W67', sell_price: '310.00' })
  })

  it('asks once per number, keeps the answer, and does not keep a failed or unfinished one', async () => {
    clearLineAnalogCache()
    const deps = { crosses: vi.fn(async () => crosses), cardAnalogs: vi.fn(async () => [wixCard]), searchOurs: vi.fn(async () => [wixCard, product('own', '77290', 'Фільтр s MANN W67', 1)]), now: () => 1000 }
    const first = await loadLineAnalogs({ sku: 'W67', product_id: 'own' }, deps)
    await loadLineAnalogs({ sku: ' w-67 ', product_id: 'own' }, deps)
    expect(deps.crosses).toHaveBeenCalledTimes(1)
    expect(deps.cardAnalogs).toHaveBeenCalledWith('own')
    expect(first).toMatchObject({ offline: false, pending: false })
    expect(first.analogs[0].oursId).toBe('wix')

    // Рядок без картки: наші аналоги — картки, знайдені за цим номером як кросом (сам товар з таким номером — не аналог).
    const manual = await loadLineAnalogs({ sku: 'W67', product_id: null }, deps)
    expect(deps.searchOurs).toHaveBeenCalledWith('W67')
    expect(manual.analogs.filter(analog => analog.key.startsWith('p:')).map(analog => analog.oursId)).toEqual([])
    expect(manual.analogs[0].oursId).toBe('wix')

    clearLineAnalogCache()
    const down = { ...deps, crosses: vi.fn(async () => { throw new Error('offline') }) }
    const offline = await loadLineAnalogs({ sku: 'W67', product_id: 'own' }, down)
    expect(offline).toMatchObject({ offline: true })
    expect(offline.analogs.map(analog => analog.oursId)).toEqual(['wix'])
    await loadLineAnalogs({ sku: 'W67', product_id: 'own' }, down)
    expect(down.crosses).toHaveBeenCalledTimes(2)
    // Ні номера, ні картки — питати нема про що.
    expect(await loadLineAnalogs({ sku: 'W6', product_id: null }, down)).toEqual({ analogs: [], offline: false, pending: false })
  })

  it('wiring: the arrow stands to the left of the name, is hidden for services and locked lines, and asks only after a click', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    const line = read('./OrderLineRow.tsx')
    expect(line.indexOf('<OrderLineAnalogPicker')).toBeGreaterThan(0)
    expect(line.indexOf('<OrderLineAnalogPicker')).toBeLessThan(line.indexOf('data-order-line-name '))
    expect(line).toContain('{!locked && !service && <OrderLineAnalogPicker')
    expect(read('./OrderLines.tsx')).toContain('linesWithAnalogCard(rows, idx, product, code)')
    const picker = read('./OrderLineAnalogPicker.tsx')
    expect(picker).toContain('if (!open) return')
    expect(picker).toContain('data-order-line-analog-list')
  })
})
