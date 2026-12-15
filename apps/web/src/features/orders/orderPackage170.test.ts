import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { formOrderViberText, nameForClient, orderViberText, viberMoney, viberText } from './orderViberText'
import { readOrderFormDraftSavedAt, writeOrderFormDraft } from './orderFormDraft'
import { restoredNoticeText } from './RestoredOrderFormNotice'
import { autoSourceOption, type LineSourceOption } from './orderLineSources'
import { missingPurchaseError } from './orderPriceView'
import { splitByClientOrders, type SupplierBucket } from './supplierOrdersModel'
import { canOpenStep } from './OrderStepChips'
import type { CustomerOrder } from './orderApi'

// 05.12.2026, пакет 170 (слово власника: «так, мені все подобається, роби» + Вайбер і «бланк уже заповнений»).
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('text for Viber: VIN, car, parts with prices, sum — without articles', () => {
  it('drops the article (also written with spaces) and the supplier tail from the name', () => {
    expect(nameForClient('Фільтр масляний MANN W79 (Омега)', 'W79')).toBe('Фільтр масляний MANN')
    expect(nameForClient('Фільтр масляний Knecht OC 90', 'OC90')).toBe('Фільтр масляний Knecht')
    expect(nameForClient('Колодки гальмівні TRW арт. GDB1330', 'GDB1330')).toBe('Колодки гальмівні TRW')
    expect(nameForClient('Свічка NGK BKR6E (Омега, Київ 1)', 'BKR6E')).toBe('Свічка NGK')
    // Хвіст у дужках, що не є постачальником, лишається; назва лише з артикула — лишаємо як була.
    expect(nameForClient('Щітка склоочисника (600 мм) s', null)).toBe('Щітка склоочисника (600 мм) s')
    expect(nameForClient('W79', 'W79')).toBe('W79')
  })

  it('writes the owner layout with a sum; canceled lines are not sent', () => {
    expect(viberText({
      vin: 'wvwzzz1kzaw000001', car: 'Volkswagen Golf 2010',
      lines: [
        { name: 'Фільтр масляний MANN W79 (Омега)', sku: 'W79', qty: 1, unitHrn: 365 },
        { name: 'Колодки гальмівні TRW GDB1330', sku: 'GDB1330', qty: 2, unitHrn: 900 },
        { name: 'Свічка NGK BKR6E', sku: 'BKR6E', qty: 4, unitHrn: 150, status: 'canceled' },
      ],
    })).toBe(['VIN: WVWZZZ1KZAW000001', 'Volkswagen Golf 2010', 'Фільтр масляний MANN — 365 грн', 'Колодки гальмівні TRW — 2 шт × 900 грн = 1 800 грн', 'Сума: 2 165 грн'].join('\n'))
    expect(viberMoney(1234.5)).toBe('1 234,50 грн')
  })

  it('a saved order and the unsaved form give the same kind of text', () => {
    const order = {
      vehicle_info: { make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1ABC' }, total_amount: 36500, total_paid: 0, prepayment: 0,
      items: [{ name: 'Фільтр масляний MANN W79', sku: 'W79', qty: 1, sell_price: 36500, item_status: 'pending' }],
    } as unknown as CustomerOrder
    expect(orderViberText(order)).toBe('VIN: VF1ABC\nRenault Megane 2012\nФільтр масляний MANN — 365 грн\nСума: 365 грн')
    expect(formOrderViberText({ items: [{ name: 'Фільтр s W79 (Автотехнікс)', sku: 'W79', qty: '1', sell_price: '365,50' }], selectedVehicle: null, loadedVehicleInfo: null }))
      .toBe('Фільтр s — 365,50 грн\nСума: 365,50 грн')
  })

  it('wiring: the button is in the order card and on the form bar; the old hidden copy is gone', () => {
    const details = read('./OrderDetailPage.tsx')
    expect(details).toContain('<OrderCustomerMessages key={order.id} order={order} />')
    expect(details).toContain('copy(orderViberText(order))')
    expect(details).toContain('copy(notice.message)')
    expect(details).toContain('href={links.sms}')
    expect(details).toContain('href={links.viber}')
    expect(details).not.toContain('<ViberCopyButton compact text={() => orderViberText(order)} />')
    expect(read('./OrderDetailPage.tsx')).not.toContain('💬 Копіювати для месенджера')
    expect(read('./OrderFormActions.tsx')).toContain('<ViberCopyButton size="sm" disabled={!hasValidItems} text={viberText} />')
    expect(read('./orderDocuments.ts')).not.toContain('ИТОГ')
  })
})

describe('a new form opened from an unsaved copy says so', () => {
  it('the copy remembers when it was written', () => {
    const store = new Map<string, string>()
    const storage = { setItem: (key: string, value: string) => { store.set(key, value) }, getItem: (key: string) => store.get(key) ?? null }
    expect(writeOrderFormDraft('k', { items: [] }, storage)).toBe(true)
    expect(readOrderFormDraftSavedAt('k', storage)).toBeGreaterThan(0)
    expect(readOrderFormDraftSavedAt('missing', storage)).toBeNull()
    expect(readOrderFormDraftSavedAt('bad', { getItem: () => '{' })).toBeNull()
  })

  it('the notice names the time; old copies without time still get a notice', () => {
    const now = new Date(2026, 11, 5, 18, 0).getTime()
    expect(restoredNoticeText(new Date(2026, 11, 5, 14, 5).getTime(), now)).toMatch(/сьогодні о 14:05/)
    expect(restoredNoticeText(null, now)).toMatch(/незбережений бланк/)
    expect(read('./OrderFormPage.tsx')).toContain('!!backup && !id && !sourceDraftId && orderFormHasInput(backup)')
  })
})

describe('form recommendations', () => {
  const option = (supplier: string, sell: number, buy: number): LineSourceOption => ({ key: 'offer:' + supplier, supplier, supplier_id: null, warehouse: 'Київ 1', qty: 3, days: 1, sell, buy, brand: 'MANN' })
  const options = [option('Автотехнікс', 32000, 24321), option('Омега', 32500, 24828)]
  const row = { name: 'Фільтр s', sku: 'OC90', sell_price: '0', buy_price: '0', supplier_id: '', source_type: 'supplier' as const, product_id: 'p1' }

  it('1: a new backorder line without a supplier takes the cheapest one; saved, priced or chosen lines are left alone', () => {
    expect(autoSourceOption(row, options, 'supplier')?.supplier).toBe('Автотехнікс')
    expect(autoSourceOption({ ...row, id: 'saved' }, options, 'supplier')).toBeNull()
    // Наша картка без залишку (OC90, перевірено на копії каси): закупка з картки не заважає вибрати постачальника.
    expect(autoSourceOption({ ...row, buy_price: '160' }, options, 'supplier')?.supplier).toBe('Автотехнікс')
    // Рядок без картки з уже вписаною закупкою — не чіпаємо.
    expect(autoSourceOption({ ...row, product_id: null, buy_price: '250' }, options, 'supplier')).toBeNull()
    expect(autoSourceOption({ ...row, supplier_id: 's1' }, options, 'supplier')).toBeNull()
    expect(autoSourceOption({ ...row, source_type: 'warehouse' }, options, 'warehouse')).toBeNull()
    expect(autoSourceOption(row, [], 'supplier')).toBeNull()
    expect(read('./OrderLineSourcePicker.tsx')).toContain('manualChoice.current = true')
  })

  it('2: no «Очікуємо» date field in the line', () => {
    expect(read('./OrderLineRow.tsx')).not.toContain('>Очікуємо<')
  })

  it('6: «Оформити» needs the purchase of a backorder line; services, stock and hidden purchase are not checked', () => {
    const line = { name: 'Фільтр s', buy_price: '0', source_type: 'supplier', item_type: 'product' }
    expect(missingPurchaseError([line], true)).toMatch(/Рядок 1 «Фільтр s»: вкажіть закупку/)
    expect(missingPurchaseError([{ ...line, buy_price: '243,21' }], true)).toBeNull()
    expect(missingPurchaseError([{ ...line, item_type: 'service' }], true)).toBeNull()
    expect(missingPurchaseError([{ ...line, source_type: 'warehouse' }], true)).toBeNull()
    expect(missingPurchaseError([{ ...line, item_status: 'canceled' }], true)).toBeNull()
    expect(missingPurchaseError([line], false)).toBeNull()
    expect(read('./OrderFormPage.tsx')).toContain("action === 'order' ? missingPurchaseError(validItems, canSeeSupplierPurchase) : null")
  })

  it('3: suppliers with client orders first, stock-only ones folded', () => {
    const bucket = (key: string, client: number): SupplierBucket => ({ key, supplier_id: key, title: key, rows: [{ key: key + 'r', product_id: null, sku: null, name: 'x', client_qty: client, stock_qty: 1, qty_on_hand: 0, sold_30: 1, refs: [], guessed: false }] })
    const split = splitByClientOrders([bucket('a', 0), bucket('b', 1), bucket('c', 0)])
    expect(split.clients.map(item => item.key)).toEqual(['b'])
    expect(split.stockOnly.map(item => item.key)).toEqual(['a', 'c'])
  })

  it('4–5: documents under one menu on the form bar; the phone form opens on parts, «Клієнт» stays a button', () => {
    expect(read('./OrderFormActions.tsx')).not.toContain('{isDesktop && <Button')
    expect(read('./OrderFormPage.tsx')).toContain("!isDesktop && !id && !searchParams.get('customerId') && !searchParams.get('customer_id') ? 3 : 1")
    expect(canOpenStep(1, 3, false)).toBe(true)
    expect(canOpenStep(2, 3, false)).toBe(false)
  })
})

describe('barcode scanned into the customer search goes to the product search', () => {
  it('treats only 13–14 digits as a product barcode (phones stay customer search)', async () => {
    const { looksLikeProductBarcode } = await import('./orderFormKeys')
    expect(looksLikeProductBarcode('3266720032593')).toBe(true)
    expect(looksLikeProductBarcode(' 12345678901234 ')).toBe(true)
    expect(looksLikeProductBarcode('0671234567')).toBe(false)
    expect(looksLikeProductBarcode('380671234567')).toBe(false)
    expect(looksLikeProductBarcode('W79 s')).toBe(false)
  })
  it('the form moves an unmatched barcode from the customer search to the product search', () => {
    const page = read('./OrderFormPage.tsx')
    expect(page).toContain('onNoMatch: query =>')
    expect(page).toContain('keyboardPick.pickWhenReady(query)')
    const hook = read('./useCustomerSearchKeys.ts')
    expect(hook).toContain('onNoMatch?.(query.trim())')
  })
})

describe('one «show more» button that keeps the table in place', () => {
  it('first shows hidden rows, then loads more from the base, and says when it is loading', async () => {
    const { searchMoreButton } = await import('./searchMoreButton')
    const load = () => {}
    expect(searchMoreButton(69, { can: true, loading: false, load })).toEqual({ label: 'Показати ще 69', disabled: false })
    expect(searchMoreButton(0, { can: true, loading: false, load })).toEqual({ label: 'Показати ще', disabled: false })
    expect(searchMoreButton(0, { can: false, loading: true, load })).toEqual({ label: 'Шукаю ще в базі…', disabled: true })
    expect(searchMoreButton(0, { can: false, loading: false, load })).toBeNull()
    expect(searchMoreButton(0)).toBeNull()
  })
  it('the form has no second «показати ще 50» button and keeps the table while loading more', () => {
    const page = read('./OrderFormPage.tsx')
    expect(page).not.toContain('data-order-search-more')
    expect(page).toContain('(!searchLoading || loadingMore) && (')
    expect(read('./useOrderProductSearch.ts')).toContain('const loadingMore = searchLoading && settledQuery === search.trim() && searchResults.length > 0')
  })
})

describe('customer discount card scanned into the product search', () => {
  it('looks the card up only for 13–14 digits with no product found for this very query', async () => {
    const { shouldLookUpCard } = await import('./useCustomerCardScan')
    expect(shouldLookUpCard({ query: '2000477838557', settledQuery: '2000477838557', loading: false, productCount: 0 })).toBe(true)
    expect(shouldLookUpCard({ query: '2000477838557', settledQuery: '2000477838557', loading: false, productCount: 1 })).toBe(false)
    expect(shouldLookUpCard({ query: '2000477838557', settledQuery: '200047783855', loading: false, productCount: 0 })).toBe(false)
    expect(shouldLookUpCard({ query: '2000477838557', settledQuery: '2000477838557', loading: true, productCount: 0 })).toBe(false)
    expect(shouldLookUpCard({ query: 'фільтр s', settledQuery: 'фільтр s', loading: false, productCount: 0 })).toBe(false)
  })
  it('takes only the customer whose card matches exactly', async () => {
    const { customerByCard } = await import('./useCustomerCardScan')
    const list = [{ id: 'a', card_barcode: '20004778385571' }, { id: 'b', card_barcode: '2000477838557' }] as never[]
    expect((customerByCard(list, '2000477838557') as { id: string } | null)?.id).toBe('b')
    expect(customerByCard(list, '2000477838558')).toBeNull()
  })
})

describe('menu: no separate «Накладна з телефона» (it is the same as «Поступлення товарів»)', () => {
  it('the web menu has no item leading to the phone invoice page', () => {
    const sidebar = read('../../components/Sidebar.tsx')
    expect(sidebar).not.toContain("to: '/invoice-photo'")
    expect(sidebar).toContain("label: 'Поступлення товарів'")
  })
})
