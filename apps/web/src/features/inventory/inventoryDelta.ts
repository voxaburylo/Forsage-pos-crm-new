import type { InventoryItem } from './InventoryRow'

export function stockDifference(counted: number, expected: number) {
  // Avoid displaying binary rounding noise for litres and metres.
  return Number((counted - expected).toFixed(9))
}

export function inventoryReviewRows(items: InventoryItem[]) {
  return items.map(item => ({
    id: item.id, name: item.product?.name ?? 'Товар', sku: item.product?.sku,
    unit: item.product?.unit ?? 'шт', was: item.expected_stock, now: item.counted_stock,
    delta: stockDifference(item.counted_stock, item.expected_stock),
    price: item.product && item.observed_retail_price != null && item.product.retail_price !== item.observed_retail_price
      ? { card: item.product.retail_price, shelf: item.observed_retail_price } : null,
  })).filter(row => row.delta !== 0 || row.price).sort((a, b) => a.delta - b.delta)
}

export function inventoryChanges(items: InventoryItem[]) {
  return inventoryReviewRows(items).filter(row => row.delta !== 0)
}
