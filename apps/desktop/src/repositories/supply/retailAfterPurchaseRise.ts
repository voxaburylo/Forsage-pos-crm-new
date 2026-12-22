import type { LocalDatabase } from '../../db/localDatabase'
import { gridRetailPrice } from './gridRetail'

/**
 * 05.12.2026 (перевірка математики, слово власника «Виправ все»): проведена накладна ставить у картку нову закупку,
 * а ціна продажу лишалась старою. Після подорожчання картка опинялась «нижче закупки», і каса її не продавала.
 * Тепер, лише коли ціна продажу стала нижчою за нову закупку, вона піднімається за сіткою націнок
 * (націнка категорії → правило сітки → 30%), з округленням угору до 5 грн. Ціна ніколи не знижується;
 * якщо ціна продажу не нижча за закупку — нічого не змінюється.
 */

export interface RetailSettings {
  markup_rules?: Array<{ minPrice: number; maxPrice: number; markupPct: number }>
  category_markups?: Array<{ category_id: string; markup_pct: number }>
  price_rounding_enabled?: boolean
  price_rounding_step?: number
}

export function readRetailSettings(db: LocalDatabase): RetailSettings {
  const row = db.prepare("SELECT value_json FROM app_meta WHERE key = 'shop_settings' LIMIT 1").get() as { value_json: string } | undefined
  if (!row?.value_json) return {}
  try { return JSON.parse(row.value_json) ?? {} } catch { return {} }
}

/** Ціна продажу, яку має отримати картка, або null — якщо міняти не треба. */
export function raisedRetailPrice(input: { retail: number; purchase: number; categoryId: string | null }, settings: RetailSettings): number | null {
  const purchase = Math.round(Number(input.purchase) || 0)
  const retail = Math.round(Number(input.retail) || 0)
  if (purchase <= 0 || retail >= purchase) return null
  // 22.12.2026: єдине правило ціни за сіткою — gridRetail.ts.
  return Math.max(gridRetailPrice(purchase, input.categoryId, settings), retail)
}
