import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { needsPickupCellOnly, pickingButtonText } from './pickingRowState'

// 06.12.2026, огляд зручності: зібране 2 з 2 замовлення без комірки показувало «Продовжити збірку».
describe('picking queue row', () => {
  it('a fully picked order without a cell asks only for the cell', () => {
    const picked = { pickup_cell: null, items: [{ item_status: 'arrived' }, { item_status: 'handed' }, { item_status: 'canceled' }] }
    expect(needsPickupCellOnly(picked)).toBe(true)
    expect(pickingButtonText(picked, 2)).toBe('Вказати комірку')
  })

  it('keeps the old words while something is left to pick', () => {
    const half = { pickup_cell: '', items: [{ item_status: 'arrived' }, { item_status: 'pending' }] }
    expect(needsPickupCellOnly(half)).toBe(false)
    expect(pickingButtonText(half, 1)).toBe('Продовжити збірку')
    expect(pickingButtonText({ items: [{ item_status: 'pending' }] }, 0)).toBe('Почати збірку')
    // Комірку вказано або позицій немає — не «вкажіть комірку».
    expect(needsPickupCellOnly({ pickup_cell: 'A1', items: [{ item_status: 'arrived' }] })).toBe(false)
    expect(needsPickupCellOnly({ items: [{ item_status: 'canceled' }] })).toBe(false)
  })

  it('the queue uses it', () => {
    const page = readFileSync(new URL('./WarehousePicking.tsx', import.meta.url), 'utf8')
    expect(page).toContain('pickingButtonText(order, pickedCount)')
    expect(page).toContain('Зібрано — вкажіть комірку')
  })
})
