import {describe, expect, it} from 'vitest'
import {assertPaidOrderCustomer} from '../paidOrderEdit.js'

describe('paid order editing', () => {
  it.each([{prepayment:1}, {total_paid:1}])('keeps the customer for deposits and payments', paid => {
    const order = {...paid, customer_id:'one'}
    expect(() => assertPaidOrderCustomer(order, null)).toThrow(/прибрати клієнта/)
    expect(() => assertPaidOrderCustomer(order, 'another')).toThrow(/прибрати клієнта/)
    expect(() => assertPaidOrderCustomer(order, 'one')).not.toThrow()
    expect(() => assertPaidOrderCustomer(order)).not.toThrow()
  })
  it('allows correction before payment and first assignment for a guest', () => {
    expect(() => assertPaidOrderCustomer({customer_id:'one', total_paid:0}, 'another')).not.toThrow()
    expect(() => assertPaidOrderCustomer({customer_id:null, prepayment:100}, 'first')).not.toThrow()
  })
})
