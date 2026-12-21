import { expect, it } from 'vitest'
import { fiscalRefundPayment, initialRefundMethod } from './returnPayment'

it.each(['card', 'transfer'] as const)('keeps %s after reducing unpaid debt in an earlier return', bank => {
  const debt = { limit: 10000, balance: 10000, bank_method: bank }
  expect(initialRefundMethod(debt)).toBe('debt_reduction')
  const method = initialRefundMethod({ ...debt, limit: 0, balance: 0 })
  expect(method).toBe('terminal')
  expect(fiscalRefundPayment(method, bank, 10000)).toMatchObject({ cash: 0, [bank === 'card' ? 'card' : 'bank']: 10000, check_total: 10000 })
})
it('preserves cash returns', () => {
  expect(initialRefundMethod({ limit: 0, balance: 0, bank_method: null })).toBe('cash')
  expect(fiscalRefundPayment('cash', null, 1200)).toEqual({ cash: 1200, card: 0, check_total: 1200 })
})
it('a receipt paid by card or transfer defaults to the terminal, not to cash (21.12.2026)', () => {
  expect(initialRefundMethod({ limit: 0, balance: 0, bank_method: null }, 0)).toBe('terminal')
  expect(initialRefundMethod({ limit: 0, balance: 0, bank_method: null }, 5000)).toBe('cash')
  expect(initialRefundMethod({ limit: 0, balance: 0, bank_method: null }, null)).toBe('cash')
  expect(initialRefundMethod({ limit: 3000, balance: 3000, bank_method: null }, 0)).toBe('debt_reduction')
})
