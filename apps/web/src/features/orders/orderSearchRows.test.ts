import { readFileSync } from 'node:fs'
import { resultSummary, partHeading } from './orderSearchSummary'
import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import type { SupplierOffer } from './SupplierOfferSuggestions'
import { buildOrderSearchRows, isInternalSku, lineSku, primaryPick, searchSupplierColumns } from './orderSearchRows'

const product = (id: string, sku: string, name: string, qty: number, extra: Partial<Product> = {}): Product => ({
  id, sku, name, barcode: null, brand_id: null, category_id: null, unit: 'шт', purchase_price: 10000, retail_price: 25000, qty_on_hand: qty,
  reorder_point: 0, notes: null, is_active: true, is_service: false, storage_bin: null, is_favorite: null, photo_url: null, specs: null,
  created_at: '', updated_at: '', ...extra,
})
const offer = (supplier: string, number: string, brand: string, qty: number, price = 37000, days: number | null = 2): SupplierOffer => ({
  supplier, supplier_id: null, external_id: supplier + number, number, brand, name: 'Фільтр масляний ' + brand + ' ' + number + ' s', image_url: null,
  retail_price: price, total_qty: qty, product_id: null, stock: qty ? [{ warehouse: 'Київ 1', city: 'Київ', qty, days_to_ship: days }] : [],
})
const cross = (code: string, brand: string, ours: Array<{ id: string; qty: number }>, supplier: SupplierOffer[]) => ({
  code, brand, replacement_type: null,
  ours: ours.map(item => ({ id: item.id, name: 'Наш аналог ' + code, sku: code, qty_on_hand: item.qty, retail_price: 33000 })),
  supplier: supplier.map(item => ({ ...item, stock: item.stock.map(rest => ({ warehouse: rest.warehouse, city: rest.city, qty: rest.qty, days_to_ship: rest.days_to_ship })) })),
})

