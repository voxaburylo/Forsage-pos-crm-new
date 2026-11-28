import { describe, expect, it } from 'vitest'
import { draftAge, draftConvertPath, draftSourceLabel } from './draftAge'

// 28.11.2026 (план замовлень, пакет 6): чернетки — одна черга з віком і джерелом; забуті (від 3 днів) підсвічуються.
describe('draft card helpers', () => {
  const now = new Date(2026, 10, 28, 19, 0)
  it('says how long a draft waits, highlighting from three days', () => {
    expect(draftAge(new Date(2026, 10, 28, 8, 0).toISOString(), now)).toEqual({ label: 'сьогодні', stale: false })
    expect(draftAge(new Date(2026, 10, 27, 23, 0).toISOString(), now)).toEqual({ label: 'вчора', stale: false })
    expect(draftAge(new Date(2026, 10, 25, 12, 0).toISOString(), now)).toEqual({ label: '3 дні тому', stale: true })
    expect(draftAge(new Date(2026, 10, 7, 12, 0).toISOString(), now)?.label).toBe('21 день тому')
    expect(draftAge(new Date(2026, 10, 17, 12, 0).toISOString(), now)?.label).toBe('11 днів тому')
    expect(draftAge('not a date', now)).toBeNull()
  })
  it('names where the draft came from', () => {
    expect(draftSourceLabel({ source: 'site' })).toBe('Сайт')
    expect(draftSourceLabel({ source: 'walk_in', items: [{ is_draft_note: true }] })).toBe('Записка')
    expect(draftSourceLabel({ source: 'telegram_bot' })).toBe('Чат-бот')
    expect(draftSourceLabel({ source: null })).toBe('Бланк')
  })
  it('a handwritten note opens a new form; any other draft opens itself', () => {
    expect(draftConvertPath({ id: 'o-1', items: [{ is_draft_note: true }] })).toBe('/orders/new?draftId=o-1')
    expect(draftConvertPath({ id: 'o-2', items: [] })).toBe('/orders/o-2/edit')
  })
})
