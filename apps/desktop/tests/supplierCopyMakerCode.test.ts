import { describe, expect, it } from 'vitest'
import { brandMatches } from '../src/supplierCopy/articleQuery'

// 12.12.2026, власник: «FG 713 6103 00 — підшипники, а підтягує прокладки». Копія прайсів на головному ПК — те саме правило.
describe('maker code in the price copy search', () => {
  it('FG → FAG, ASH → ASHIKA; the Victor Reinz gasket with the same number does not match', () => {
    expect(brandMatches('FAG', ['FG'])).toBe(true)
    expect(brandMatches('ASHIKA', ['ASH'])).toBe(true)
    expect(brandMatches('VICT_REINZ', ['FG'])).toBe(false)
    expect(brandMatches('масляний', ['МАН'])).toBe(false)
    expect(brandMatches('MANN-FILTER', ['МАН'])).toBe(true)
  })
})
