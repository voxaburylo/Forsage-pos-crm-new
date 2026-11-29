import { pool } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'

/**
 * 29.11.2026 (аудит, розділ «Сайт», п. 3): акція сайту могла опустити ціну нижче закупки — програма лише радила
 * перевірити вручну. Жорстке правило власника: «товар не відпускається нижче закупівельної ціни ніяким чином».
 * Тепер сервер перед записом акції (promos.upsert) рахує наші товари, які зі знижкою стануть дешевшими за закупку,
 * і не записує таку акцію; у відповіді — скільки таких товарів, приклади назв і найбільша знижка без збитку.
 * Закупівельні ціни у відповідь не потрапляють. Товари, які вже зараз продаються нижче закупки, не рахуються
 * (це окрема знахідка нічної перевірки — не акція їх опустила).
 *
 * Перевіряються «Усі товари» й «Категорії» (категорія сайту → категорії програми, разом із вкладеними). «Бренди» й
 * «Окремі товари» — це коди сайту, яких програма не знає, тож для них лишається попередження в інтерфейсі.
 */
export type PromoParams = { discount_percent?: unknown; target_type?: unknown; target_ids?: unknown; is_active?: unknown }
type SiteCategory = { id?: unknown; parent_id?: unknown; program_category_ids?: unknown }
export type PromoGuardDeps = { listSiteCategories?: () => Promise<unknown> }

export function promoPercent(value: unknown): number | null {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 && number < 100 ? number : null
}

/** Категорії програми для вибраних категорій сайту — разом із усіма вкладеними категоріями сайту. */
export function programCategoriesFor(siteIds: readonly unknown[], categories: readonly SiteCategory[]): string[] {
  const wanted = new Set(siteIds.map(String))
  let grew = true
  while (grew) {
    grew = false
    for (const row of categories) if (row.parent_id != null && wanted.has(String(row.parent_id)) && !wanted.has(String(row.id))) { wanted.add(String(row.id)); grew = true }
  }
  const out = new Set<string>()
  for (const row of categories) if (wanted.has(String(row.id)) && Array.isArray(row.program_category_ids)) for (const id of row.program_category_ids) out.add(String(id))
  return [...out]
}

/** Найбільша ціла знижка, з якою жоден товар із додатною націнкою не стане дешевшим за закупку. */
export function safePercent(rows: ReadonlyArray<{ retail: number; purchase: number }>): number {
  let best = 99
  for (const row of rows) {
    if (!(row.retail > 0) || !(row.purchase > 0) || row.retail < row.purchase) continue
    // Ціна зі знижкою round(retail * (100 - p) / 100) має бути не нижча за закупку.
    let p = Math.floor((1 - row.purchase / row.retail) * 100)
    while (p > 0 && Math.round(row.retail * (100 - p) / 100) < row.purchase) p -= 1
    best = Math.min(best, Math.max(0, p))
  }
  return best
}

export async function checkPromoFloor(tenantId: string, params: PromoParams, deps: PromoGuardDeps = {}): Promise<void> {
  if (params.is_active === false) return
  const percent = promoPercent(params.discount_percent)
  if (percent === null) return
  const target = String(params.target_type ?? 'all')
  let categories: string[] | null = null
  if (target === 'category') {
    const ids = Array.isArray(params.target_ids) ? params.target_ids : String(params.target_ids ?? '').split(',').map(part => part.trim()).filter(Boolean)
    if (!ids.length || !deps.listSiteCategories) return
    const list = await deps.listSiteCategories()
    categories = programCategoriesFor(ids, Array.isArray(list) ? list as SiteCategory[] : [])
    if (!categories.length) return
  } else if (target !== 'all') return
  const { rows } = await pool.query(
    `SELECT name, retail_price::float8 AS retail, purchase_price::float8 AS purchase FROM products
      WHERE tenant_id = $1 AND deleted_at IS NULL AND COALESCE(is_active, true) AND NOT COALESCE(is_service, false)
        AND retail_price > 0 AND purchase_price > 0 AND retail_price >= purchase_price
        ${categories ? 'AND category_id = ANY($2::uuid[])' : ''}`,
    categories ? [tenantId, categories] : [tenantId])
  const goods = rows as Array<{ name: string; retail: number; purchase: number }>
  const below = goods.filter(row => Math.round(row.retail * (100 - percent) / 100) < row.purchase)
  if (!below.length) return
  const safe = safePercent(goods)
  const examples = below.slice(0, 3).map(row => '«' + String(row.name).slice(0, 60) + '»').join(', ')
  throw new AppError('PROMO_BELOW_PURCHASE',
    `Акцію не збережено: зі знижкою ${percent}% ${below.length} товарів стануть дешевшими за закупку (наприклад ${examples}). `
    + (safe > 0 ? `Найбільша знижка без збитку для цих товарів — ${safe}%.` : 'Для цих товарів знижка без збитку неможлива — виберіть інші категорії.'), 422)
}
