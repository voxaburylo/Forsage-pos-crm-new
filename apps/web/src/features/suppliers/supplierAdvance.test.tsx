import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { advanceSplit } from './supplierAdvance'
import { InvoicePaymentCard } from './InvoicePaymentCard'
import { InvoiceSubmitBar } from './InvoiceSubmitBar'
import { invoicePaymentPlan } from './invoiceMoney'

it('the advance pays first, only up to the invoice, and can be switched off', () => {
  expect(advanceSplit(160000, 200000, true)).toEqual({ used: 160000, payable: 0, left: 40000 })
  expect(advanceSplit(300000, 200000, true)).toEqual({ used: 200000, payable: 100000, left: 0 })
  expect(advanceSplit(160000, 200000, false)).toEqual({ used: 0, payable: 160000, left: 200000 })
  expect(advanceSplit(0, 200000, true)).toEqual({ used: 0, payable: 0, left: 200000 })
})
const card = (total: number, available: number, enabled = true) => {
  const split = advanceSplit(total, available, enabled)
  return renderToStaticMarkup(<InvoicePaymentCard total={split.payable} preview={invoicePaymentPlan(split.payable, false, '', 'cashbox', '')} onChange={() => {}}
    advance={{ ...split, enabled, failed: false, onToggle: () => {} }}
    value={{ paidAmount: '', payFullNow: false, cashboxPaidAmount: '', paymentMethod: 'cash', fundSource: 'cashbox' }} />).replaceAll('\u00a0', ' ')
}
it('the form shows the advance, what is left of it and the remaining debt', () => {
  expect(card(160000, 200000)).toContain('Зарахувати аванс постачальника')
  expect(card(160000, 200000)).toContain('Оплачено повністю')
  expect(card(160000, 200000)).toContain('залишиться')
  expect(card(300000, 200000)).toContain('Залишок боргу')
  expect(card(160000, 0)).not.toContain('аванс')
})
it('the bottom bar names the advance and hides a zero debt', () => {
  const bar = renderToStaticMarkup(<InvoiceSubmitBar total={160000} advance={160000} debt={0}>x</InvoiceSubmitBar>)
  expect(bar).toContain('з авансу'); expect(bar).not.toContain('у борг')
})
