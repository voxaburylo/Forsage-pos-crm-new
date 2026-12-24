import type { InvoiceFundSource, InvoicePaymentMethod, InvoicePaymentSource } from './invoiceFormModel'

type Source = InvoiceFundSource | InvoicePaymentSource
const usesCashbox = (source: Source) => source === 'cashbox' || source === 'split_cashbox_owner'

/** Changing the method must not leave a hidden cash withdrawal selected. */
export function sourceForPaymentMethod<S extends Source>(method: InvoicePaymentMethod, source: S): S | 'bank_account' | 'business_card' {
  if (method !== 'cash' && usesCashbox(source)) return method === 'card' ? 'business_card' : 'bank_account'
  return source
}

/** Choosing cashbox explicitly means actual cash, including a split payment. */
export function methodForPaymentSource(source: Source, method: InvoicePaymentMethod): InvoicePaymentMethod {
  if (source === 'supplier_advance') return 'transfer' // грошей не беруть, аванс уже заплачено
  return usesCashbox(source) ? 'cash' : method
}
