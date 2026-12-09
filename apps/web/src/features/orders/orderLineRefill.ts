import type { Product } from '@/types/product'
import { mentionsArticle } from './orderArticleLookup'
import { analogCardPatch, analogOfferPatch } from './orderLineAnalogs'
import { cardLineSku } from './orderLineArticle'
import type { SupplierOfferPick } from './SupplierOfferSuggestions'
import { combinedOrderQty, orderNumber } from './orderUx'

/**
 * Повторна вставка артикулу в рядок замовлення (05.12.2026, пакет 167; власник: «забив артикул — підтягнувся товар,
 * копіюю і в той самий товар вставляю інший артикул — вдруге номенклатуру не підтягує, а хотілося б»).
 *
 * Було: пошук за номером діяв лише на новий порожній рядок. У заповненому рядку (є артикул, закупка чи картка) і після
 * хрестика новий номер лишався голим текстом, а ціни й постачальник — від попереднього товару.
 * Тепер: номер, який людина ВПИСАЛА чи вставила в назву або в «Артикул / OEM» рядка, шукається знову й замінює товар
 * рядка цілком — назву, артикул, картку, закупку, ціну, постачальника. Кількість лишається.
 * Рядок, по якому вже щось зроблено (замовлено в постачальника, прибуло, видано), і послугу не чіпаємо.
 */
export type RefillField = 'name' | 'sku'

export interface RefillRow {
  id?: string
  name: string
  sku: string
  product_id?: string | null
  supplier_id?: string
  buy_price?: string
  item_status?: string
  item_type?: 'product' | 'service'
}

const filled = (row: RefillRow) => !!row.id || !!row.product_id || !!(row.supplier_id ?? '').trim() || orderNumber(row.buy_price ?? '0') > 0

/**
 * Номер, за яким шукати товар для рядка, або null. `changed` — людина змінила це поле (а не просто пройшла через нього
 * курсором): у заповненому рядку шукаємо лише тоді, інакше Tab по збереженому рядку «W79» щоразу питав би базу.
 */
export function refillQuery(row: RefillRow, field: RefillField, changed: boolean): string | null {
  if (row.item_type === 'service' || (row.item_status && row.item_status !== 'pending')) return null
  const text = (field === 'name' ? row.name : row.sku).trim()
  if (!text || text.length > 60 || !mentionsArticle(text)) return null
  if (field === 'name') {
    // Назва словами («Колодки передні Brembo P 85 020») — не номер: не шукаємо. Номер із груп цифр («0 250 212 009»
    // у Bosch) — номер, скільки б груп у ньому не було.
    const words = text.split(/\s+/)
    if (words.length > 3 && !words.every(word => /^\d[\d.\-/]*$/.test(word))) return null
    return changed || (!filled(row) && !row.sku.trim()) ? text : null
  }
  const name = row.name.trim()
  return changed || (!filled(row) && (!name || name === text)) ? text : null
}

/** Рядок очищено хрестиком: товару в ньому більше немає, кількість лишається. Назву можна ввести вручну або вписати номер. */
export function clearedLinePatch() {
  return {
    name: '', sku: '', product_id: null, core_deposit_amount: undefined, stock: undefined, supplier_id: '', expected_date: '', buy_price: '0', sell_price: '0',
    sell_manual: false, sell_auto: false, source_type: 'supplier' as const, item_type: 'product' as const, photo_data_url: '', name_manual: true,
  }
}

/** Номера немає ні в нас, ні в постачальників: у рядку лишається сам номер, дані попереднього товару прибираємо. */
export function missedLinePatch(query: string) {
  return { ...clearedLinePatch(), name: query, sku: query, name_manual: false }
}

/** Рядок став товаром постачальника: назва, номер, склад, закупка й ціна за сіткою (її перерахує зміна закупки). */
export function refillOfferPatch(pick: SupplierOfferPick, now = new Date()) {
  return { ...analogOfferPatch(pick, now), sell_auto: true }
}

/**
 * Рядки бланка, коли рядок `index` стає нашою карткою, знайденою за номером `query`. Рядок лишається на своєму місці з
 * тією самою кількістю. Картка вже є в іншому рядку — кількість додається туди, а цей рядок прибирається (дві позиції
 * однієї картки плутали б бронь).
 */
export function linesWithRefillCard<T extends { qty: string; product_id?: string | null }>(rows: readonly T[], index: number, product: Product, query: string): T[] {
  const row = rows[index]
  if (!row) return [...rows]
  const twin = rows.findIndex((item, at) => at !== index && item.product_id === product.id)
  if (twin >= 0) return rows.filter((_, at) => at !== index).map(item => item.product_id === product.id ? { ...item, qty: combinedOrderQty(item.qty, row.qty) } : item)
  // Артикул рядка — номер виробника, який шукали (у картки часто внутрішній код): orderLineArticle.ts.
  return rows.map((item, at) => at === index ? { ...item, ...analogCardPatch(product, '', item.qty), sku: cardLineSku(product, query) } : item)
}
