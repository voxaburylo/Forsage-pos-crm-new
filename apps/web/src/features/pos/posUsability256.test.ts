import { expect, it } from 'vitest'
import { PAY_LABEL, saleDoneText, splitAmounts } from './paymentNames'
import { scanRoute } from './posScanGate'
import { refundMethods } from './returnPayment'
import { scannedReturnQuantity } from './returnQuantity'

const plain = (text: string) => text.replace(/\u00a0|\u202f/g, ' ')

it('mixed payment: cash plus transfer or terminal always gives the whole receipt', () => {
  expect(splitAmounts(50_000, 20_000, 'transfer')).toEqual({ cash_amount: 20_000, card_amount: 0, transfer_amount: 30_000 })
  expect(splitAmounts(50_000, 20_000, 'card')).toEqual({ cash_amount: 20_000, card_amount: 30_000, transfer_amount: 0 })
  expect(splitAmounts(50_001, 1, 'transfer').transfer_amount).toBe(50_000)
})
it('one name for each payment method', () => {
  expect(PAY_LABEL).toEqual({ cash: 'Готівка', card: 'Термінал', transfer: 'Переказ', debt: 'Борг', mixed: 'Змішана' })
})
it('after the sale the cashier sees the sum, the method and the change', () => {
  const cash = plain(saleDoneText({ number: '20261226-0001', total: 17_000, method: 'cash', change: 3_000 }))
  expect(cash).toMatch(/170.*готівка.*решта.*30.*чек #20261226-0001/)
  const mixed = plain(saleDoneText({ number: '2', total: 50_000, method: 'mixed', split: splitAmounts(50_000, 20_000, 'transfer') }))
  expect(mixed).toMatch(/500.*готівка.*200.*переказ.*300/)
  expect(mixed).not.toContain('решта')
})
it('a scan never silently lands behind an open window or disappears during payment', () => {
  expect(scanRoute({ payOpen: false, finderOpen: false, windowOpen: false })).toBe('receipt')
  expect(scanRoute({ payOpen: true, finderOpen: false, windowOpen: true })).toBe('blocked')
  expect(scanRoute({ payOpen: false, finderOpen: true, windowOpen: true })).toBe('finder')
  expect(scanRoute({ payOpen: false, finderOpen: false, windowOpen: true })).toBe('customer')
})
it('the return form offers only what the till will accept', () => {
  expect(refundMethods({ offset: 5_000, hasCustomer: true, total: 5_000 })).toEqual(['debt_reduction'])
  expect(refundMethods({ offset: 0, hasCustomer: false, cashLeft: 0, total: 5_000 })).toEqual(['terminal'])
  expect(refundMethods({ offset: 0, hasCustomer: false, cashLeft: null, total: 5_000 })).toEqual(['cash', 'terminal'])
  expect(refundMethods({ offset: 0, hasCustomer: true, cashLeft: 3_000, total: 5_000 })).toEqual(['terminal', 'debt_reduction', 'credit'])
  expect(refundMethods({ offset: 0, hasCustomer: true, cashLeft: 5_000, total: 5_000 })).toEqual(['cash', 'terminal', 'debt_reduction', 'credit'])
  expect(refundMethods({ offset: 0, bank: 'transfer', hasCustomer: true, total: 5_000 })).toEqual(['terminal', 'credit'])
})
it('scanning a returned item adds one, but not more than is left on the receipt', () => {
  expect(scannedReturnQuantity(0, 3)).toBe(1)
  expect(scannedReturnQuantity('2', 3)).toBe(3)
  expect(scannedReturnQuantity('3', 3)).toBe(3)
  expect(scannedReturnQuantity('', 0.5)).toBe(0.5)
})
