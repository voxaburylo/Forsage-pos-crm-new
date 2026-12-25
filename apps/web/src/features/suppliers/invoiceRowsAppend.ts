import { automaticInvoicePrice, hasManualPrice } from './invoiceManualPrice'
import type { LineItem } from './invoiceFormModel'

/**
 * Додати рядки з файла, буфера чи фото. Рядок із тією самою карткою збільшує кількість лише за тієї самої закупки.
 * 24.12.2026: та сама картка з іншою закупкою мовчки переписувала закупку вже набраного рядка — тепер це окремий рядок
 * (каса два рядки однієї картки приймає). Скільки рядків додано до наявних, форма каже людині: повторний імпорт подвоює.
 */
export function appendInvoiceRows(current: readonly LineItem[], incoming: readonly LineItem[]): { items: LineItem[]; merged: number } {
  const items = [...current]
  let merged = 0
  for (const row of incoming) {
    const index = row.product_id
      ? items.findIndex(item => item.product_id === row.product_id && (row.purchase_price <= 0 || item.purchase_price === row.purchase_price))
      : -1
    if (index < 0) { items.push(row); continue }
    const existing = items[index]
    const qty = existing.qty + row.qty
    merged += 1
    items[index] = {
      ...existing,
      ...row,
      client_key: existing.client_key,
      qty,
      purchase_price: existing.purchase_price,
      retail_price: automaticInvoicePrice(existing, row.retail_price || 0),
      manual_retail: existing.manual_retail,
      product_base: hasManualPrice(existing) ? existing.product_base : row.product_base ?? existing.product_base,
      total: Math.round(qty * existing.purchase_price),
    }
  }
  return { items, merged }
}

/** Набране в пошуку й не знайдене — у новий рядок: штрихкод, артикул або назва. Нічого не вгадуємо, лише не губимо. */
export function draftFromSearch(query: string): Partial<Pick<LineItem, 'barcode' | 'sku' | 'product_name'>> {
  const text = query.trim()
  if (!text) return {}
  if (/^\d{8,14}$/.test(text)) return { barcode: text }
  if (!/\s/.test(text) && /\d/.test(text)) return { sku: text }
  return { product_name: text }
}

/** Код зі сканера, що потрапив у поле кількості: 8–14 цифр поспіль. */
export function looksLikeBarcode(raw: string): boolean {
  return /^\d{8,14}$/.test(raw.trim())
}
