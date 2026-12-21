import { describe, expect, it } from 'vitest'
import { storedReasonOf, writeoffNoteText, writeoffPayload, writeoffPurposeOf, writeoffPurposesFor } from './writeoffPurpose'

describe('writeoff purposes', () => {
  it('stores the new purposes as «other» with a prefix, the old ones as they were', () => {
    expect(writeoffPayload('tire', '')).toEqual({ reason: 'other', notes: 'На шиномонтаж' })
    expect(writeoffPayload('shop', ' миття підлоги ')).toEqual({ reason: 'other', notes: 'На магазин: миття підлоги' })
    expect(writeoffPayload('damage', 'розбита банка')).toEqual({ reason: 'damage', notes: 'розбита банка' })
    expect(writeoffPayload('other', '  ')).toEqual({ reason: 'other', notes: null })
  })

  it('reads real notes from the till database back as the new purposes', () => {
    expect(writeoffPurposeOf({ reason: 'other', notes: 'Для потреб магазину — Власник: вова взял' })).toBe('staff')
    expect(writeoffPurposeOf({ reason: 'other', notes: 'На шиномонтаж: 2 шт' })).toBe('tire')
    expect(writeoffPurposeOf({ reason: 'other', notes: 'на магазин' })).toBe('shop')
    // старі нотатки без позначки лишаються «Інше» — їх не вгадуємо
    expect(writeoffPurposeOf({ reason: 'other', notes: 'шиномонтаж' })).toBe('other')
    expect(writeoffPurposeOf({ reason: 'damage', notes: 'На магазин' })).toBe('damage')
  })

  it('shows the note without repeating the purpose', () => {
    expect(writeoffNoteText({ reason: 'other', notes: 'Для потреб магазину — Власник: вова взял' })).toBe('Власник: вова взял')
    expect(writeoffNoteText({ reason: 'other', notes: 'На шиномонтаж' })).toBe('')
    expect(writeoffNoteText({ reason: 'loss', notes: 'не знайшли' })).toBe('не знайшли')
  })

  it('filters the new purposes through «other» in the database', () => {
    expect(storedReasonOf('tire')).toBe('other')
    expect(storedReasonOf('staff')).toBe('other')
    expect(storedReasonOf('expiry')).toBe('expiry')
  })
})

describe('«Взяв працівник» only for roles the till lets record it (21.12.2026)', () => {
  it.each(['owner', 'admin', 'manager', 'cashier'])('%s sees every reason', role => {
    expect(writeoffPurposesFor(role)).toContain('staff')
  })
  it('a storekeeper does not see «Взяв працівник», the rest stays', () => {
    expect(writeoffPurposesFor('storekeeper')).not.toContain('staff')
    expect(writeoffPurposesFor('storekeeper')).toEqual(['damage', 'expiry', 'loss', 'tire', 'shop', 'audit', 'other'])
  })

  it('a note starting with «На магазині» stays «Інше» with its text whole (QA А5)', () => {
    const act = { reason: 'other' as const, notes: 'На магазині розбили лампу' }
    expect(writeoffPurposeOf(act)).toBe('other')
    expect(writeoffNoteText(act)).toBe('На магазині розбили лампу')
    expect(writeoffPurposeOf({ reason: 'other', notes: 'На магазин: лампа' })).toBe('shop')
    expect(writeoffPurposeOf({ reason: 'other', notes: 'На магазин' })).toBe('shop')
  })
})
