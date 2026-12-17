import { describe, expect, it } from 'vitest'
import { listCapNote, listCount } from './controlListCap'

describe('control list cap', () => {
  it('shows 300+ only when the list hit the limit', () => {
    expect(listCount(300)).toBe('300+')
    expect(listCount(60)).toBe('60')
    expect(listCount(0)).toBe('0')
  })
  it('explains a cut list and says nothing for a short one', () => {
    expect(listCapNote(300)).toContain('перші 300')
    expect(listCapNote(12)).toBe('')
  })
})
