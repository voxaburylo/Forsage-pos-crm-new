import { describe, expect, it } from 'vitest'
import { groupOrdersByDay, orderDayKey, orderDayLabel, orderDayRange, orderListSortOf, ordersCountLabel, sortGroupsByDay } from './orderListDays'
import { stageActions } from './OrderStageMenu'

// 12.12.2026 (власник: «раздели заказы по дням, добавь сортировку, поиск заказов по дням; активную кнопку “замовлено”»).
describe('orders by day', () => {
  it('the day of an order is the local day; the range of a day goes from its start to the next start', () => {
    const range = orderDayRange('2026-12-11')!
    expect(orderDayKey(range.date_from)).toBe('2026-12-11')
    expect(orderDayKey(new Date(Date.parse(range.date_to) - 1).toISOString())).toBe('2026-12-11')
    expect(orderDayKey(range.date_to)).toBe('2026-12-12')
    expect(orderDayRange('2026-02-30')).toBeNull()
    expect(orderDayRange('вчора')).toBeNull()
    expect(orderDayKey('зламано')).toBe('')
  })

  it('names today, yesterday and other days by the weekday', () => {
    const now = new Date(2026, 11, 12, 13, 0)
    expect(orderDayLabel('2026-12-12', now)).toBe('Сьогодні · 12.12.2026')
    expect(orderDayLabel('2026-12-11', now)).toBe('Вчора · 11.12.2026')
    expect(orderDayLabel('2026-12-10', now)).toBe('Четвер · 10.12.2026')
    expect(orderDayLabel('', now)).toBe('Без дати')
  })

  it('groups neighbouring orders of the same day without changing the order of the list', () => {
    const at = (y: number, m: number, d: number, h: number) => new Date(y, m, d, h).toISOString()
    const orders = [
      { id: 'a', created_at: at(2026, 11, 12, 12) }, { id: 'b', created_at: at(2026, 11, 12, 9) },
      { id: 'c', created_at: at(2026, 11, 11, 18) }, { id: 'd', created_at: at(2026, 11, 10, 8) },
    ]
    expect(groupOrdersByDay(orders).map(group => [group.day, group.orders.map(order => order.id)])).toEqual([
      ['2026-12-12', ['a', 'b']], ['2026-12-11', ['c']], ['2026-12-10', ['d']],
    ])
  })

  it('new orders on top by default; day headings only when the list goes by the day of the order', () => {
    expect(orderListSortOf(undefined)).toBe('created_desc')
    expect(orderListSortOf('updated_desc')).toBe('updated_desc')
    expect(orderListSortOf('щось')).toBe('created_desc')
    expect(sortGroupsByDay('created_asc')).toBe(true)
    expect(sortGroupsByDay('updated_desc')).toBe(false)
    expect([1, 3, 5, 11, 21, 22].map(ordersCountLabel)).toEqual(['1 замовлення', '3 замовлення', '5 замовлень', '11 замовлень', '21 замовлення', '22 замовлення'])
  })

  it('the stage in the row offers only what can be done with this order', () => {
    const order = (items: Array<{ item_status: string; source_type?: string }>, status = 'new') => ({ id: 'o', status, items: items.map((item, i) => ({ id: 'i' + i, ...item })) })
    expect(stageActions(order([{ item_status: 'pending', source_type: 'supplier' }, { item_status: 'ordered', source_type: 'supplier' }])).map(a => a.label))
      .toEqual(['Замовлено постачальнику · 1 поз.', 'Приїхало · 1 поз.'])
    expect(stageActions(order([{ item_status: 'pending', source_type: 'warehouse' }]))).toEqual([])
    expect(stageActions(order([{ item_status: 'pending', source_type: 'supplier' }], 'lead'))).toEqual([])
    expect(stageActions(order([{ item_status: 'ordered', source_type: 'supplier' }], 'completed'))).toEqual([])
  })
})
