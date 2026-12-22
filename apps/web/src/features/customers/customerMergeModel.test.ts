import { describe, expect, it } from 'vitest'
import { mergeSummary } from './customerMergeModel'

describe('customer merge confirmation', () => {
  it('names only the balances that will really move', () => {
    const lines = mergeSummary({ id: 'd', full_name: 'Іван', phone: null, debt_balance: 30000, deposit_balance: 0, bonus_balance: 1550 })
    expect(lines.some(line => line.startsWith('Борг 300'))).toBe(true)
    expect(lines.some(line => line.startsWith('Бонуси 15'))).toBe(true)
    expect(lines.some(line => line.startsWith('Кошти'))).toBe(false)
    expect(lines[0]).toContain('Чеки, замовлення')
    expect(lines.at(-1)).toContain('лишаються від основної')
  })
  it('a card without balances still explains what moves', () => {
    expect(mergeSummary({ id: 'd', full_name: null, phone: '380501112233' })).toHaveLength(2)
  })
})
