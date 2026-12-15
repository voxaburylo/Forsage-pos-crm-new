import { expect, it } from 'vitest'
import { invoicePaymentPlan, invalidInvoicePrice } from './invoiceMoney'

it.each(['1e2', '0.009', '24.999', '12 грн', '-1'])('keeps invalid prices and payments from being rounded or posted %s', v => {
  expect(invalidInvoicePrice(v)).toBe(true)
  expect(invoicePaymentPlan(10000, false, v, 'cashbox', '').error).toBeTruthy()
  expect(invoicePaymentPlan(10000, true, '', 'split_cashbox_owner', v).error).toBeTruthy()
})
it('keeps full payment and split in sync with the final amount', () => {
  const plan = invoicePaymentPlan(12345, true, '99', 'split_cashbox_owner', '100,02')
  expect(plan.parts.map(p => p.amount)).toEqual([10002, 2343])
  expect(plan.owner).toBe(2343)
  expect(invoicePaymentPlan(12345, false, '', 'cashbox', '')).toMatchObject({error:'', parts:[]})
  expect(invoicePaymentPlan(12000, false, '120.01', 'cashbox', '').error).toBeTruthy()
  expect(invoicePaymentPlan(12000, false, '30', 'split_cashbox_owner', '31').error).toBeTruthy()
})
