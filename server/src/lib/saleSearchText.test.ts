import { expect, it } from 'vitest'
import { saleSearchText } from './saleSearchText.js'

it('drops the # or № shown before a receipt number and leaves other text alone', () => {
  for (const text of ['20261226-0005', '#20261226-0005', ' № 20261226-0005 ']) expect(saleSearchText(text)).toBe('20261226-0005')
  expect(saleSearchText('s-line 12')).toBe('s-line 12')
  expect(saleSearchText('Петро #5')).toBe('Петро #5')
})
