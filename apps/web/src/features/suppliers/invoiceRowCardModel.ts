import { kopecksToHryvnia, type Product, type ProductFormData } from '@/types/product'
import type { LineItem } from './invoiceFormModel'

/**
 * 03.12.2026, слово власника: «картка товару має бути не тільки в інвентаризації, а й у поступленні товарів — там, де я вписую
 * крос-номери, характеристики, типи, колір, акумулятори, лампочки і так далі».
 *
 * У рядку накладної відкривається та сама повна картка, що в «Товарах» і в ревізії. Наявний товар — його картка.
 * Новий — картку можна створити одразу: усе, що вже вписано в рядок, підставляється; кількість 0 — її додасть сама накладна,
 * коли її проведуть (інакше товар порахувався б двічі).
 */
export const rowHasCard = (item: Pick<LineItem, 'product_id' | 'is_new'>) => Boolean(item.product_id) && !item.is_new

const UNITS: readonly string[] = ['шт', 'кг', 'л', 'м', 'компл']

/** Поля нової картки з рядка: вписане не набирати вдруге. */
export function cardInitialFromRow(item: LineItem): Partial<ProductFormData> {
  const unit = String(item.unit ?? '').trim()
  return {
    name: item.product_name.trim(),
    sku: item.sku.trim(),
    barcode: item.barcode?.trim() ?? '',
    category_id: item.category_id ?? '',
    unit: (UNITS.includes(unit) ? unit : 'шт') as ProductFormData['unit'],
    purchase_price: item.purchase_price > 0 ? kopecksToHryvnia(item.purchase_price) : '',
    retail_price: item.retail_price > 0 ? kopecksToHryvnia(item.retail_price) : '',
    storage_bin: item.storage_bin?.trim() ?? '',
    qty_on_hand: '0',
    ...(item.photo_url && /^(https?:|file:|data:image\/)/.test(item.photo_url) ? { photo_url: item.photo_url } : {}),
  }
}

/**
 * Рядок після збереження картки. Назва, артикул, штрихкод, папка, комірка й фото — з картки (щоб проведення накладної не
 * повернуло старе). Кількість і закупка — накладної; ціна продажу не нижча за картку (як і при виборі наявної картки).
 */
export function rowAfterCardSaved(item: LineItem, product: Product, bind: (item: LineItem, product: Product) => LineItem): LineItem {
  const bound = bind(item, product)
  return { ...bound, qty: item.qty, category_id: product.category_id ?? null, total: Math.round(item.qty * bound.purchase_price) }
}
