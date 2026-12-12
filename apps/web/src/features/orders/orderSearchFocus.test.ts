import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { codeKey as codeKeyOf } from './orderAvailabilityModel'
import { exactSearchRows, focusPlaces, focusSearchRows } from './orderSearchFocus'
import { buildOrderSearchRows } from './orderSearchRows'

const product = (id: string, sku: string, name: string, qty: number, extra: Partial<Product> = {}): Product => ({
  id, sku, name, barcode: null, brand_id: null, category_id: null, unit: 'шт', purchase_price: 10000, retail_price: 25000, qty_on_hand: qty,
  reorder_point: 0, notes: null, is_active: true, is_service: false, storage_bin: null, is_favorite: null, photo_url: null, specs: null,
  created_at: '', updated_at: '', ...extra,
})
const offer = (supplier: string, number: string, brand: string, qty: number, price = 37000): SupplierOffer => ({
  supplier, supplier_id: null, external_id: supplier + number + brand, number, brand, name: 'Фільтр масляний s ' + brand + ' ' + number, image_url: null,
  retail_price: price, total_qty: qty, product_id: null, stock: qty ? [{ warehouse: 'Київ 1', city: 'Київ', qty, days_to_ship: 2 }] : [],
})
const cross = (code: string, brand: string, supplier: SupplierOffer[]) => ({
  code, brand, replacement_type: null, ours: [],
  supplier: supplier.map(item => ({ ...item, stock: item.stock.map(rest => ({ warehouse: rest.warehouse, city: rest.city, qty: rest.qty, days_to_ship: rest.days_to_ship })) })),
})

// 05.12.2026, власник: «підтягується за фільтром навіть ліхтарик… вбив каталожний номер — саме він і підтягується».
describe('a search by number shows the item itself, not everything alike', () => {
  // Те, що було на знімку власника: шукали «w67», а в таблиці — W67/1, W67/2, велосипедний ліхтарик W676 і аналоги.
  const local = [
    product('a', '77282', 'Фільтр масляний s MANN W67/1', 3),
    product('b', '77283', 'Фільтр масляний s MANN W67/2', 0),
    product('c', '80112', 'Ліхтарик велосипедний s W676', 5),
    product('d', '77290', 'Фільтр масляний s MANN W67', 2),
  ]
  const direct = [offer('Омега', 'W 67', 'MANN-FILTER', 12), offer('GPL', 'W67', 'MANN', 4, 36000)]
  const crosses = { query: 'w67', pending: false, crosses: [cross('WL7074', 'WIX', [offer('Омега', 'WL7074', 'WIX', 6)]), cross('OC90', 'KNECHT', [offer('Омега', 'OC90', 'KNECHT', 0)])] }

  it('only the card that carries the number is shown; the torch and the look-alikes go behind the button', () => {
    const rows = buildOrderSearchRows({ query: 'w67', local, direct, crosses })
    const focus = focusSearchRows({ query: 'w67', rows, expanded: false, waiting: false })
    expect(focus.focused).toBe(true)
    expect(focus.rows.map(row => row.name)).toEqual(['Фільтр масляний s MANN W67'])
    expect(focus.hidden).toBe(rows.length - 1)
    expect(focus.rows.some(row => row.name.includes('Ліхтарик'))).toBe(false)
    // Склади постачальників того самого номера нікуди не зникли — вони в рядку нашої картки не потрібні для показу,
    // а вибираються вже в рядку замовлення («Де взяти»).
    expect(focusPlaces(focus.rows[0])).toEqual({ ours: 'у нас 2 шт', oursHas: true, suppliers: 'Омега, GPL' })
  })

  it('«Показати схожі й аналоги» returns the whole list', () => {
    const rows = buildOrderSearchRows({ query: 'w67', local, direct, crosses })
    const all = focusSearchRows({ query: 'w67', rows, expanded: true, waiting: false })
    expect(all).toMatchObject({ focused: false, hidden: 0 })
    expect(all.rows).toHaveLength(rows.length)
  })

  it('no card of ours: the supplier item with this very number, not the analogs', () => {
    const rows = buildOrderSearchRows({ query: 'w67', local: local.slice(0, 3), direct, crosses })
    const focus = focusSearchRows({ query: 'w67', rows, expanded: false, waiting: false })
    // «MANN-FILTER» в Омеги й «MANN» у GPL — один виробник: один рядок, а не два.
    expect(focus.rows.map(row => [row.kind, codeKeyOf(row.code)])).toEqual([['supplier', 'W67']])
    expect(focusPlaces(focus.rows[0])).toEqual({ ours: '', oursHas: false, suppliers: 'Омега, GPL' })
    expect(focus.rows.some(row => row.code === 'WL7074')).toBe(false)
  })

  it('suppliers have not answered yet and we have no such number: wait instead of offering a look-alike', () => {
    const rows = buildOrderSearchRows({ query: 'w67', local: local.slice(0, 3), direct: [], crosses: null })
    expect(focusSearchRows({ query: 'w67', rows, expanded: false, waiting: true })).toEqual({ rows: [], hidden: 3, focused: true, waiting: true })
    // Постачальники відповіли, і номера немає ніде — повний перелік, як раніше.
    const fallback = focusSearchRows({ query: 'w67', rows, expanded: false, waiting: false })
    expect(fallback).toMatchObject({ focused: false, hidden: 0, waiting: false })
    expect(fallback.rows).toHaveLength(3)
  })

  it('a search by words is not narrowed', () => {
    const rows = buildOrderSearchRows({ query: 'фільтр масляний s', local, direct: [], crosses: null })
    expect(focusSearchRows({ query: 'фільтр масляний s', rows, expanded: false, waiting: true })).toMatchObject({ focused: false, hidden: 0, waiting: false })
  })

  it('the number may sit in the article, in the barcode or glued to the maker in the name', () => {
    const cards = [
      product('s', 'W67', 'Фільтр s без номера в назві', 1),
      product('g', '87823', 'Сальник s Corteco12011455', 0),
      product('k', '55555', 'Щітка s K503', 4, { barcode: '5906534021649' }),
    ]
    const find = (query: string) => exactSearchRows(query, buildOrderSearchRows({ query, local: cards, direct: [], crosses: null })).map(row => row.ours?.id)
    expect(find('w-67')).toEqual(['s'])
    expect(find('12011455')).toEqual(['g'])
    expect(find('5906534021649')).toEqual(['k'])
    expect(find('87823')).toEqual(['g'])
    // «W6» — не «W67»: частина номера товаром не вважається.
    expect(find('W6712')).toEqual([])
  })

  it('a named maker keeps its own item when the same number belongs to several makers', () => {
    const rows = buildOrderSearchRows({ query: 'ман W79', local: [], direct: [offer('Омега', 'W79', 'MANN-FILTER', 3), offer('Омега', 'W79', 'ASAM', 9)], crosses: null })
    expect(exactSearchRows('ман W79', rows).map(row => row.brand)).toEqual(['MANN-FILTER'])
    expect(exactSearchRows('W79', rows).map(row => row.brand).sort()).toEqual(['ASAM', 'MANN-FILTER'])
    // Назвали виробника, якого серед знайдених немає, — показуємо, що є.
    expect(exactSearchRows('бош W79', rows)).toHaveLength(2)
  })
})

