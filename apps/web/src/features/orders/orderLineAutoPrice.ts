import { orderNumber } from './orderUx'

/** Сітка може підняти автоматичну ціну. Ручну або погоджену ціну менеджер змінює сам. */
export type AutoPriceMode = 'set' | 'raise'

export interface AutoPriceRow {
  product_id?: string | null
  item_type?: 'product' | 'service'
  item_status?: string
  buy_price?: string
  sell_price: string
  sell_auto?: boolean
  sell_manual?: boolean
}

/** `changed` — людина змінила закупку (а не просто пройшла через поле курсором). */
export function autoPriceMode(row: AutoPriceRow | undefined, changed: boolean): AutoPriceMode | null {
  if (!row || row.sell_manual || row.item_type === 'service') return null
  if (row.item_status && row.item_status !== 'pending') return null
  const buy = orderNumber(row.buy_price ?? '0'), sell = orderNumber(row.sell_price)
  if (!(buy > 0)) return null
  const below = sell < buy
  if (row.product_id) return changed || below ? 'raise' : null
  if (!(sell > 0)) return 'set'
  if (row.sell_auto === true) return changed ? 'set' : below ? 'raise' : null
  // Старі чернетки без позначки ручної ціни.
  return below ? 'raise' : null
}

/** Нова ціна продажу в копійках за режимом, або null — лишити як є. Ніколи не нижче закупки. */
export function autoPriceResult(mode: AutoPriceMode, gridKopecks: number | null, buyKopecks: number, sellKopecks: number): number | null {
  const grid = gridKopecks != null && gridKopecks > 0 ? Math.max(gridKopecks, buyKopecks) : null
  if (mode === 'set') return grid != null && grid !== sellKopecks ? grid : null
  const floor = Math.max(grid ?? 0, buyKopecks)
  return floor > sellKopecks ? floor : null
}
