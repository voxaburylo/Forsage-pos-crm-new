import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PrintService } from '@/lib/printService'
import type { CustomerOrder } from './orderApi'
import { orderVehicleSearchText } from './orderCars'
import { EMPTY_SELLER, orderFormHtml } from './orderDocuments'
import { buildOrderForDocs } from './orderFormPrint'
import type { OrderLine } from './OrderLineRow'
import { OrderCardCars, OrderListExtraCars, orderListExtraCars } from './OrderListCars'
import { orderMatchesListSearch, orderPhoneNeedle } from './orderListFilter'
import { printOrderReceipt } from './OrderReceiptPrint'

// 10.12.2026, перевірка зручності після пакета 190 (власник: «Выправляй все»): у списку замовлень видно й шукаються
// всі авто замовлення, бланк замовлення й квитанція друкують позиції по авто, VIN не рветься посередині.
const info = {
  make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1BZ0B0H12345678',
  cars: [{ key: 'car-2', vin: 'WVWZZZ1KZSW000123', car: 'VW Golf s 2008', item_ids: ['i3'] }],
}
const order = {
  id: 'o1', order_number: 241, created_at: '2026-12-10T08:00:00Z', comment: null, total_paid: 0, prepayment: 0,
  customer: { id: 'c1', full_name: 'Петренко Олег', phone: '0671234567' },
  vehicle_info: info,
  items: [
    { id: 'i1', name: 'Фільтр масляний MANN W75/3', sku: 'W75/3', qty: 1, sell_price: 36500, source_type: 'supplier', item_status: 'pending' },
    { id: 'i2', name: 'Колодки TRW GDB1330', sku: 'GDB1330', qty: 1, sell_price: 98500, source_type: 'supplier', item_status: 'arrived' },
    { id: 'i3', name: 'Свічка NGK BKR6E', sku: 'BKR6E', qty: 4, sell_price: 9500, source_type: 'supplier', item_status: 'pending' },
  ],
} as unknown as CustomerOrder

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('order lists: every car of the order', () => {
  it('search text holds VIN, make and model of the first car and VIN and model of the next ones, not keys or line ids', () => {
    const text = orderVehicleSearchText(info)
    for (const needle of ['vf1bz0', 'renault', 'megane', 'wvwzzz1kzs', 'golf s 2008']) expect(text).toContain(needle)
    expect(text).not.toContain('car-2')
    expect(text).not.toContain('i3')
    expect(orderVehicleSearchText(null)).toBe('')
    expect(orderVehicleSearchText('зламаний запис')).toBe('')
  })

  it('the list filter keeps an order found by the till by the second car or by make and model', () => {
    // Було: тут перевірявся лише VIN першого авто — знайдене касою за маркою чи другим авто зникало зі списку.
    for (const sq of ['wvwzzz1k', 'golf', 'megane', 'renault', 'vf1bz0', 'петренко', 'bkr6e', '241']) expect(orderMatchesListSearch(order, sq)).toBe(true)
    expect(orderMatchesListSearch(order, 'octavia')).toBe(false)
    expect(orderMatchesListSearch(order, 'car-2')).toBe(false)
  })

  // 10.12.2026, огляд після пакета 191: каса знаходила за коментарем, карткою клієнта й телефоном із пробілами,
  // а список це знову відкидав.
  it('the list filter also keeps what the till found by comment, customer card or a phone typed with spaces', () => {
    const rest = { ...order, comment: 'Залишок замовлення №12', customer: { ...order.customer, phone: '+380671234567', card_barcode: '2000000012345' } } as unknown as CustomerOrder
    for (const sq of ['залишок замовлення №12', '2000000012345', '067 123 45 67', '(067) 123-45-67', '0671234567', '+38 067 123 45 67', '123 45'])
      expect(orderMatchesListSearch(rest, sq), sq).toBe(true)
    for (const sq of ['доставка', '068 123 45 67', '12 34 56 78 90 12']) expect(orderMatchesListSearch(rest, sq), sq).toBe(false)
    expect(orderPhoneNeedle('067 123 45 67')).toBe('380671234567')
    expect(orderPhoneNeedle('12')).toBe('')
    expect(orderPhoneNeedle('w79 s')).toBe('')
  })

  it('a car without lines is not listed: after a hand-over by car the rest order shows only its own car', () => {
    // Клієнт забрав деталі VW (i3) — у залишку лише Renault.
    expect(orderListExtraCars(info, [{ id: 'i1' }])).toEqual([])
    expect(renderToStaticMarkup(<OrderListExtraCars info={info} items={[{ id: 'i1' }]} />)).toBe('')
    expect(orderListExtraCars(info, [{ id: 'i1' }, { id: 'i3' }])).toEqual([{ number: 2, car: 'VW Golf s 2008', vin: 'WVWZZZ1KZSW000123' }])
    // Без позицій (старі виклики) — як раніше: усі авто.
    expect(orderListExtraCars(info)).toHaveLength(1)
  })

  it('the list card shows «+ Авто 2: model · VIN» under the first car; the VIN never breaks in the middle', () => {
    expect(orderListExtraCars(info)).toEqual([{ number: 2, car: 'VW Golf s 2008', vin: 'WVWZZZ1KZSW000123' }])
    const html = renderToStaticMarkup(<OrderListExtraCars info={info} />)
    expect(html).toContain('data-order-list-extra-car="2"')
    expect(html).toContain('+ Авто 2: VW Golf s 2008 · <span class="whitespace-nowrap font-mono text-[11px] text-gray-500">WVWZZZ1KZSW000123</span>')
    expect(renderToStaticMarkup(<OrderListExtraCars info={{ make: 'Renault', vin: 'VF1' }} />)).toBe('')
    const card = renderToStaticMarkup(<OrderCardCars info={info} />)
    expect(card).toContain('Renault Megane (2012)')
    expect(card).toContain('VIN VF1BZ0B0H12345678')
    expect(card.indexOf('VF1BZ0B0H12345678')).toBeLessThan(card.indexOf('+ Авто 2'))
  })
})