// 30.11.2026 (план замовлень, пакет Б, п. 8): одна таблиця результатів замість списку й окремої «Де є».
describe('one search table in the order form', () => {
  it('a search by words gives only our cards, in the order of the till search, without supplier columns', () => {
    const rows = buildOrderSearchRows({ query: 'фільтр масляний', local: [product('a', '89834', 'Фільтр масляний MANN W712/95 s', 4), product('b', 'W940', 'Фільтр масляний MANN W940', 0)], direct: [offer('Омега', 'W940', 'MANN', 5)], crosses: null })
    expect(rows.map(row => [row.kind, row.name, row.oursQty])).toEqual([['ours', 'Фільтр масляний MANN W712/95 s', 4], ['ours', 'Фільтр масляний MANN W940', 0]])
    expect(searchSupplierColumns(rows)).toEqual([])
    expect(rows[0].mark).toBeNull()
  })

  it('our card is shown once: the supplier goods of the same number become columns of its row', () => {
    const rows = buildOrderSearchRows({ query: 'W712/95', local: [product('a', 'W712/95', 'Фільтр масляний MANN W712/95 s', 14, { brand: { id: 'm', name: 'MANN' } })],
      direct: [offer('Омега', 'W 712/95', 'MANN-FILTER', 80), offer('GPL', 'W712/95', 'MANN', 6, 36000)], crosses: null })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'ours', mark: 'exact', code: 'W712/95', brand: 'MANN', oursQty: 14, price: 25000 })
    expect(rows[0].offers.map(item => item.supplier)).toEqual(['Омега', 'GPL'])
    expect(searchSupplierColumns(rows)).toEqual(['GPL', 'Омега'].sort((a, b) => a.localeCompare(b, 'uk')))
  })

  // 05.12.2026 (пакет 167): W79 — у рядку нашої картки стояло 320 (найдешевший постачальник) при нашій ціні 365.
  it('the row of our card shows our price; the cheapest supplier is a separate note', () => {
    const [ours] = buildOrderSearchRows({ query: 'W79', local: [product('a', 'W79', 'Фільтр масляний MANN W79 s', 0, { retail_price: 36500, brand: { id: 'm', name: 'MANN' } })],
      direct: [offer('Омега', 'W79', 'MANN', 5, 32000), offer('GPL', 'W79', 'MANN', 0, 30000)], crosses: null })
    // Картка без залишку — усе одно наша ціна; постачальник без товару в «від» не рахується.
    expect(ours).toMatchObject({ kind: 'ours', price: 36500, supplierFrom: 32000, inStock: true })
    const [supplierOnly] = buildOrderSearchRows({ query: 'ZZ-901', local: [], direct: [offer('Омега', 'ZZ-901', 'TEST', 5, 32000)], crosses: null })
    expect(supplierOnly.price).toBe(32000)
    expect(supplierOnly.supplierFrom).toBeUndefined()
    expect(resultSummary(ours, 'W79', false)).toMatchObject({ sale: 36500, store: 'Омега' })
    const stocked = { ...ours, oursQty: 2 }
    expect(resultSummary(stocked, 'W79', false)).toMatchObject({ sale: 36500, other: { supplier: 'Омега', retail_price: 32000 } })
    expect(partHeading('Фільтр масляний MANN W79', 'W79', 'MANN')).toEqual({ head: 'MANN W79', detail: 'Фільтр масляний' })
    expect(partHeading('MANN W79/2', 'W79', 'MANN').detail).toContain('W79/2')
  })

  it('order: our cards, then the supplier goods of the number, then analogs; an analog we already show is not repeated', () => {
    const rows = buildOrderSearchRows({ query: 'W712/95',
      local: [product('a', 'W712/95', 'Фільтр MANN W712/95 s', 0), product('wix', 'WL7168', 'Фільтр WIX WL7168', 2, { matched_cross_number: 'W712/95' })],
      direct: [offer('Омега', 'W712/95', 'MANN', 0), offer('Омега', 'W712/95', 'CHAMPION', 9)],
      crosses: { query: 'W71295', pending: false, crosses: [
        cross('WL7168', 'WIX', [{ id: 'wix', qty: 2 }], [offer('GPL', 'WL7168', 'WIX', 3)]),
        cross('OC 90', 'KNECHT', [], [offer('Омега', 'OC 90', 'KNECHT', 40, 28500)]),
        cross('H 14 W', 'HENGST', [], []),
      ] } })
    expect(rows.map(row => row.kind + ':' + (row.brand ? row.brand + ' ' : '') + (row.code || row.name))).toEqual(
      ['ours:W712/95', 'ours:WL7168', 'supplier:CHAMPION W712/95', 'analog:KNECHT OC 90', 'analog:HENGST H 14 W'])
    // Наш аналог WL7168 не дублюється окремим рядком; його склади в постачальника додались у його рядок.
    // Каса знайшла його за крос-номером із запиту — так і підписано (точніше, ніж просто «аналог»).
    expect(rows[1]).toMatchObject({ mark: 'cross', oursQty: 2 })
    expect(rows[1].offers.map(item => item.supplier)).toEqual(['GPL'])
    // Той самий номер у того самого виробника (MANN є в назві картки) — у рядку нашої картки; CHAMPION — окремим рядком.
    expect(rows[0].offers.map(item => item.brand)).toEqual(['MANN'])
    expect(rows[2]).toMatchObject({ mark: 'exact', oursQty: 0, inStock: true })
  })

  it('a card found by a cross number says so; an internal code is not shown as the manufacturer number', () => {
    const rows = buildOrderSearchRows({ query: '0986452041', local: [product('m', 'AUTO-CF61F4D20A8142A3', 'Mobis 26300-2Y500 фільтр масляний s', 3, { matched_cross_number: '0 986 452 041' }), product('n', '89834', 'Фільтр Bosch 0986452041', 1, { storage_bin: 'А-3', barcode: '4047024' })], direct: [], crosses: null })
    expect(rows[0]).toMatchObject({ mark: 'cross', code: '', detail: '' })
    // У назві є сам номер — це не «за крос-номером».
    expect(rows[1]).toMatchObject({ mark: null, code: '', detail: 'код 89834 · полиця А-3' })
    expect(isInternalSku('89834')).toBe(true)
    expect(isInternalSku('AUTO-1')).toBe(true)
    expect(isInternalSku('W712/95')).toBe(false)
    expect(isInternalSku('123456')).toBe(false)
    expect(lineSku('AUTO-CF61F4D2')).toBe('')
    expect(lineSku(' 89834 ')).toBe('89834')
    expect(lineSku('W712/95')).toBe('W712/95')
    expect(lineSku(null)).toBe('')
  })

  it('the main action of a row: our card first (even without stock), otherwise the cheapest supplier (the faster one at the same price)', () => {
    const [ours, empty] = buildOrderSearchRows({ query: 'фільтр s', local: [product('a', 'A1', 'Фільтр s', 2), product('b', 'B1', 'Фільтр s нуль', 0)], direct: [], crosses: null })
    expect(primaryPick(ours)).toMatchObject({ kind: 'ours', ours: { id: 'a' } })
    expect(primaryPick(empty)).toMatchObject({ kind: 'ours', ours: { id: 'b' } })
    const slow = offer('Омега', 'ZZ-900', 'TEST', 7, 45000, 5), fast = { ...offer('GPL', 'ZZ-900', 'TEST', 3, 47000, 1), external_id: 'g' }
    const [supplierRow] = buildOrderSearchRows({ query: 'ZZ-900', local: [], direct: [slow, fast], crosses: null })
    expect(supplierRow.kind).toBe('supplier')
    // 04.12.2026 (власник: «ціна в пріоритеті менша»): дешевша Омега, хоч GPL і швидший.
    expect(primaryPick(supplierRow)).toMatchObject({ kind: 'offer', pick: { offer: { supplier: 'Омега' }, warehouse: { days_to_ship: 5 } } })
    const samePrice = { ...fast, retail_price: 45000 }
    const [tie] = buildOrderSearchRows({ query: 'ZZ-900', local: [], direct: [slow, samePrice], crosses: null })
    // 05.12.2026 (пакет 167): за рівної ціни — Омега, а не той, у кого швидше (строк стоїть не на всіх складах).
    expect(primaryPick(tie)).toMatchObject({ kind: 'offer', pick: { offer: { supplier: 'Омега' }, warehouse: { days_to_ship: 5 } } })
    // Заміна товару в рядку: лише наші картки.
    expect(primaryPick(supplierRow, true)).toBeNull()
    expect(primaryPick({ ...supplierRow, offers: [] })).toBeNull()
  })

  it('wiring: the form shows one table, Enter picks the main action of the selected row, old blocks are gone', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    const form = read('./OrderFormPage.tsx')
    expect(form).toContain('<OrderSearchTable query={search} rows={searchRows} columns={searchColumns} activeIndex={keyboardPick.active}')
    expect(form).toContain('items: searchRows,')
    expect(form).toContain('pickSearchRow(row, replaceIndex !== null,')
    // 05.12.2026: службовий код у рядок не кладе вже cardLineSku (orderLineArticle.ts) — вона ж ставить шуканий номер.
    expect(form).toContain('sku: cardLineSku(p, search),')
    expect(form).not.toContain('OrderProductResults')
    expect(form).not.toContain('<OrderAvailability')
    const table = read('./OrderSearchTable.tsx')
    // «Аналоги (0)» більше немає: посилання лише коли аналоги є.
    expect(table).toContain('analogs && analogs.length > 0 &&')
    expect(table).toContain('за крос-номером {needle}')
    expect(table).toContain('const SHOWN_ROWS = 10')
  })
})
