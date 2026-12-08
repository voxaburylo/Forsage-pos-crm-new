import { describe, expect, it } from 'vitest'
import { mergeValues } from '../src/repositories/catalogMergeValues'

// 08.12.2026, слово власника «Більша ціна, сума»: при обʼєднанні дублів ціна продажу — більша з карток,
// кількість — сума залишків, закупка — з картки з останнім рухом складу, де закупка вказана.
const card = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, name: 'Фільтр ' + id, retail_price: 0, purchase_price: 0, qty_on_hand: 0, created_at: '2026-06-01T00:00:00Z', last_moved_at: null as string | null, ...over })

describe('what stays after merging duplicate cards', () => {
  it('the old cheaper card never lowers the price: Mobis 315 stays, not the old 225, even if the old card sold yesterday', () => {
    const fresh = card('mobis', { retail_price: 31500, purchase_price: 21000, qty_on_hand: 1, last_moved_at: '2026-11-01T00:00:00Z' })
    const old = card('old', { retail_price: 22500, purchase_price: 15000, qty_on_hand: 2, last_moved_at: '2026-12-07T00:00:00Z' })
    const result = mergeValues([old, fresh])
    expect(result).toMatchObject({ retail_price: 31500, quantity: 3, purchase_price: 15000 })
    expect(result.price_card.id).toBe('mobis')
    expect(result.cost_card.id).toBe('old')
  })

  it('sums fractional stock exactly, without float dust', () => {
    expect(mergeValues([card('a', { qty_on_hand: 0.1 }), card('b', { qty_on_hand: 0.2 }), card('c', { qty_on_hand: 2.125 })]).quantity).toBe(2.425)
    expect(mergeValues([card('a', { qty_on_hand: 0 }), card('b', { qty_on_hand: 3 })]).quantity).toBe(3)
  })

  it('a tie keeps the main (first) card; an empty price is not a price', () => {
    expect(mergeValues([card('main', { retail_price: 5000 }), card('twin', { retail_price: 5000 })]).price_card.id).toBe('main')
    expect(mergeValues([card('main', { retail_price: 0 }), card('twin', { retail_price: 4200 })]).retail_price).toBe(4200)
  })

  it('the cost comes from the freshest card that has one; with no movement anywhere — the newer card', () => {
    const noCost = card('new', { purchase_price: 0, last_moved_at: '2026-12-08T00:00:00Z' })
    const costed = card('costed', { purchase_price: 11000, last_moved_at: '2026-10-02T00:00:00Z' })
    expect(mergeValues([noCost, costed])).toMatchObject({ purchase_price: 11000 })
    expect(mergeValues([card('older', { purchase_price: 100, created_at: '2026-01-01T00:00:00Z' }), card('newer', { purchase_price: 200, created_at: '2026-05-01T00:00:00Z' })]).purchase_price).toBe(200)
  })

  it('refuses an empty list', () => {
    expect(() => mergeValues([])).toThrow()
  })
})
