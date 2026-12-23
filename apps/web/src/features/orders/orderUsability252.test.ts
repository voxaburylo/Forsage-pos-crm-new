import { describe, expect, it } from 'vitest'
import { unusedSavedCars } from './OrderCarSections'
import { extraCarForCustomer, rowsWithRestored } from './orderFormEdits'
import { orderListScope } from './orderListFilter'
import { inReadyList } from './orderUx'
import { readWebOrderDraft, saveWebOrderDraft, webOrderDraftKey } from './webOrderDraft'

// 23.12.2026, огляд замовлень десятьма агентами («Выправляй все»), пакет 252.
describe('order form: undo, second car', () => {
  it('puts a removed line back where it was, once', () => {
    const rows = [{ local_key: 'a' }, { local_key: 'c' }], removed = { local_key: 'b' }
    const back = rowsWithRestored(rows, removed, 1)
    expect(back.map(row => row.local_key)).toEqual(['a', 'b', 'c'])
    expect(rowsWithRestored(back, removed, 1)).toBe(back)
    expect(rowsWithRestored([], removed, 5)).toEqual([removed])
  })

  it('saves the second car to the customer only when nothing is guessed', () => {
    const car = { key: 'car-2', car: 'Volkswagen Passat s 2008', vin: 'WVWZZZ1KZSW000123' }
    expect(extraCarForCustomer(car, [])).toEqual({ brand: 'Volkswagen', model: 'Passat s', year: 2008, vin: 'WVWZZZ1KZSW000123' })
    expect(extraCarForCustomer(car, [{ vin: 'wvwzzz1kzsw000123' }])).toBeNull()
    expect(extraCarForCustomer({ ...car, vin: 'WVW' }, [])).toBeNull()
    expect(extraCarForCustomer({ ...car, car: 'сіра машина' }, [])).toBeNull()
    expect(extraCarForCustomer({ ...car, car: 'Volkswagen' }, [])).toBeNull()
  })

  it('offers only the saved cars that are not in the order yet', () => {
    const saved = [
      { id: '1', brand: 'Renault', model: 'Megane', year: 2012, vin: 'VF1BZ0B0H12345678' },
      { id: '2', brand: 'Skoda', model: 'Fabia', year: null, vin: null },
      { id: '3', brand: 'Volkswagen', model: 'Golf', year: 2008, vin: 'WVWZZZ1KZSW000123' },
    ]
    const left = unusedSavedCars(saved, { text: 'Renault Megane', vin: 'vf1bz0b0h12345678' }, [{ key: 'c', car: 'Skoda Fabia', vin: '' }])
    expect(left.map(car => car.id)).toEqual(['3'])
  })
})

describe('«До видачі» also has the orders whose goods arrived in part', () => {
  it('keeps the same rule on screen and in the request', () => {
    expect(inReadyList({ status: 'ordered', items: [{ item_status: 'ordered' }, { item_status: 'arrived' }] })).toBe(true)
    expect(inReadyList({ status: 'ordered', items: [{ item_status: 'ordered' }] })).toBe(false)
    expect(inReadyList({ status: 'completed', items: [{ item_status: 'arrived' }] })).toBe(false)
    expect(inReadyList({ status: 'ready' })).toBe(true)
    expect(orderListScope('ready', false, '', 'created_desc', '')).toMatchObject({ with_arrived: '1' })
    expect(orderListScope('active', false, '', 'created_desc', '')).not.toHaveProperty('with_arrived')
  })
})

describe('phone blank is kept on the device', () => {
  const memory = () => { const data = new Map<string, string>(); return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) }, removeItem: (key: string) => { data.delete(key) } } }
  it('comes back within a week, separately for each worker and order, and goes away when sent', () => {
    const storage = memory(), key = webOrderDraftKey('u1')
    saveWebOrderDraft(key, { form: { phone: '0671234567' } }, 1000, storage)
    expect(readWebOrderDraft(key, 2000, storage)).toEqual({ form: { phone: '0671234567' } })
    expect(readWebOrderDraft(webOrderDraftKey('u2'), 2000, storage)).toBeNull()
    expect(readWebOrderDraft(webOrderDraftKey('u1', 'order'), 2000, storage)).toBeNull()
    expect(readWebOrderDraft(key, 1000 + 8 * 86_400_000, storage)).toBeNull()
    saveWebOrderDraft(key, null, 3000, storage)
    expect(readWebOrderDraft(key, 3000, storage)).toBeNull()
  })
})
