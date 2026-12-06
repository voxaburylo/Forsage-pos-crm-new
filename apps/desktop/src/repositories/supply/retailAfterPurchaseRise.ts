import type { LocalDatabase } from '../../db/localDatabase'

/**
 * 05.12.2026 (перевірка математики, слово власника «Виправ все»): проведена накладна ставить у картку нову закупку,
 * а ціна продажу лишалась старою. Після подорожчання картка опинялась «нижче закупки», і каса її не продавала.
 * Тепер, лише коли ціна продажу стала нижчою за нову закупку, вона піднімається за сіткою націнок
 * (націнка категорії → правило сітки → 30%), з округленням угору до 5 грн. Ціна ніколи не знижується;
 * якщо ціна продажу не нижча за закупку — нічого не змінюється.
 */
const MIN_STEP = 500 // 5 грн у копійках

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
  const categoryMarkup = (Array.isArray(settings.category_markups) ? settings.category_markups : [])
    .find(row => row.category_id === input.categoryId)
  const rule = (Array.isArray(settings.markup_rules) ? settings.markup_rules : [])
    .find(row => purchase >= Number(row.minPrice) && purchase < Number(row.maxPrice))
  const pct = Number(categoryMarkup?.markup_pct ?? rule?.markupPct ?? 30)
  const markup = Number.isFinite(pct) && pct > 0 ? pct : 0
  const rawStep = settings.price_rounding_enabled === true ? Number(settings.price_rounding_step) : MIN_STEP
  const step = Math.max(MIN_STEP, Number.isFinite(rawStep) && rawStep > 0 ? rawStep : MIN_STEP)
  const price = Math.ceil(Math.round(purchase * (1 + markup / 100)) / step) * step
  return Math.max(price, retail)
}
