import { describe, expect, it } from 'vitest'
import { visibleSku } from './visibleSku'

describe('visibleSku', () => {
  it('hides the program-made AUTO- codes', () => {
    expect(visibleSku('AUTO-4D742CA4025E452F9FC5134B084C43C2')).toBe('')
    expect(visibleSku('auto-028175-89')).toBe('')
  })
  it('keeps real articles, including ones with letters, spaces and dashes', () => {
    expect(visibleSku('W79')).toBe('W79')
    expect(visibleSku(' OC 90 ')).toBe('OC 90')
    expect(visibleSku('FG-71-36103-00')).toBe('FG-71-36103-00')
    expect(visibleSku('AUTOMAT-1')).toBe('AUTOMAT-1')
  })
  it('treats empty values as no article', () => {
    expect(visibleSku(null)).toBe('')
    expect(visibleSku(undefined)).toBe('')
  })
})
