import { expect, it } from 'vitest'
import type { InventoryItem } from './InventoryRow'
import { inventoryChanges, stockDifference } from './inventoryDelta'

it('distinguishes a counted zero from an unchanged row and orders shortages before surpluses', () => {
  const row = (id: string, was: number, now: number) => ({
    id, product_id: id, product: null, counted_stock: now, expected_stock: was,
    price_checked: false, observed_retail_price: null, first_counted_at: null, updated_at: '',
  } satisfies InventoryItem)
  const original = [row('extra', 2, 5), row('equal', 4, 4), row('short', 3, 2), row('empty', 6, 0)]
  expect(inventoryChanges(original).map(item => [item.id, item.delta])).toEqual([['empty', -6], ['short', -1], ['extra', 3]])
  expect(original[0].id).toBe('extra')
})

it('shows readable fractional differences in both directions', () => {
  expect(stockDifference(0.3, 0.1)).toBe(0.2)
  expect(stockDifference(1.12, 1.123)).toBe(-0.003)
  expect(stockDifference(0.1 + 0.2, 0.3)).toBe(0)
})