// 10.12.2026, власник: «ASH 44-13020 этот номер из-за ash с Техникса не подтянуло» (вписували в пошук угорі бланка).
describe('the Autotechnics code with a maker word in front (ASH 44-13020)', () => {
  const hub = { ...offer('Автотехнікс', '44-13020', 'ASHIKA', 20), external_id: 'ASH 44-13020', name: 'Маточина колеса в зборі' }

  it('the item itself is what was searched, not an analog; our card with that number is marked too', () => {
    for (const query of ['ASH 44-13020', 'ash 44-13020', '44-13020']) {
      const rows = buildOrderSearchRows({ query, local: [], direct: [hub], crosses: null })
      expect(rows.map(row => [row.kind, row.mark])).toEqual([['supplier', 'exact']])
      const focus = focusSearchRows({ query, rows, expanded: false, waiting: false })
      expect(focus.rows.map(row => row.code)).toEqual(['44-13020'])
    }
    const card = product('c1', '44-13020', 'Маточина ASHIKA', 1)
    const named = product('c2', '77120', 'Маточина колеса ASHIKA 44-13020', 2)
    const rows = buildOrderSearchRows({ query: 'ASH 44-13020', local: [card, named], direct: [], crosses: null })
    expect(rows.map(row => row.mark)).toEqual(['exact', null])
    // Склади постачальника йдуть у рядок нашої картки, номер якої стоїть словом у назві.
    const joined = buildOrderSearchRows({ query: 'ASH 44-13020', local: [named], direct: [hub], crosses: null })
    expect(joined.map(row => [row.kind, row.offers.length])).toEqual([['ours', 1]])
  })
})

// 12.12.2026, власник: «FG 713 6103 00 — це номери підшипників, а підтягує прокладки». Той самий номер 71-36103-00 має
// прокладка VICTOR REINZ (дешевша), а «FG» — код FAG в Автотехніксі.
describe('the maker code FG for FAG (FG 713 6103 00)', () => {
  const bearing = { ...offer('Омега', '713 6103 00', 'FAG', 1, 133218), name: 'Підшипник маточини VW T4 s FAG' }
  const bearingAd = { ...offer('Автотехнікс', '713 6103 00', 'FAG', 11, 130261), name: 'Підшипник кульковий d>30' }
  const gasket = { ...offer('Автотехнікс', '71-36103-00', 'VICT_REINZ', 5, 15427), name: 'Прокладка колектора s металева' }

  it('shows the FAG bearings, the gasket only behind «analogs»', () => {
    const query = 'FG 713 6103 00'
    const rows = buildOrderSearchRows({ query, local: [], direct: [gasket, bearing, bearingAd], crosses: null })
    expect(exactSearchRows(query, rows).map(row => row.brand)).toEqual(['FAG'])
    expect(exactSearchRows(query, rows)[0].offers.length).toBe(2)
    const focus = focusSearchRows({ query, rows, expanded: false, waiting: false })
    expect(focus.rows.every(row => row.brand === 'FAG')).toBe(true)
    expect(focus.rows.length).toBeGreaterThan(0)
  })

  it('without a maker word both makers with this number stay', () => {
    const rows = buildOrderSearchRows({ query: '713 6103 00', local: [], direct: [gasket, bearing], crosses: null })
    expect(exactSearchRows('713 6103 00', rows).map(row => row.brand).sort()).toEqual(['FAG', 'VICT_REINZ'])
  })
})
