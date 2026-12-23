import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  carGroups, carNumber, carRowId, carsFromVehicleInfo, itemsByCar, newOrderCar, rowsWithCars, rowsWithoutCar,
  vehicleInfoForCopiedItems, vehicleInfoWithCars, visibleOrderCars, withCarForNewRows, type OrderExtraCar,
} from './orderCars'
import { formCarViberText, formOrderViberText, orderCarViberText, orderViberText, viberCarsText } from './orderViberText'
import { abandonedFormPayload } from './orderAutoDraft'
import { startRepeatOrder } from './orderActions'
import { OrderCarSections } from './OrderCarSections'
import type { CustomerOrder } from './orderApi'

// 10.12.2026, власник: «один клієнт робить замовлення на два авто — внизу кнопка «ще додати авто», замовлення ділиться
// на половини; для Вайбера зверху загальне: VIN, модель, запчастини, наступна машина — VIN, модель, запчастини;
// і під кожним авто окреме копіювання».
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const CAR2: OrderExtraCar = { key: 'car-2', vin: 'WVWZZZ1KZSW000123', car: 'VW Golf 2008' }
const CAR3: OrderExtraCar = { key: 'car-3', vin: '', car: 'Skoda Fabia' }

describe('cars of an order: stored inside vehicle_info, no database change', () => {
  it('a new car: VIN without spaces in capitals, the model with single spaces (letter s kept); nothing given — no car', () => {
    expect(newOrderCar({ vin: ' wvw zzz1kz sw000123 ', car: '  VW   Golf s  2008 ' }, 'k')).toEqual({ key: 'k', vin: 'WVWZZZ1KZSW000123', car: 'VW Golf s 2008' })
    expect(newOrderCar({ vin: '', car: '   ' })).toBeNull()
    expect(newOrderCar({ vin: null, car: 'Audi' })?.car).toBe('Audi')
  })

  it('saving: the first car stays as it was, the next ones go to cars with the numbers of their lines', () => {
    const main = { make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1ABC' }
    const rows = [{ id: 'saved-1' }, { local_key: 'new-1' }, { local_key: 'new-2', car_key: 'car-2' }, { id: 'saved-2', car_key: 'car-2' }, { local_key: 'new-3', car_key: 'car-3' }]
    expect(vehicleInfoWithCars(main, rows, [])).toEqual(main)
    expect(vehicleInfoWithCars(null, rows, [])).toBeNull()
    expect(vehicleInfoWithCars({ ...main, cars: [{ key: 'old', item_ids: ['x'] }] }, rows, [])).toEqual(main)
    expect(vehicleInfoWithCars(main, rows, [CAR2, CAR3])).toEqual({
      ...main,
      cars: [
        { key: 'car-2', vin: 'WVWZZZ1KZSW000123', car: 'VW Golf 2008', item_ids: ['new-2', 'saved-2'] },
        { key: 'car-3', car: 'Skoda Fabia', item_ids: ['new-3'] },
      ],
    })
    // Without a car on the first one, the next ones still keep their lines.
    expect(vehicleInfoWithCars(null, rows, [CAR2])).toEqual({ cars: [{ key: 'car-2', vin: CAR2.vin, car: CAR2.car, item_ids: ['new-2', 'saved-2'] }] })
  })

  it('the number sent for a line: saved — its own; a new line of a next car — its local key; a new line of car 1 — none', () => {
    expect(carRowId({ id: 'a', local_key: 'b', car_key: 'car-2' })).toBe('a')
    expect(carRowId({ local_key: 'b', car_key: 'car-2' })).toBe('b')
    expect(carRowId({ local_key: 'b' })).toBeUndefined()
  })

  it('reading back: cars and «line → car»; broken entries are skipped, nothing is invented', () => {
    const info = { vin: 'VF1ABC', cars: [{ key: 'car-2', vin: 'WVW', car: 'VW', item_ids: ['i2', 7] }, null, { key: '', car: 'no key' }, { key: 'car-2', car: 'twice' }, { key: 'car-4', item_ids: [] }, { key: 'car-3', car: 'Skoda', item_ids: ['i3'] }] }
    const { cars, carOf } = carsFromVehicleInfo(info)
    expect(cars).toEqual([{ key: 'car-2', vin: 'WVW', car: 'VW' }, { key: 'car-3', vin: '', car: 'Skoda' }])
    expect([...carOf]).toEqual([['i2', 'car-2'], ['i3', 'car-3']])
    expect(carsFromVehicleInfo(null).cars).toEqual([])
    expect(carsFromVehicleInfo({ cars: 'x' }).cars).toEqual([])
    expect(rowsWithCars([{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }], carOf)).toEqual([{ id: 'i1' }, { id: 'i2', car_key: 'car-2' }, { id: 'i3', car_key: 'car-3' }])
  })

  it('round trip: form → saved order → form keeps every line at its car', () => {
    const form = [{ id: undefined, local_key: 'l1', name: 'Фільтр' }, { local_key: 'l2', car_key: 'car-2', name: 'Колодки' }]
    const info = vehicleInfoWithCars({ vin: 'VF1ABC' }, form, [CAR2])
    // The till keeps the number it got from the form (item.id ?? randomUUID()) — car 1 line gets a new one.
    const saved = [{ id: 'till-made' }, { id: carRowId(form[1])! }]
    const { cars, carOf } = carsFromVehicleInfo(info)
    expect(cars).toEqual([CAR2])
    expect(rowsWithCars(saved, carOf)).toEqual([{ id: 'till-made' }, { id: 'l2', car_key: 'car-2' }])
  })

  it('new lines go to the chosen car; old lines and car 1 stay as they are', () => {
    const before = [{ local_key: 'a' }, { id: 'b', car_key: 'car-2' }]
    const added = [...before, { local_key: 'c' }]
    expect(withCarForNewRows(before, added, 'car-2')).toEqual([{ local_key: 'a' }, { id: 'b', car_key: 'car-2' }, { local_key: 'c', car_key: 'car-2' }])
    expect(withCarForNewRows(before, added, null)).toBe(added)
    // An edit of an existing line does not move it.
    const edited = [{ local_key: 'a', name: 'x' }, before[1]]
    expect(withCarForNewRows(before, edited, 'car-2')).toBe(edited)
    // A line that already says its car keeps it.
    const own = [...before, { local_key: 'd', car_key: 'car-3' }]
    expect(withCarForNewRows(before, own, 'car-2')).toBe(own)
  })

  it('groups: car 1 first, then the next ones in the order added; an unknown car mark goes to car 1', () => {
    const rows = [{ local_key: 'a' }, { car_key: 'car-3' }, { car_key: 'car-2' }, { car_key: 'gone' }, { car_key: 'car-2' }]
    expect(carGroups(rows, [CAR2, CAR3])).toEqual([
      { key: null, number: 1, indexes: [0, 3] }, { key: 'car-2', number: 2, indexes: [2, 4] }, { key: 'car-3', number: 3, indexes: [1] },
    ])
    expect(carNumber([CAR2, CAR3], null)).toBe(1)
    expect(carNumber([CAR2, CAR3], 'car-3')).toBe(3)
    expect(carNumber([CAR2], 'gone')).toBe(1)
  })

  it('removing a car moves its lines to car 1 — nothing is lost', () => {
    expect(rowsWithoutCar([{ id: 'a', car_key: 'car-2' }, { id: 'b', car_key: 'car-3' }, { id: 'c' }], 'car-2'))
      .toEqual([{ id: 'a' }, { id: 'b', car_key: 'car-3' }, { id: 'c' }])
  })

  it('the order card: one car — one group without a heading; several — a heading per car', () => {
    const items = [{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }]
    expect(itemsByCar(items, { make: 'Renault', vin: 'VF1' })).toEqual([{ key: null, number: 1, title: null, items }])
    expect(itemsByCar(items, { make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1', cars: [{ key: 'car-2', car: 'VW Golf', item_ids: ['i2'] }] } as never)).toEqual([
      { key: null, number: 1, title: 'Renault Megane 2012 · VF1', car: 'Renault Megane 2012', vin: 'VF1', items: [{ id: 'i1' }, { id: 'i3' }] },
      { key: 'car-2', number: 2, title: 'VW Golf', car: 'VW Golf', vin: '', items: [{ id: 'i2' }] },
    ])
    expect(itemsByCar(items, { cars: [{ key: 'car-2', vin: 'WVW', item_ids: ['i3'] }] } as never)[0].title).toBe('авто не вказано')
  })

  // 10.12.2026, огляд після пакета 191: після часткової видачі «по авто» в замовленні лишався порожній «Авто 2».
  it('a car without lines is not shown: after a hand-over by car neither order keeps an empty car', () => {
    const info = { make: 'Renault', model: 'Megane', vin: 'VF1', cars: [{ key: 'car-2', car: 'VW Golf', vin: 'WVW', item_ids: ['i2', 'i3'] }] }
    // Клієнт забрав деталі VW — у залишку лише Renault: один блок без заголовка, як у звичайному замовленні.
    expect(itemsByCar([{ id: 'i1' }], info as never)).toEqual([{ key: null, number: 1, title: null, items: [{ id: 'i1' }] }])
    // Видане замовлення — лише VW: його блок зі своїм заголовком і номером.
    expect(itemsByCar([{ id: 'i2' }, { id: 'i3' }], info as never)).toEqual([{ key: 'car-2', number: 2, title: 'VW Golf · WVW', car: 'VW Golf', vin: 'WVW', items: [{ id: 'i2' }, { id: 'i3' }] }])
    expect(itemsByCar([], info as never)).toEqual([{ key: null, number: 1, title: null, items: [] }])
    expect(visibleOrderCars(info, [{ id: 'i1' }])).toEqual({ main: true, extras: [] })
    expect(visibleOrderCars(info, [{ id: 'i2' }])).toEqual({ main: false, extras: [{ key: 'car-2', car: 'VW Golf', vin: 'WVW', number: 2 }] })
    expect(visibleOrderCars(info, [])).toEqual({ main: true, extras: [] })
    expect(visibleOrderCars({ make: 'Renault' }, [{ id: 'i1' }])).toEqual({ main: true, extras: [] })
  })

  it('copied lines keep their cars: old line numbers are replaced by the new ones', () => {
    const info = { make: 'Renault', vin: 'VF1', cars: [{ key: 'car-2', car: 'VW Golf', item_ids: ['i2', 'i3'] }, { key: 'car-3', vin: 'X', item_ids: ['i4'] }] }
    expect(vehicleInfoForCopiedItems(info, [['i1', 'n1'], ['i2', 'n2'], ['i3', 'n3']])).toEqual({
      make: 'Renault', vin: 'VF1', cars: [{ key: 'car-2', car: 'VW Golf', item_ids: ['n2', 'n3'] }, { key: 'car-3', vin: 'X', item_ids: [] }],
    })
    expect(vehicleInfoForCopiedItems({ make: 'Renault' }, [['i1', 'n1']])).toEqual({ make: 'Renault' })
    expect(vehicleInfoForCopiedItems(null, [])).toBeNull()
  })
})

describe('text for Viber on several cars', () => {
  const order = {
    vehicle_info: { make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1ABC', cars: [{ key: 'car-2', vin: 'wvw123', car: 'VW Golf 2008', item_ids: ['i2', 'i3'] }] },
    total_amount: 155000, total_paid: 0, prepayment: 0, discount_amount: 5000,
    items: [
      { id: 'i1', name: 'Фільтр масляний MANN W79', sku: 'W79', qty: 1, sell_price: 36500, item_status: 'pending' },
      { id: 'i2', name: 'Колодки гальмівні TRW GDB1330 (Омега)', sku: 'GDB1330', qty: 1, sell_price: 98500, item_status: 'pending' },
      { id: 'i3', name: 'Свічка NGK', sku: '', qty: 4, sell_price: 5000, item_status: 'pending' },
      { id: 'i4', name: 'Скасована позиція', sku: '', qty: 1, sell_price: 100, item_status: 'canceled' },
    ],
  } as unknown as CustomerOrder

  it('common text: VIN, model, parts of each car one after another; discount and the sum of the whole order at the end', () => {
    expect(orderViberText(order)).toBe([
      'VIN: VF1ABC', 'Renault Megane 2012', 'Фільтр масляний MANN — 365 грн',
      '',
      'VIN: WVW123', 'VW Golf 2008', 'Колодки гальмівні TRW — 985 грн', 'Свічка NGK — 4 шт × 50 грн = 200 грн',
      '',
      'Знижка — 50 грн', 'Сума: 1 500 грн',
    ].join('\n'))
  })

  it('under each car — its own text: its VIN, model, parts and their sum', () => {
    expect(orderCarViberText(order, null)).toBe('VIN: VF1ABC\nRenault Megane 2012\nФільтр масляний MANN — 365 грн\nСума: 365 грн')
    expect(orderCarViberText(order, 'car-2')).toBe('VIN: WVW123\nVW Golf 2008\nКолодки гальмівні TRW — 985 грн\nСвічка NGK — 4 шт × 50 грн = 200 грн\nСума: 1 185 грн')
  })

  it('a car without a single part is not written into the common text', () => {
    expect(viberCarsText([{ vin: 'A', car: 'Audi', lines: [] }, { vin: 'B', car: 'BMW', lines: [{ name: 'Фара', qty: 1, unitHrn: 10 }] }], {}))
      .toBe('VIN: B\nBMW\nФара — 10 грн\n\nСума: 10 грн')
  })

  it('one car — the same text as before (no change for usual orders)', () => {
    const single = { ...order, vehicle_info: { make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1ABC' }, discount_amount: 0 } as unknown as CustomerOrder
    expect(orderViberText(single).startsWith('VIN: VF1ABC\nRenault Megane 2012\nФільтр масляний MANN — 365 грн\nКолодки гальмівні TRW — 985 грн')).toBe(true)
    expect(orderViberText(single)).not.toContain('\n\n')
  })

  it('the unsaved form gives the same texts', () => {
    const form = {
      items: [
        { name: 'Фільтр s W79', sku: 'W79', qty: '1', sell_price: '365' },
        { name: 'Колодки', sku: '', qty: '1', sell_price: '985', local_key: 'l2', car_key: 'car-2' },
      ],
      selectedVehicle: { vin: 'VF1ABC', brand: 'Renault', model: 'Megane', year: 2012 }, loadedVehicleInfo: null,
      extraCars: [CAR2],
    }
    expect(formOrderViberText(form)).toBe('VIN: VF1ABC\nRenault Megane 2012\nФільтр s — 365 грн\n\nVIN: WVWZZZ1KZSW000123\nVW Golf 2008\nКолодки — 985 грн\n\nСума: 1 350 грн')
    expect(formCarViberText(form, 'car-2')).toBe('VIN: WVWZZZ1KZSW000123\nVW Golf 2008\nКолодки — 985 грн\nСума: 985 грн')
    expect(formCarViberText(form, null)).toBe('VIN: VF1ABC\nRenault Megane 2012\nФільтр s — 365 грн\nСума: 365 грн')
    expect(formOrderViberText({ ...form, extraCars: [] })).toBe('VIN: VF1ABC\nRenault Megane 2012\nФільтр s — 365 грн\nКолодки — 985 грн\nСума: 1 350 грн')
  })
})

describe('repeat and abandoned drafts', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('repeating an order on two cars keeps each line at its car', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { setItem: (key: string, value: string) => { store.set(key, value) } })
    const navigate = vi.fn()
    startRepeatOrder({ vehicle_info: order2Info, items: [{ id: 'i1', name: 'Фільтр' }, { id: 'i2', name: 'Колодки' }] }, navigate)
    const payload = JSON.parse(store.get('duplicate_order_payload')!)
    expect(payload.items.map((item: { car_key?: string }) => item.car_key)).toEqual([undefined, 'car-2'])
    expect(payload.vehicle_info).toEqual(order2Info)
    expect(navigate).toHaveBeenCalledWith('/orders/new')
    startRepeatOrder({ items: [
      { name: 'Скасовано', item_status: 'canceled' },
      { name: 'Фільтр', sell_price: 9000, expected_date: '2026-02-01', item_status: 'handed', source_type: 'supplier' },
    ] }, navigate)
    expect(JSON.parse(store.get('duplicate_order_payload')!).items).toMatchObject([
      { name: 'Фільтр', sell_price: '90.00', discount_input: '0', expected_date: '', source_type: 'supplier' },
    ])
  })

  it('a stale vehicle_info from an abandoned single-car form does not reclaim lines from the old order', () => {
    const body = abandonedFormPayload({
      items: [{ name: 'Фільтр', sku: '', qty: '1', sell_price: '0', supplier_id: '' }],
      loadedVehicleInfo: order2Info as never,
    })!
    expect(body.vehicle_info).toEqual({ vin: 'VF1ABC' })
    expect(body.items.every(item => !('id' in item))).toBe(true)
  })
})

const order2Info = { vin: 'VF1ABC', cars: [{ key: 'car-2', car: 'VW', item_ids: ['i2'] }] }

describe('the form on screen', () => {
  const noop = () => {}
  const props = {
    activeCar: null, mainCar: { text: 'Renault Megane (2012)', vin: 'VF1ABC' }, renderLines: (indexes: number[], first: number) => <i>{indexes.join(',')}@{first}</i>,
    carViberText: () => '', onChooseCar: noop, onAddCar: () => true, onUpdateCar: () => true, onRemoveCar: noop, onNewLine: noop,
  }

  it('one car — the lines as before plus «Ще додати авто» next to «Новий рядок»', () => {
    const html = renderToStaticMarkup(<OrderCarSections {...props} rows={[{}, {}]} cars={[]} />)
    expect(html).toContain('<i>0,1@0</i>')
    expect(html).not.toContain('data-order-cars')
    expect(html).toContain('Новий рядок')
    expect(html).toContain('Ще додати авто')
    const empty = renderToStaticMarkup(<OrderCarSections {...props} rows={[]} cars={[]} />)
    expect(empty).not.toContain('Почніть із пошуку товару')
    expect(empty).toContain('Новий рядок')
    expect(empty).toContain('data-order-add-car')
  })

  it('several cars — a heading per car with its own «Для Вайбера», the chosen car is marked', () => {
    const html = renderToStaticMarkup(<OrderCarSections {...props} activeCar="car-2" rows={[{}, { car_key: 'car-2' }]} cars={[CAR2, CAR3]} />)
    expect(html).toContain('Авто 1: <span class="font-normal" data-order-car-title="true">Renault Megane (2012)</span>')
    expect(html).toContain('Авто 2: <span class="font-normal" data-order-car-title="true">VW Golf 2008</span>')
    // 23.12.2026: VIN кожного авто — окрема кнопка копіювання.
    expect(html).toContain('aria-label="Скопіювати VIN: VF1ABC"')
    expect(html).toContain('aria-label="Скопіювати VIN: WVWZZZ1KZSW000123"')
    expect(html).toContain('Авто 3: <span class="font-normal" data-order-car-title="true">Skoda Fabia</span>')
    expect(html.match(/data-order-car-viber/g)).toHaveLength(3)
    expect(html.match(/data-order-car-active/g)).toHaveLength(1)
    expect(html).toContain('Ще немає позицій для цього авто')
    expect(html.match(/data-order-car-remove/g)).toHaveLength(2)
    // Номери йдуть згори донизу: авто 1 — з 1-го, авто 2 — після позицій авто 1.
    expect(html).toContain('<i>0@0</i>')
    expect(html).toContain('<i>1@1</i>')
  })

  it('wiring: the form saves cars and line numbers, the order card shows cars with their own copy', () => {
    const form = read('./OrderFormPage.tsx')
    expect(form).toContain("vehicle_info: withDraftList(vehicleInfoWithCars(vehicleInfo, validItems, cars.extraCars),draftHint,action==='save',customerId,manualContact,sourceLines)")
    expect(form).toContain("name: row.source_type === 'supplier' && !(row.name_manual ?? !!row.id) && !row.product_id")
    expect(form).toContain('withoutSupplierNote(row.name.trim(),')
    expect(form).toMatch(/: row\.name\.trim\(\),\s*sku: row\.sku\.trim\(\)/)
    expect(form).toContain('setRawItems(rowsWithCars(o.items.map(savedOrderLine), carOf))')
    expect(form).toContain('<OrderCarSections rows={items} cars={cars.extraCars} activeCar={cars.activeCar}')
    expect(read('./OrderDetailPage.tsx')).toContain('text={() => orderCarViberText(order, group.key)}')
  })
})
