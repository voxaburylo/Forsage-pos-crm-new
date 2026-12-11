import { pool } from '../db/pg.js'
import { logger } from '../lib/logger.js'
import type { ClaudeUsage } from './aiClaude.js'
import { isAiBudgetError, type AiExecutionBudget } from './aiExecutionBudget.js'
import { categoryIndex, ruleCategoryId } from './categoryByName.js'
import { categoryKey, categoryOptions, type CategoryOption } from './supplierCategoryKey.js'
import { decideKinds, SORT_CHUNKS, SORT_KINDS, type SortModel } from './supplierCategorySort.js'

/**
 * Розкладка НАШИХ товарів без категорії — гібридно (11.12.2026, слово власника: «у Сайті ШІ-помічник має вміти теж
 * розкладати по категоріях, тільки гібридно, для економії токенів: ті товари, які й так зрозуміло що це, наприклад шини чи
 * АКБ, — автосортування, а ті, що незрозуміло, — сортує ШІ»).
 *
 * Порядок той самий, що для товарів постачальників (supplierCategorySort.ts), і правила з ним спільні:
 *   1) вид товару, про який програма вже знає (правило в базі — його колись вирішив помічник), — без ШІ;
 *   2) зрозуміла назва («Шина …», «АКБ …», «Фільтр масляний …») — алгоритм categoryByName, без ШІ;
 *   3) лише новий ВИД товару йде до помічника — одне питання на вид, а не на товар; відповідь стає правилом, тож наступного
 *      разу й цей вид розкладається без ШІ.
 * Товар без виду (назва з бренду чи коду) і вид, щодо якого помічник не певен, лишаються без категорії.
 *
 * Сервер нічого не записує в товари: каталог належить касі. Він лише рахує, що куди; запис — після «Підтвердити», через
 * головний ПК (той самий шлях, що «Змінити товари» в чаті помічника).
 */
export interface OwnProduct { id: string; name: string }
type Rule = { category_id: string | null; wait: boolean }
export interface OwnPlaced { product_id: string; category_id: string }
export interface OwnSortSplit { placed: OwnPlaced[]; unknown: Map<string, string[]>; unknownProducts: number; unsure: number }
export interface OwnSortGroup { category_id: string; category: string; count: number; samples: string[] }
export interface OwnSortSummary {
  /** Товарів без категорії всього. */
  total: number
  /** Скільки з них отримують категорію. */
  placed: number
  /** …з них без ШІ (правило чи зрозуміла назва) і за рішенням ШІ в цьому запуску. */
  by_program: number
  by_ai: number
  /** Лишаються без категорії: виду немає або помічник не певен. */
  unsure: number
  /** До цих видів помічник ще не дійшов (не вистачило часу або він вимкнений). */
  waiting_kinds: number
  waiting_products: number
  /** Скільки видів помічник розглянув у цьому запуску. */
  asked_kinds: number
  /**
   * Вид зрозумілий, але підхожої категорії в магазині немає: скільки таких товарів і як помічник назвав би категорію.
   * Ці товари входять в `unsure` — нову категорію для наших карток програма сама не створює (на відміну від товарів
   * постачальників, де її створює каса, коли набереться 15 товарів).
   */
  needs_new: number
  new_names: Array<{ name: string; count: number }>
  groups: OwnSortGroup[]
  note?: string
}

/** Найбільше товарів за один раз: стільки ж каса записує кількома пачками по 500 без довгого очікування. */
export const OWN_SORT_MAX_PRODUCTS = 5000
const GROUP_SAMPLES = 3
const NEW_NAMES_SHOWN = 8

/** Безкоштовна частина. Порядок — як у sortPage: правило для виду має перевагу над алгоритмом. */
export function splitOwnProducts(products: readonly OwnProduct[], options: readonly CategoryOption[], rules: ReadonlyMap<string, Rule>): OwnSortSplit {
  const index = categoryIndex(options)
  const placed: OwnPlaced[] = []
  const unknown = new Map<string, string[]>()
  let unknownProducts = 0, unsure = 0
  for (const product of products) {
    const key = categoryKey({ name: product.name, category_name: null })
    const rule = key ? rules.get(key) : undefined
    if (rule) {
      if (rule.category_id) placed.push({ product_id: product.id, category_id: rule.category_id }); else unsure += 1
      continue
    }
    const id = ruleCategoryId(product.name, index)
    if (id) { placed.push({ product_id: product.id, category_id: id }); continue }
    if (!key) { unsure += 1; continue }
    const samples = unknown.get(key) ?? []
    samples.push(product.name)
    unknown.set(key, samples)
    unknownProducts += 1
  }
  return { placed, unknown, unknownProducts, unsure }
}

/** Підсумок для картки: категорії від найбільшої, по кілька назв для очей. */
export function ownSortGroups(placed: readonly OwnPlaced[], products: readonly OwnProduct[], options: readonly CategoryOption[]): OwnSortGroup[] {
  const names = new Map(products.map(product => [product.id, product.name]))
  const paths = new Map(options.map(option => [option.id, option.path]))
  const groups = new Map<string, OwnSortGroup>()
  for (const row of placed) {
    const group = groups.get(row.category_id) ?? { category_id: row.category_id, category: paths.get(row.category_id) ?? 'Категорія', count: 0, samples: [] }
    group.count += 1
    if (group.samples.length < GROUP_SAMPLES) group.samples.push(String(names.get(row.product_id) ?? '').slice(0, 90))
    groups.set(row.category_id, group)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'uk'))
}

