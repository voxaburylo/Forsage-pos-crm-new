import type { LineItem } from './invoiceFormModel'

type PriceLine = Pick<LineItem, 'product_id' | 'retail_price' | 'manual_retail' | 'product_base'>

export function manualInvoicePrice(item: PriceLine, price: number) {
  return { retail_price: price, manual_retail: { product_id: item.product_id ?? null, price } }
}

export function hasManualPrice(item: PriceLine) {
  return item.manual_retail?.product_id === (item.product_id ?? null) && item.manual_retail?.price === item.retail_price
}

/** Зміна закупки, імпорт і масова націнка не перезаписують ручну ціну. */
export function automaticInvoicePrice(item: PriceLine, price: number) {
  return hasManualPrice(item) ? item.retail_price : Math.max(item.product_base?.retail_price ?? 0, item.retail_price, price)
}

export function manualPriceProblem(item: LineItem) {
  if (!hasManualPrice(item)) return null
  if (!Number.isSafeInteger(item.retail_price) || item.retail_price <= 0) return 'Вкажіть ціну продажу більше нуля.'
  if (item.retail_price < item.purchase_price) return 'Продаж нижчий за закупку. Перевірте ціну в рядку.'
  return null
}
