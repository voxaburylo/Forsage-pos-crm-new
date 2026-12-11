import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { receiptPaidState } from './orderReceiptState'

// 11.12.2026 (помилка 6): скасоване неоплачене замовлення друкувалось із «ОПЛАЧЕНО ПОВНІСТЮ».
describe('order receipt: the note under the total', () => {
  it('a canceled order is never "paid in full"', () => {
    expect(receiptPaidState({ status: 'canceled', total_amount: 50000, total_paid: 0 })).toBe('canceled')
    expect(receiptPaidState({ status: 'canceled', total_amount: 50000, total_paid: 50000 })).toBe('canceled')
  })

  it('paid in full — only when money was really taken for the whole sum', () => {
    expect(receiptPaidState({ status: 'ready', total_amount: 50000, total_paid: 50000 })).toBe('paid')
    expect(receiptPaidState({ status: 'ready', total_amount: 50000, discount_amount: 5000, prepayment: 45000 })).toBe('paid')
    expect(receiptPaidState({ status: 'ready', total_amount: 50000, total_paid: 20000 })).toBe('due')
    expect(receiptPaidState({ status: 'new', total_amount: 50000 })).toBe('due')
  })

  it('an order without prices and payments carries no note', () => {
    expect(receiptPaidState({ status: 'lead', total_amount: 0 })).toBe('none')
  })

  it('the receipt uses the rule and prints the deposit of a line', () => {
    const source = readFileSync(new URL('./OrderReceiptPrint.tsx', import.meta.url), 'utf8')
    expect(source).toContain('receiptPaidState(order)')
    expect(source).toContain('orderLineAmounts(item.sell_price, item.qty, item.core_deposit_amount)')
    expect(source).not.toContain('isFullyPaid')
  })
})
