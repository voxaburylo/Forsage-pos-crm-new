import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { checkTillOrder, tillOrderToCreate } from '@/features/tillCommands/tillOrderModel'
import { itemsByCar } from './orderCars'
import { webOrderCarNo, WebOrderRowCarSelect, webOrderRowsByCar, webOrderWithCarNotes, type WebOrderCar } from './WebOrderCars'

// 10.12.2026, огляд після пакета 191: у простому бланку з телефона (коли головний ПК не на зв'язку) було лише одне авто.
const cars: WebOrderCar[] = [{ key: 7, vin: 'wvwzzz1kz8w000123', car: 'VW Golf 2008' }, { key: 9, vin: '', car: 'Skoda Octavia' }]
const rows = [
  { key: 1, name: 'Фільтр' },
  { key: 2, name: 'Колодки', car: 7 },
  { key: 3, name: 'Свічка', car: 7 },
  { key: 4, name: 'Масло', car: 9 },
  { key: 5, name: 'Лампа', car: 42 },
]

describe('the simple phone form: several cars', () => {
  it('lines are grouped by car; a line of a removed car goes to car 1', () => {
    expect(webOrderRowsByCar(rows, cars).map(group => [group.number, group.car?.key ?? null, group.rows.map(row => row.key)]))
      .toEqual([[1, null, [1, 5]], [2, 7, [2, 3]], [3, 9, [4]]])
    expect(webOrderRowsByCar(rows, []).map(group => group.rows.length)).toEqual([5])
    expect([undefined, 7, 9, 42].map(key => webOrderCarNo(cars, key))).toEqual([undefined, 2, 3, undefined])
  })

  it('the till order carries the cars and the car of each line; the till puts every line at its car', () => {
    const checked = webOrderWithCarNotes(checkTillOrder({
      customer_phone: '0671234567', car_make: 'Renault', car_model: 'Megane', vin: 'VF1BZ0B0H12345678', comment: 'Подзвонити ввечері',
      cars: cars.map(car => ({ vin: car.vin, car: car.car })),
      items: [
        { name: 'Фільтр', qty: 1, sell_price: 36500, buy_price: 20000 },
        { name: 'Колодки', qty: 1, sell_price: 98500, buy_price: 70000, car_no: 2 },
        { name: 'Масло', qty: 1, sell_price: 50000, buy_price: 40000, car_no: 3 },
      ],
    }))
    expect(checked.cars).toEqual([{ vin: 'WVWZZZ1KZ8W000123', car: 'VW Golf 2008' }, { vin: null, car: 'Skoda Octavia' }])
    expect(checked.items.map(item => item.car_no)).toEqual([undefined, 2, 3])
    // Для каси старої збірки — рядки про авто в примітці; нова каса їх прибирає.
    expect(checked.comment).toBe('Подзвонити ввечері\nАвто 2: VW Golf 2008 · VIN WVWZZZ1KZ8W000123\nАвто 3: Skoda Octavia')
    let at = 0
    const created = tillOrderToCreate(checked, null, 'op-1', new Map(), () => 'id' + ++at)
    expect(created.comment).toBe('Оформлено у вебі\nПодзвонити ввечері')
    expect(created.items.map(item => item.id)).toEqual(['id1', 'id2', 'id3'])
    expect(created.vehicle_info).toEqual({
      make: 'Renault', model: 'Megane', year: undefined, vin: 'VF1BZ0B0H12345678',
      cars: [{ key: 'id4', vin: 'WVWZZZ1KZ8W000123', car: 'VW Golf 2008', item_ids: ['id2'] }, { key: 'id5', car: 'Skoda Octavia', item_ids: ['id3'] }],
    })
    const groups = itemsByCar(created.items as Array<{ id: string }>, created.vehicle_info)
    expect(groups.map(group => [group.number, group.items.map(item => item.id)])).toEqual([[1, ['id1']], [2, ['id2']], [3, ['id3']]])
  })

  it('wrong cars are refused with the car number; an order of one car is as before', () => {
    const base = { customer_phone: '0671234567', items: [{ name: 'Фільтр', qty: 1, sell_price: 100, buy_price: 50 }] }
    expect(() => checkTillOrder({ ...base, cars: [{ vin: 'WVW123', car: '' }] })).toThrow('Авто 2: перевірте VIN')
    expect(() => checkTillOrder({ ...base, cars: [{ vin: '', car: ' ' }] })).toThrow('Авто 2: вкажіть VIN або марку й модель.')
    expect(() => checkTillOrder({ ...base, items: [{ ...base.items[0], car_no: 2 }] })).toThrow('авто позиції вказано неправильно')
    expect(() => checkTillOrder({ ...base, cars: Array.from({ length: 6 }, () => ({ car: 'Golf' })) })).toThrow('Забагато авто')
    const single = checkTillOrder(base)
    expect(single.cars).toBeUndefined()
    expect(webOrderWithCarNotes(single)).toBe(single)
    const created = tillOrderToCreate(single, null, 'op-1')
    expect(created.vehicle_info).not.toHaveProperty('cars')
    expect(created.items[0]).not.toHaveProperty('id')
    expect(() => webOrderWithCarNotes({ ...single, comment: 'x'.repeat(990), cars: [{ vin: null, car: 'VW Golf 2008' }] })).toThrow('Коментар задовгий')
  })

  it('the choice of car in a line appears only with several cars', () => {
    const main = { vin: 'VF1', car: 'Renault Megane' }
    expect(renderToStaticMarkup(<WebOrderRowCarSelect cars={[]} mainCar={main} index={0} busy={false} onChange={() => undefined} />)).toBe('')
    const html = renderToStaticMarkup(<WebOrderRowCarSelect cars={cars} mainCar={main} value={9} index={1} busy={false} onChange={() => undefined} />)
    expect(html).toContain('aria-label="Авто позиції 2"')
    expect(html).toContain('<option value="">Авто 1: Renault Megane</option>')
    expect(html).toContain('<option value="9" selected="">Авто 3: Skoda Octavia</option>')
  })

  it('wiring: «Ще додати авто» only for a new order; cars go with the order', () => {
    const page = readFileSync(new URL('./WebOrderFormPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('{!appendTo && (')
    expect(page).toContain('Ще додати авто')
    expect(page).toContain('webOrderFromForm(form, rows, author, cars)')
  })
})
