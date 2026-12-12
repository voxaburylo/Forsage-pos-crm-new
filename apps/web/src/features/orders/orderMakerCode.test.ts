import { describe, expect, it } from 'vitest'
import { brandMatches } from './articleQuery'

// 12.12.2026: «FG 713 6103 00» — у рядок іде підшипник FAG, а не дешевша прокладка VICTOR REINZ з тим самим номером.
describe('the maker code in front of the number picks that maker', () => {
  it('FG → FAG, ASH → ASHIKA; other makers do not match', () => {
    expect(brandMatches('FAG', ['FG'])).toBe(true)
    expect(brandMatches('ASHIKA', ['ASH'])).toBe(true)
    expect(brandMatches('VICT_REINZ', ['FG'])).toBe(false)
    expect(brandMatches('FEBI BILSTEIN', ['FG'])).toBe(false)
    expect(brandMatches('SACHS', ['SK'])).toBe(false)
    expect(brandMatches('MANN-FILTER', ['МАН'])).toBe(true)
    expect(brandMatches('масляний', ['МАН'])).toBe(false)
  })
})
