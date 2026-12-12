import { describe, expect, it } from 'vitest'
import { orderListDay, orderListSortColumn } from './customerOrdersListOrder.js'

describe('customer orders list — day and sort (12.12.2026)', () => {
  it('sorts by the day of the order or by the last change; unknown values keep the old order', () => {
    expect(orderListSortColumn('created_desc')).toEqual({ column: 'created_at', ascending: false })
    expect(orderListSortColumn('created_asc')).toEqual({ column: 'created_at', ascending: true })
    expect(orderListSortColumn(undefined)).toEqual({ column: 'updated_at', ascending: false })
    expect(orderListSortColumn('id; drop')).toEqual({ column: 'updated_at', ascending: false })
  })

  it('takes only real moments as day limits', () => {
    expect(orderListDay('2026-12-10T22:00:00.000Z', '2026-12-11T22:00:00+00:00')).toEqual({ from: '2026-12-10T22:00:00.000Z', to: '2026-12-11T22:00:00.000Z' })
    expect(orderListDay('вчора', ['x'])).toEqual({ from: null, to: null })
  })
})
