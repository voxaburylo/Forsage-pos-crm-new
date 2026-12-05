import { orderNumber } from './orderUx'

/**
 * Ціна продажу за сіткою націнок у рядку замовлення (05.12.2026, пакет 167; власник: «і ціна автоматом по сітці не
 * рахує»; правило 30.11.2026 винесено з OrderLineRow.tsx).
 *
 * Було: сітка діяла лише в ручному рядку з порожньою ціною. Ціну, підставлену від постачальника чи за артикулом,
 * програма вважала «поставленою людиною»: змінили закупку — продаж лишався від попереднього товару, навіть нижчим за
 * закупку. Рядок із нашою карткою сітку не застосовував ніколи.
 *
 * Тепер:
 *  - ціну, яку поставила програма (за сіткою, від постачальника, за артикулом), зміна закупки перераховує — 'set';
 *  - ціну, яку ввела людина, і ціну нашої картки не знижуємо, але піднімаємо, коли за сіткою від нової закупки виходить
 *    більше або коли продаж став нижчим за закупку (правило власника: нижче закупки не продаємо) — 'raise';
 *  - послугу й рядок, по якому вже щось зроблено (замовлено, прибуло, видано), не чіпаємо.
 */
export type AutoPriceMode = 'set' | 'raise'

export interface AutoPriceRow {
  product_id?: string | null
  item_type?: 'product' | 'service'
  item_status?: string
  buy_price?: string
  sell_price: string
  sell_auto?: boolean
}

/** `changed` — людина змінила закупку (а не просто пройшла через поле курсором). */
export function autoPriceMode(row: AutoPriceRow | undefined, changed: boolean): AutoPriceMode | null {
  if (!row || row.item_type === 'service') return null
  if (row.item_status && row.item_status !== 'pending') return null
  const buy = orderNumber(row.buy_price ?? '0'), sell = orderNumber(row.sell_price)
  if (!(buy > 0)) return null
  const below = sell < buy
  if (row.product_id) return changed || below ? 'raise' : null
  if (!(sell > 0)) return 'set'
  if (row.sell_auto === true) return changed ? 'set' : below ? 'raise' : null
  // Ціну ввела людина: лишаємо, доки вона не нижча за закупку.
  return below ? 'raise' : null
}

/** Нова ціна продажу в копійках за режимом, або null — лишити як є. Ніколи не нижче закупки. */
export function autoPriceResult(mode: AutoPriceMode, gridKopecks: number | null, buyKopecks: number, sellKopecks: number): number | null {
  const grid = gridKopecks != null && gridKopecks > 0 ? Math.max(gridKopecks, buyKopecks) : null
  if (mode === 'set') return grid != null && grid !== sellKopecks ? grid : null
  const floor = Math.max(grid ?? 0, buyKopecks)
  return floor > sellKopecks ? floor : null
}
