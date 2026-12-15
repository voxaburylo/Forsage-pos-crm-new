import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

// 01.12.2026: «Уся картка товару» висіла на «вибраному товарі», якого скан у ревізії не вибирав — на екрані її не було
// (перевірено на копії каси на ширині телефона). Тепер вона в кожному рядку посчитаного товару.
describe('the full product card in a revision row', () => {
  it('every counted row of an active revision has the folded full card; saving it reloads the revision', () => {
    const row = read('./InventoryRow.tsx')
    expect(row).toContain('{product && isActive && canEditPrice && (')
    expect(row).toContain('<InventoryFullCard productId={product.id} onSaved={() => onCardSaved()} onBusy={onCardBusy}')
    const session = read('./ActiveSession.tsx')
    expect(session).toContain("import { InventoryRow, type InventoryItem, type ProductInfo } from './InventoryRow'")
    expect(session).toContain('onCardSaved={() => void load(true)}')
    expect(session.split('\n').length).toBeLessThan(1900)
  })
})
