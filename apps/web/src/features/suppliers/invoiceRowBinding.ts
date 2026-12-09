import { hasManualPrice } from './invoiceManualPrice'
import type { Product } from '@/types/product'
import type { LineItem } from './invoiceFormModel'
import { invoiceProductBase, normalizeInvoiceUnit } from './invoiceFormModel'

/**
 * Привʼязати рядок накладної до наявної картки. Винесено з InvoiceFormPage.tsx 03.12.2026 (правило власника про великі
 * файли): тепер цю ж привʼязку робить і кнопка «Це той самий товар» у червоному рядку (InvoiceRowConflict.tsx).
 * Ціна з накладної не знижує ціну наявної картки (25.11.2026); знизити — лише вручну в рядку.
 */
export function bindProductToRow(item: LineItem, product: Product): LineItem {
  const purchase = item.ai_review || item.purchase_price > 0 ? item.purchase_price : product.purchase_price
  const keep = item.product_id === product.id && hasManualPrice(item)
  const retail = keep ? item.retail_price : Math.max(item.retail_price > 0 ? item.retail_price : 0, product.retail_price ?? 0)
  return {
    ...item,
    product_id: product.id,
    product_base: keep ? item.product_base ?? invoiceProductBase(product) : invoiceProductBase(product),
    manual_retail: keep ? item.manual_retail : undefined,
    ai_category_name: undefined,
    ai_review: item.ai_review ? { ...item.ai_review, choice: product.id } : undefined,
    is_new: false,
    sku: product.sku,
    barcode: product.barcode || item.barcode || '',
    product_name: product.name || item.product_name,
    category_id: item.product_id === product.id ? item.category_id ?? null : product.category_id ?? item.category_id ?? null,
    storage_bin: product.storage_bin ?? item.storage_bin ?? null,
    photo_url: product.photo_url ?? item.photo_url ?? null,
    unit: item.ai_review ? item.unit : normalizeInvoiceUnit(product.unit || item.unit),
    purchase_price: purchase,
    retail_price: retail,
    total: Math.round(item.qty * purchase),
  }
}
