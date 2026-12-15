import { describe, expect, it, vi } from 'vitest'
import type { CustomerOrder, CustomerOrderItem } from '../orders/orderApi'
import { editableDraftLines, noteVehicle } from './QuickDraftPage'

vi.mock('@/components/Layout', () => ({ Layout: () => null }))
vi.mock('@/components/ui', () => ({ Button: () => null }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: vi.fn() }))
vi.mock('../customers/customerApi', () => ({ customerApi: {} }))
vi.mock('../orders/orderApi', () => ({ orderApi: {} }))

const old = {is_draft_note: true, name: 'Фільтр', qty: 1, buy_price: 0, sell_price: 0, item_status: 'pending'} as CustomerOrderItem
const base = {id: 'a', items: [], status: 'lead', source: 'mobile_draft', vehicle_info: {draft_list: []}} as unknown as CustomerOrder

describe('quick note editor', () => {
  it('allows an empty draft without fake lines, VIN or customer', () => {
    expect(editableDraftLines(base)).toEqual([])
    expect(noteVehicle(' ', '  \n ')).toEqual({draft_list: []})
  })

  it('keeps legacy handwritten lines and ignores blank rows only', () => {
    expect(editableDraftLines({...base, status: 'quoted', items: [old], vehicle_info: {vin: 'WDB'}})).toEqual(['Фільтр'])
    expect(noteVehicle('w d b', '  Фільтр \r\n\rМастило \nФільтр\n')).toEqual({vin: 'WDB', draft_list: ['Фільтр', 'Мастило', 'Фільтр']})
  })

  it('never replaces a real item with a note even in a mixed order', () => {
    for (const value of [{product_id:'a'}, {supplier_id:'b'}, {sku:'12'}, {buy_price:1}, {sell_price:1}, {core_deposit_amount:1},
      {expected_date:'2026-10-01'}, {item_status:'ordered'}, {item_status:'arrived'}, {item_type:'service'}, {is_draft_note: false},
      {variants:[{id:'c'}]}, {source_type:'warehouse'}, {photo_data_url:'photo'}, {qty:2}]) {
      const row = {...old, ...value} as CustomerOrderItem
      expect(editableDraftLines({...base, items:[old,row], vehicle_info:null})).toBeNull()
      expect(editableDraftLines({...base, items:[row]})).toBeNull()
    }
  })

  it('never replaces money, car details, a broken list or a closed order', () => {
    for (const value of [{sale_id:'sale'}, {total_paid:100}, {prepayment:10}, {discount_amount:10}, {total_amount:9},
      {status:'new'}, {status:'completed'}, {status:'archived'}, {status:'canceled'}, {vehicle_info:{draft_list:['a',4]}},
      {vehicle_info:{draft_list:['a'],make:'Audi'}}, {vehicle_info:null}]) {
      expect(editableDraftLines({...base, ...value} as CustomerOrder)).toBeNull()
    }
  })

  it('keeps checked descriptions when moved and avoids guessing ambiguous repeats', () => {
    const lines = ['A','B','A']
    const initial = {order:{...base, vehicle_info:{draft_list:lines, draft_checked:[1,2]}}, lines}
    expect(noteVehicle('', 'A\nA\nB', initial)).toEqual({draft_list:['A','A','B'], draft_checked:[1,2]})
    expect(noteVehicle('', 'A\nB', initial)).toEqual({draft_list:['A','B'], draft_checked:[1]})
  })

  it('does not truncate pasted lists', () => {
    const boundary = Array(200).fill('a'.repeat(500))
    expect(noteVehicle('a'.repeat(17), boundary.join('\n')).draft_list).toEqual(boundary)
    expect(() => noteVehicle('', [...boundary, 'b'].join('\n'))).toThrow(/200/)
    expect(() => noteVehicle('', 'a'.repeat(501))).toThrow(/500/)
    expect(() => noteVehicle('x'.repeat(18), '')).toThrow(/VIN/)
  })
})
