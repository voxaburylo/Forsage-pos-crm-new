/**
 * ЄДИНЕ правило ціни продажу за сіткою націнок (22.12.2026, слово власника «виправ, рахуємо за однією сіткою»).
 * До цього ціну рахували вісім місць по-різному: з категорією й без, +30% або «нічого», округлення до 1 грн, до кроку
 * з налаштувань чи без округлення. Тепер усі вони кличуть цей файл.
 *
 * Правило (усі суми — копійки):
 *  1. націнка: націнка категорії товару → правило сітки за закупкою → 30%;
 *  2. округлення ЗАВЖДИ вгору, крок — з «Налаштування → Продаж і ціни», але не менший за 5 грн
 *     (округлення вимкнене чи крок менший — 5 грн);
 *  3. ціна ніколи не нижча за закупку.
 *
 * Файл має три однакові копії: каса (apps/desktop/src/repositories/supply/gridRetail.ts), веб
 * (apps/web/src/lib/gridRetail.ts) і сервер (server/src/lib/gridRetail.ts). Міняти разом — сторож
 * apps/desktop/tests/sharedRuleCopies.test.ts звіряє текст і відповіді.
 */
export interface GridSettings {
  markup_rules?: Array<{ minPrice: number; maxPrice: number; markupPct: number }> | null
  category_markups?: Array<{ category_id: string; markup_pct: number }> | null
  price_rounding_enabled?: boolean | null
  price_rounding_step?: number | null
}

export const GRID_MIN_STEP = 500
export const GRID_DEFAULT_PCT = 30

const wholeKopecks = (value: unknown): number => {
  const amount = Math.round(Number(value) || 0)
  return Number.isFinite(amount) && amount > 0 ? amount : 0
}

/** Націнка у відсотках: категорія → правило сітки → 30%. */
export function gridPct(purchase: number, categoryId: string | null | undefined, settings: GridSettings | null | undefined): number {
  const price = wholeKopecks(purchase)
  const category = categoryId ? (Array.isArray(settings?.category_markups) ? settings!.category_markups! : [])
    .find(row => row.category_id === categoryId) : undefined
  const rule = (Array.isArray(settings?.markup_rules) ? settings!.markup_rules! : [])
    .find(row => price >= Number(row.minPrice) && price < Number(row.maxPrice))
  const pct = Number(category?.markup_pct ?? rule?.markupPct ?? GRID_DEFAULT_PCT)
  // Нечислова націнка — 30%; від'ємна — 0% (ціна не опускається нижче закупки).
  return Number.isFinite(pct) ? Math.max(0, pct) : GRID_DEFAULT_PCT
}

/** Крок округлення: з налаштувань, але не менший за 5 грн. */
export function gridStep(settings: GridSettings | null | undefined): number {
  const step = settings?.price_rounding_enabled === true ? Math.round(Number(settings.price_rounding_step) || 0) : 0
  return Math.max(GRID_MIN_STEP, step)
}

/** Ціна продажу за вже відомою націнкою: округлення вгору до кроку, не нижче закупки. */
export function gridPriceForPct(purchase: number, pct: number, settings: GridSettings | null | undefined): number {
  const price = wholeKopecks(purchase)
  if (!price) return 0
  const markup = Number.isFinite(Number(pct)) ? Math.max(0, Number(pct)) : GRID_DEFAULT_PCT
  const step = gridStep(settings)
  return Math.max(price, Math.ceil(Math.round(price * (1 + markup / 100)) / step) * step)
}

/** Ціна продажу за сіткою для закупки й категорії товару. 0 — коли закупки немає. */
export function gridRetailPrice(purchase: number, categoryId: string | null | undefined, settings: GridSettings | null | undefined): number {
  return gridPriceForPct(purchase, gridPct(purchase, categoryId, settings), settings)
}