describe('printed documents: lines by car', () => {
  it('the order form groups the lines by car with running numbers and lists every car on top', () => {
    const html = orderFormHtml(order, { ...EMPTY_SELLER, name: 'Форсаж' })
    expect(html).toContain('<div class="cap">Автомобілі</div><div class="big">Авто 1: Renault Megane 2012</div><div class="mono">VIN VF1BZ0B0H12345678</div>')
    expect(html).toContain('<div class="big">Авто 2: VW Golf s 2008</div><div class="mono">VIN WVWZZZ1KZSW000123</div>')
    const car1 = html.indexOf('<tr class="car"><td colspan="7">Авто 1: Renault Megane 2012 · VF1BZ0B0H12345678</td></tr>')
    const car2 = html.indexOf('<tr class="car"><td colspan="7">Авто 2: VW Golf s 2008 · WVWZZZ1KZSW000123</td></tr>')
    expect(car1).toBeGreaterThan(0)
    expect(car2).toBeGreaterThan(html.indexOf('Колодки TRW GDB1330'))
    expect(html.indexOf('Свічка NGK BKR6E')).toBeGreaterThan(car2)
    expect(html).toMatch(/<td class="c">3<\/td>[\s\S]*Свічка NGK BKR6E/)
  })

  it('an order of one car prints as before: no car rows, «Автомобіль»', () => {
    const single = { ...order, vehicle_info: { make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1BZ0B0H12345678' } } as unknown as CustomerOrder
    const html = orderFormHtml(single, EMPTY_SELLER)
    expect(html).not.toContain('<tr class="car">')
    expect(html).toContain('<div class="cap">Автомобіль</div><div class="big">Renault Megane 2012</div>')
  })

  it('the receipt lists every car and groups the lines by car', () => {
    vi.stubGlobal('localStorage', { getItem: () => null })
    const printed = vi.spyOn(PrintService, 'printHtml').mockImplementation(() => undefined)
    printOrderReceipt(order)
    const html = String(printed.mock.calls[0]?.[0] ?? '')
    expect(html).toContain('АВТОМОБІЛІ')
    expect(html).toContain('Авто 1: Renault Megane 2012')
    expect(html).toContain('Авто 2: VW Golf s 2008</div><div>VIN: WVWZZZ1KZSW000123</div>')
    expect(html.indexOf('Авто 2: VW Golf s 2008 · WVWZZZ1KZSW000123')).toBeLessThan(html.indexOf('3. Свічка NGK BKR6E'))
  })

  // 10.12.2026, огляд після пакета 191: після часткової видачі «по авто» бланк і квитанція друкували порожнє авто.
  it('after a hand-over by car the form and the receipt print only the cars that still have lines', () => {
    const handed = { ...order, items: order.items.filter(item => item.id === 'i3') } as unknown as CustomerOrder
    const rest = { ...order, items: order.items.filter(item => item.id !== 'i3') } as unknown as CustomerOrder
    const handedForm = orderFormHtml(handed, EMPTY_SELLER)
    expect(handedForm).toContain('<div class="cap">Автомобіль</div><div class="big">Авто 2: VW Golf s 2008</div>')
    expect(handedForm).not.toContain('Renault')
    const restForm = orderFormHtml(rest, EMPTY_SELLER)
    expect(restForm).toContain('<div class="cap">Автомобіль</div><div class="big">Renault Megane 2012</div>')
    expect(restForm).not.toContain('VW Golf')
    expect(restForm).not.toContain('<tr class="car">')
    vi.stubGlobal('localStorage', { getItem: () => null })
    const printed = vi.spyOn(PrintService, 'printHtml').mockImplementation(() => undefined)
    printOrderReceipt(rest)
    printOrderReceipt(handed)
    const restReceipt = String(printed.mock.calls[0]?.[0] ?? ''), handedReceipt = String(printed.mock.calls[1]?.[0] ?? '')
    expect(restReceipt).toContain('АВТОМОБІЛЬ')
    expect(restReceipt).not.toContain('VW Golf')
    expect(restReceipt).not.toContain('Авто 1:')
    expect(handedReceipt).toContain('Авто 2: VW Golf s 2008')
    expect(handedReceipt).not.toContain('Renault')
    expect(handedReceipt).not.toContain('АВТОМОБІЛІ')
  })

  it('the unsaved form prints its next cars too: a new line of car 2 keeps its car by its local number', () => {
    const rows = [
      { id: 'saved-1', name: 'Фільтр', sku: '', qty: '1', sell_price: '365' },
      { local_key: 'new-2', car_key: 'car-2', name: 'Свічка', sku: '', qty: '4', sell_price: '95' },
      { local_key: 'new-1', name: '', sku: '', qty: '1', sell_price: '0' },
    ] as unknown as OrderLine[]
    const built = buildOrderForDocs({
      id: undefined, rows, customer: null, vehicle: null, loadedVehicleInfo: { make: 'Renault', vin: 'VF1' },
      extraCars: [{ key: 'car-2', vin: 'WVW', car: 'VW Golf' }], totalKop: 0, discountKop: 0, totalPaid: 0, comment: ' ',
    })
    expect(built.items.map(item => item.id)).toEqual(['saved-1', 'new-2'])
    expect(built.vehicle_info).toEqual({ make: 'Renault', vin: 'VF1', cars: [{ key: 'car-2', vin: 'WVW', car: 'VW Golf', item_ids: ['new-2'] }] })
    expect(built.comment).toBeNull()
  })
})
