import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { freshestCard, freshestPricedCard, freshnessLabel } from '../src/repositories/catalogMergeFreshness'

// 03.12.2026, власник: «обʼєднані задвоєння товарів — ціну беремо з більш свіжої, кількість також;
// усе інше потім перевіримо інвентаризацією».
describe('which duplicate card is the fresher one', () => {
  const card = (id: string, over: Record<string, unknown> = {}) => ({ id, created_at: '2026-06-01T00:00:00Z', last_moved_at: null as string | null, retail_price: 1000, ...over })

  it('the last stock movement decides; a card that moved beats one that never did', () => {
    expect(freshestCard([card('main', { last_moved_at: '2026-11-01T10:00:00Z' }), card('dup', { last_moved_at: '2026-12-02T09:00:00Z' })]).id).toBe('dup')
    expect(freshestCard([card('main', { last_moved_at: '2026-12-02T09:00:00Z' }), card('dup', { last_moved_at: '2026-11-01T10:00:00Z', created_at: '2026-12-01T00:00:00Z' })]).id).toBe('main')
    expect(freshestCard([card('main', { last_moved_at: '2025-01-01T00:00:00Z' }), card('dup', { created_at: '2026-12-01T00:00:00Z' })]).id).toBe('main')
  })

  it('without any movement the newer card wins; a full tie keeps the main (first) card', () => {
    // Регресія: дві картки без руху давали NaN у різниці дат, і новіша картка ніколи не вигравала.
    expect(freshestCard([card('main', { created_at: '2026-01-01T00:00:00Z' }), card('dup', { created_at: '2026-05-01T00:00:00Z' })]).id).toBe('dup')
    expect(freshestCard([card('main'), card('dup')]).id).toBe('main')
    expect(freshestCard([card('main', { created_at: null }), card('dup', { created_at: 'not a date' })]).id).toBe('main')
    expect(() => freshestCard([])).toThrow()
  })

  it('a zero price is not a price: the price comes from the freshest card that has one', () => {
    const cards = [card('old', { retail_price: 15000, last_moved_at: '2026-10-01T00:00:00Z' }), card('new', { retail_price: 0, last_moved_at: '2026-12-01T00:00:00Z' })]
    expect(freshestCard(cards).id).toBe('new')
    expect(freshestPricedCard(cards).id).toBe('old')
    expect(freshestPricedCard([card('a', { retail_price: 0 }), card('b', { retail_price: 0, created_at: '2026-07-01T00:00:00Z' })]).id).toBe('b')
  })

  it('says the date for a person', () => {
    expect(freshnessLabel(card('a', { last_moved_at: '2026-12-02T09:00:00' }))).toBe('останній рух 02.12.2026')
    expect(freshnessLabel(card('a'))).toBe('руху на складі не було')
  })

  // 08.12.2026 (власник «Більша ціна, сума»): правило злиття живе в одному місці — mergeValues; кожен шлях бере його.
  it('every merge path uses the same rule from mergeValues, none counts price or stock on its own', () => {
    const read = (file: string) => readFileSync(path.join(__dirname, '../src/repositories', file), 'utf8')
    expect(read('catalogCleanupRepository.ts')).toContain('mergeValues(dated)')
    expect(read('catalogCleanupRepository.ts')).not.toContain('reduce(addStockQuantity')
    expect(read('catalogAutoMerge.ts')).toContain('mergeValues(ordered)')
    expect(read('catalogAutoMerge.ts')).not.toMatch(/Math\.max\(\.\.\.cards\.map\(card => Number\(card\.retail_price\)/)
    expect(read('catalogTidyRepository.ts')).not.toMatch(/Math\.max\(\.\.\.preview\.products/)
  })
})