async function loadOwnSort(tenantId: string): Promise<{ products: OwnProduct[]; options: CategoryOption[]; rules: Map<string, Rule> }> {
  // Послуги (шиномонтаж) — не товар каталогу; категорію їм ставлять у програмі свідомо.
  const products = (await pool.query(`SELECT id::text AS id, name FROM products
     WHERE tenant_id = $1 AND deleted_at IS NULL AND category_id IS NULL AND COALESCE(is_service, false) = false ORDER BY name, id LIMIT $2`, [tenantId, OWN_SORT_MAX_PRODUCTS])).rows as OwnProduct[]
  const { categoryRows } = await import('./siteCatalogCategories.js')
  const options = categoryOptions(await categoryRows(tenantId))
  const keys = [...new Set(products.map(product => categoryKey({ name: product.name, category_name: null })).filter((key): key is string => Boolean(key)))]
  const rules = new Map<string, Rule>(keys.length ? (await pool.query('SELECT key, category_id::text AS category_id, new_name FROM supplier_category_rules WHERE tenant_id = $1 AND key = ANY($2)', [tenantId, keys])).rows
    .map((row: { key: string; category_id: string | null; new_name: string | null }) => [row.key, { category_id: row.category_id, wait: Boolean(row.new_name) }]) : [])
  return { products, options, rules }
}

/** Що записати просто зараз, без ШІ: для кнопки «Підтвердити» (рішення помічника вже лежать правилами в базі). */
export async function ownSortPlan(tenantId: string): Promise<{ items: OwnPlaced[]; summary: OwnSortSummary }> {
  const { products, options, rules } = await loadOwnSort(tenantId)
  const split = splitOwnProducts(products, options, rules)
  return { items: split.placed, summary: {
    total: products.length, placed: split.placed.length, by_program: split.placed.length, by_ai: 0, unsure: split.unsure,
    waiting_kinds: split.unknown.size, waiting_products: split.unknownProducts, asked_kinds: 0, needs_new: 0, new_names: [],
    groups: ownSortGroups(split.placed, products, options),
  } }
}

/**
 * Пропозиція для помічника «Сайту»: безкоштовна частина одразу, нові види — до ШІ, поки є час (найчастіші першими).
 * Без `ai` (помічник вимкнений) — лише безкоштовна частина.
 */
export async function proposeOwnSort(tenantId: string, ai?: { model: SortModel; budget: AiExecutionBudget; deadline: number; now?: () => number }): Promise<{ summary: OwnSortSummary; usage: ClaudeUsage[] }> {
  const { products, options, rules } = await loadOwnSort(tenantId)
  const usage: ClaudeUsage[] = []
  const free = splitOwnProducts(products, options, rules)
  let asked = 0, note: string | undefined
  const proposed = new Map<string, number>()
  if (ai && options.length && free.unknown.size) {
    const now = ai.now ?? Date.now
    const queue = [...free.unknown.entries()].sort((a, b) => b[1].length - a[1].length)
    try {
      // Коло — до SORT_CHUNKS запитів одночасно (як у розкладці товарів постачальників), кола — одне за одним, поки є час.
      while (asked < queue.length && now() < ai.deadline) {
        const round = queue.slice(asked, asked + SORT_KINDS * SORT_CHUNKS)
        const chunks: Array<Array<[string, string[]]>> = []
        for (let at = 0; at < round.length; at += SORT_KINDS) chunks.push(round.slice(at, at + SORT_KINDS))
        await Promise.all(chunks.map(async chunk => {
          for (const row of await decideKinds(tenantId, options, chunk, ai.model, ai.model, ai.budget, usage)) {
            rules.set(row.key, { category_id: row.category_id, wait: Boolean(row.new_name) })
            if (row.new_name && !row.category_id) proposed.set(row.new_name, (proposed.get(row.new_name) ?? 0) + (free.unknown.get(row.key)?.length ?? 0))
          }
        }))
        asked += round.length
      }
    } catch (error) {
      if (isAiBudgetError(error)) throw error
      logger.warn({ code: (error as { code?: string })?.code }, '[own-category-sort] the model did not answer')
      note = 'Помічник відповів не на всі види — решту можна розкласти ще раз пізніше.'
    }
  }
  const split = asked || note ? splitOwnProducts(products, options, rules) : free
  return { usage, summary: {
    total: products.length, placed: split.placed.length, by_program: free.placed.length, by_ai: Math.max(0, split.placed.length - free.placed.length), unsure: split.unsure,
    waiting_kinds: split.unknown.size, waiting_products: split.unknownProducts, asked_kinds: asked,
    needs_new: [...proposed.values()].reduce((sum, count) => sum + count, 0),
    new_names: [...proposed.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'uk')).slice(0, NEW_NAMES_SHOWN),
    groups: ownSortGroups(split.placed, products, options), ...(note ? { note } : {}),
  } }
}
