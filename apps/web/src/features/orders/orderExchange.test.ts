import { describe, expect, it } from 'vitest'
import type { CustomerOrder } from './orderApi'
import { itemsByCar } from './orderCars'
import { exchangeOrderParts } from './orderExchange'

// 10.12.2026, огляд після пакета 191: замовлення-обмін ставило всі позиції під «Авто 1», «Авто 2» лишалось порожнім.
const order = {
  vehicle_info: { make: 'Renault', model: 'Megane', vin: 'VF1', cars: [{ key: 'car-2', car: 'VW Golf 2008', vin: 'WVW', item_ids: ['i2', 'i3'] }] },
  items: [
    { id: 'i1', name: 'Фільтр', sku: 'W75', product_id: 'p1', supplier_id: null, source_type: 'warehouse', item_type: 'product', buy_price: 20000, sell_price: 36500, qty: 1, expected_date: null, item_status: 'handed' },
    { id: 'i2', name: 'Колодки', sku: 'GDB1330', product_id: 'p2', supplier_id: 's1', source_type: 'supplier', item_type: 'product', buy_price: 70000, sell_price: 98500, qty: 1, expected_date: null, item_status: 'handed' },
    { id: 'i3', name: 'Свічка', sku: 'BKR6E', product_id: null, supplier_id: null, source_type: 'supplier', item_type: 'product', buy_price: 5000, sell_price: 9500, qty: 4, expected_date: null, item_status: 'handed' },
    { id: 'i4', name: 'Скасована', sku: '', product_id: null, supplier_id: null, source_type: 'supplier', item_type: 'product', buy_price: 0, sell_price: 100, qty: 1, expected_date: null, item_status: 'canceled' },
  ],
} as unknown as CustomerOrder

const ids = () => { let at = 0; return () => 'n' + ++at }

describe('exchange order: lines stay with their cars', () => {
  it('a copy of the whole order keeps each line at its car; canceled lines are not copied', () => {
    const parts = exchangeOrderParts(order, undefined, ids())
    expect(parts.items.map(item => [item.id, item.name])).toEqual([['n1', 'Фільтр'], ['n2', 'Колодки'], ['n3', 'Свічка']])
    expect(parts.vehicle_info).toEqual({ make: 'Renault', model: 'Megane', vin: 'VF1', cars: [{ key: 'car-2', car: 'VW Golf 2008', vin: 'WVW', item_ids: ['n2', 'n3'] }] })
    const groups = itemsByCar(parts.items as Array<{ id: string }>, parts.vehicle_info)
    expect(groups.map(group => [group.number, group.items.map(item => item.id)])).toEqual([[1, ['n1']], [2, ['n2', 'n3']]])
    // Ціни, кількість і товар позиції не змінюються.
    expect(parts.items[1]).toMatchObject({ sku: 'GDB1330', product_id: 'p2', supplier_id: 's1', buy_price: 70000, sell_price: 98500, qty: 1 })
  })

  it('replacements from a return go to the car where the order had the same product; unknown ones — to car 1', () => {
    const parts = exchangeOrderParts(order, [
      { name: 'Колодки', product_id: 'p2', qty: 1, sell_price: 98500 },
      { name: 'Інший товар', product_id: 'p9', qty: 1, sell_price: 100 },
      { name: 'Без картки', qty: 1, sell_price: 100 },
    ], ids())
    expect(parts.items.map(item => item.id)).toEqual(['n1', 'n2', 'n3'])
    expect(parts.vehicle_info).toMatchObject({ cars: [{ key: 'car-2', item_ids: ['n1'] }] })
  })

  it('the same product under both cars: each replacement goes to its own car', () => {
    const twin = {
      vehicle_info: { make: 'Renault', cars: [{ key: 'car-2', car: 'VW Golf', item_ids: ['b'] }] },
      items: [
        { id: 'a', name: 'Свічка', product_id: 'p1', qty: 4, sell_price: 9500, item_status: 'handed' },
        { id: 'b', name: 'Свічка', product_id: 'p1', qty: 4, sell_price: 9500, item_status: 'handed' },
      ],
    } as unknown as CustomerOrder
    const line = { name: 'Свічка', product_id: 'p1', qty: 4, sell_price: 9500 }
    const parts = exchangeOrderParts(twin, [line, line, line], ids())
    const groups = itemsByCar(parts.items as Array<{ id: string }>, parts.vehicle_info)
    // Перша — при авто 1, друга — при авто 2, зайва третя — при останньому збігу (авто 2).
    expect(groups.map(group => [group.number, group.items.map(item => item.id)])).toEqual([[1, ['n1']], [2, ['n2', 'n3']]])
  })

  it('an order of one car: the car is kept as it was', () => {
    const single = { ...order, vehicle_info: { make: 'Renault', vin: 'VF1' } } as unknown as CustomerOrder
    expect(exchangeOrderParts(single, undefined, ids()).vehicle_info).toEqual({ make: 'Renault', vin: 'VF1' })
    expect(exchangeOrderParts({ ...single, vehicle_info: null } as unknown as CustomerOrder, undefined, ids()).vehicle_info).toBeNull()
  })

  it('createExchange uses these parts', async () => {
    const { readFileSync } = await import('node:fs')
    const api = readFileSync(new URL('./orderApi.ts', import.meta.url), 'utf8')
    expect(api).toContain('const { items, vehicle_info } = exchangeOrderParts(sourceOrder, replacementItems)')
  })
})
