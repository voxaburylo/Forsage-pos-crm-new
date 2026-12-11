import { applyChatCatalogUpdates, type ChatCatalogBridge, type ChatCatalogSkip } from '@/features/ai/aiCatalogApply'

/**
 * Розкладка НАШИХ товарів без категорії з помічника «Сайту» (11.12.2026, слово власника: «у Сайті ШІ-помічник має вміти
 * теж розкладати по категоріях, тільки гібридно, для економії токенів»).
 *
 * Сервер лише рахує, що куди (зрозумілі товари — без ШІ, нові види — рішенням ШІ, правила спільні з товарами
 * постачальників). Каталог належить касі, тому запис — тут, після «Підтвердити»: перелік береться із сервера в цю мить і
 * йде на головний ПК тим самим захищеним шляхом, що «Змінити товари» в чаті помічника (відбиток картки, пачки по 500,
 * резервна копія перед кожною пачкою). Змінюється лише категорія.
 */
export interface OwnSortGroup { category_id: string; category: string; count: number; samples: string[] }
export interface OwnSortSummary {
  total: number; placed: number; by_program: number; by_ai: number; unsure: number
  waiting_kinds: number; waiting_products: number; asked_kinds: number
  /** Вид зрозумілий, але підхожої категорії немає (входить в `unsure`); як помічник назвав би категорію. */
  needs_new: number; new_names: Array<{ name: string; count: number }>
  groups: OwnSortGroup[]; note?: string
}
export interface OwnSortPlan { items: Array<{ product_id: string; category_id: string }>; summary: OwnSortSummary }
export interface OwnSortResult { planned: number; updated: number; unchanged: number; skipped: ChatCatalogSkip[] }

export const OWN_SORT_NO_TILL = 'Записати категорії можна лише через головний ПК каси: зараз він не на звʼязку або програма на ньому стара. Нічого не змінено.'

export async function applyOwnCategorySort(input: {
  loadPlan: () => Promise<OwnSortPlan>
  bridge: Partial<ChatCatalogBridge> | undefined
  loadCategories: () => Promise<ReadonlyArray<{ id: string; name: string }>>
  operationId: (chunk: number) => Promise<string>
  /** Категорії, з яких власник зняв галочку в картці: товари в них не записуються. */
  skipCategories?: readonly string[]
}): Promise<OwnSortResult> {
  const bridge = input.bridge
  if (!bridge?.agentFingerprints || !bridge.agentApply) throw new Error(OWN_SORT_NO_TILL)
  const plan = await input.loadPlan()
  const skip = new Set(input.skipCategories ?? [])
  const items = Array.isArray(plan?.items) ? plan.items.filter(item => item?.product_id && item?.category_id && !skip.has(item.category_id)) : []
  if (!items.length) return { planned: 0, updated: 0, unchanged: 0, skipped: [] }
  const result = await applyChatCatalogUpdates(
    items.map(item => ({ product_id: item.product_id, category_id: item.category_id })),
    bridge as ChatCatalogBridge, await input.loadCategories(), input.operationId)
  return { planned: items.length, updated: result.updated, unchanged: result.unchanged, skipped: result.skipped }
}

/** Рядок під карткою після запису — і для власника, і для помічника в наступній репліці. */
export function ownSortOutcome(result: OwnSortResult): string {
  if (!result.planned) return 'записувати нічого: товари вже розкладено'
  return `категорію поставлено ${result.updated} товарам`
    + (result.unchanged ? `, уже стояла в ${result.unchanged}` : '')
    + (result.skipped.length ? `, пропущено ${result.skipped.length}: ` + result.skipped.slice(0, 3).map(row => `${row.item} — ${row.error}`).join('; ') : '')
}

/** Скільки товарів буде записано, коли з частини категорій знято галочку. */
export function ownSortSelected(summary: OwnSortSummary, skipped: ReadonlySet<string>): number {
  return Math.max(0, summary.placed - summary.groups.reduce((sum, group) => sum + (skipped.has(group.category_id) ? group.count : 0), 0))
}

/** Підсумок одним рядком над таблицею картки. */
export function ownSortHeadline(summary: OwnSortSummary): string {
  const parts = [`без ШІ — ${summary.by_program}`]
  if (summary.by_ai) parts.push(`за рішенням ШІ — ${summary.by_ai}`)
  if (summary.unsure) parts.push(`лишаються без категорії — ${summary.unsure}`)
  if (summary.waiting_products) parts.push(`ще чекають ШІ — ${summary.waiting_products}`)
  return `Товарів без категорії ${summary.total}: ` + parts.join(', ') + '.'
}

/** «Немає підхожої категорії для 40 товарів: «Аксесуари» (40).» — або порожньо. Такі товари лишаються без категорії. */
export function ownSortMissing(summary: OwnSortSummary): string {
  if (!summary.needs_new) return ''
  const names = (summary.new_names ?? []).map(row => `«${row.name}» (${row.count})`).join(', ')
  return `Немає підхожої категорії для ${summary.needs_new} товарів` + (names ? `: ШІ назвав би її ${names}` : '') + '. Вони лишаються без категорії.'
}
