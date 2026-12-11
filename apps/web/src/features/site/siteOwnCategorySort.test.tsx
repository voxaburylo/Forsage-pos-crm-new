import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { planChatCatalogUpdates } from '@/features/ai/aiCatalogApply'
import { SiteOwnSortCard } from './SiteOwnSortCard'
import { SeoActionCard } from './SiteSeoAssistantTab'
import { SEO_QUICK, seoHistory, type SeoAction } from './siteSeo'
import { applyOwnCategorySort, OWN_SORT_NO_TILL, ownSortHeadline, ownSortMissing, ownSortOutcome, ownSortSelected, type OwnSortPlan, type OwnSortSummary } from './siteOwnCategorySort'

// 11.12.2026, власник: «у Сайті ШІ-помічник має вміти теж розкладати по категоріях, тільки гібридно, для економії
// токенів: ті товари, які й так зрозуміло що це, наприклад шини чи АКБ, — автосортування, а ті, що незрозуміло, — ШІ».
const summary = (over: Partial<OwnSortSummary> = {}): OwnSortSummary => ({
  total: 2628, placed: 1900, by_program: 1322, by_ai: 578, unsure: 189, waiting_kinds: 12, waiting_products: 30, asked_kinds: 240, needs_new: 0, new_names: [],
  groups: [
    { category_id: 'c-filters', category: 'Фільтри', count: 169, samples: ['Фільтр масляний MANN W79 s', 'Фільтр повітряний'] },
    { category_id: 'c-akb', category: 'АКБ', count: 6, samples: ['АКБ EXTREME PREMIUM (EXT600)'] },
  ], ...over,
})
const plan = (items: OwnSortPlan['items']): OwnSortPlan => ({ items, summary: summary() })
const categories = [{ id: 'c-filters', name: 'Фільтри' }, { id: 'c-akb', name: 'АКБ' }, { id: 'c-tires-1', name: 'Шини' }, { id: 'c-tires-2', name: 'Шини' }]
const fingerprint = (id: string, category_id: string | null = null) => ({ product_id: id, fingerprint: 'f-' + id, name: 'Товар ' + id, category_id })
function till(known: ReturnType<typeof fingerprint>[]) {
  return {
    agentFingerprints: vi.fn(async (ids: string[]) => known.filter(row => ids.includes(row.product_id))),
    agentApply: vi.fn(async (input: { operation_id: string; items: Array<{ product_id: string }> }) => ({ updated: input.items.length, skipped: [], backupPath: 'backup.db' })),
  }
}
const operationId = async (chunk: number) => 'op-' + chunk

describe('our products by categories: writing through the till after «Підтвердити»', () => {
  it('the list comes from the server at that moment; only the category goes to the till, by its code', async () => {
    const bridge = till([fingerprint('p1'), fingerprint('p2'), fingerprint('p3', 'c-akb')])
    const result = await applyOwnCategorySort({
      loadPlan: async () => plan([{ product_id: 'p1', category_id: 'c-filters' }, { product_id: 'p2', category_id: 'c-tires-1' }, { product_id: 'p3', category_id: 'c-akb' }]),
      bridge, loadCategories: async () => categories, operationId,
    })
    expect(result).toEqual({ planned: 3, updated: 2, unchanged: 1, skipped: [] })
    expect(bridge.agentApply).toHaveBeenCalledTimes(1)
    const sent = bridge.agentApply.mock.calls[0][0] as unknown as { operation_id: string; skip_invalid: boolean; items: Array<{ product_id: string; fingerprint: string; changes: Record<string, unknown> }> }
    expect(sent.operation_id).toBe('op-0')
    expect(sent.skip_invalid).toBe(true)
    // Дві категорії «Шини»: береться саме та, яку назвав сервер, а не остання з такою назвою.
    expect(sent.items).toEqual([
      { product_id: 'p1', fingerprint: 'f-p1', changes: { category_id: 'c-filters' } },
      { product_id: 'p2', fingerprint: 'f-p2', changes: { category_id: 'c-tires-1' } },
    ])
  })

  it('a category the till no longer has, and a product it does not know, are skipped with a reason — the rest is written', async () => {
    const bridge = till([fingerprint('p1'), fingerprint('p2')])
    const result = await applyOwnCategorySort({
      loadPlan: async () => plan([{ product_id: 'p1', category_id: 'c-filters' }, { product_id: 'p2', category_id: 'c-gone' }, { product_id: 'p9', category_id: 'c-akb' }]),
      bridge, loadCategories: async () => categories, operationId,
    })
    expect(result.updated).toBe(1)
    expect(result.skipped.map(row => row.error)).toEqual(['Цієї категорії вже немає в базі каси. Порахуйте розкладку ще раз.', 'Товар не знайдено в базі каси'])
  })

  it('1 200 products go in batches of 500 — each batch with its own operation number', async () => {
    const ids = Array.from({ length: 1200 }, (_, n) => 'p' + n)
    const bridge = till(ids.map(id => fingerprint(id)))
    const result = await applyOwnCategorySort({ loadPlan: async () => plan(ids.map(id => ({ product_id: id, category_id: 'c-filters' }))), bridge, loadCategories: async () => categories, operationId })
    expect(result.updated).toBe(1200)
    expect(bridge.agentApply.mock.calls.map(call => [(call[0] as { operation_id: string }).operation_id, (call[0] as { items: unknown[] }).items.length])).toEqual([['op-0', 500], ['op-1', 500], ['op-2', 500 - 300]])
  })

  it('the main PC is not reachable or its program is old — nothing is asked from the server and nothing is written', async () => {
    const loadPlan = vi.fn(async () => plan([{ product_id: 'p1', category_id: 'c-filters' }]))
    await expect(applyOwnCategorySort({ loadPlan, bridge: undefined, loadCategories: async () => categories, operationId })).rejects.toThrow(OWN_SORT_NO_TILL)
    await expect(applyOwnCategorySort({ loadPlan, bridge: { agentFingerprints: async () => [] }, loadCategories: async () => categories, operationId })).rejects.toThrow(OWN_SORT_NO_TILL)
    expect(loadPlan).not.toHaveBeenCalled()
  })

  it('a category the owner unticked in the card is not written — the others are', async () => {
    const bridge = till([fingerprint('p1'), fingerprint('p2'), fingerprint('p3')])
    const result = await applyOwnCategorySort({
      loadPlan: async () => plan([{ product_id: 'p1', category_id: 'c-filters' }, { product_id: 'p2', category_id: 'c-akb' }, { product_id: 'p3', category_id: 'c-filters' }]),
      bridge, loadCategories: async () => categories, operationId, skipCategories: ['c-filters'],
    })
    expect(result).toEqual({ planned: 1, updated: 1, unchanged: 0, skipped: [] })
    expect((bridge.agentApply.mock.calls[0][0] as unknown as { items: Array<{ product_id: string }> }).items.map(item => item.product_id)).toEqual(['p2'])
  })

  it('nothing left to place — the till is not touched', async () => {
    const bridge = till([])
    expect(await applyOwnCategorySort({ loadPlan: async () => plan([]), bridge, loadCategories: async () => categories, operationId })).toEqual({ planned: 0, updated: 0, unchanged: 0, skipped: [] })
    expect(bridge.agentFingerprints).not.toHaveBeenCalled()
    expect(bridge.agentApply).not.toHaveBeenCalled()
  })

  it('a category given by its code wins over a name; an old proposal with a name still works', () => {
    const out = planChatCatalogUpdates(
      [{ product_id: 'p1', category_id: 'c-tires-1', category_name: 'АКБ' }, { product_id: 'p2', category_name: 'акб' }],
      [fingerprint('p1'), fingerprint('p2')], categories)
    expect(out.items.map(item => item.changes.category_id)).toEqual(['c-tires-1', 'c-akb'])
  })
})

describe('our products by categories: what the owner sees', () => {
  it('the headline says how much went without AI and how much by AI; the result line is plain words', () => {
    expect(ownSortHeadline(summary())).toBe('Товарів без категорії 2628: без ШІ — 1322, за рішенням ШІ — 578, лишаються без категорії — 189, ще чекають ШІ — 30.')
    expect(ownSortHeadline(summary({ by_ai: 0, unsure: 0, waiting_products: 0 }))).toBe('Товарів без категорії 2628: без ШІ — 1322.')
    expect(ownSortOutcome({ planned: 5, updated: 4, unchanged: 0, skipped: [{ item: 'Шина s', error: 'Товар не знайдено в базі каси' }] }))
      .toBe('категорію поставлено 4 товарам, пропущено 1: Шина s — Товар не знайдено в базі каси')
    expect(ownSortOutcome({ planned: 0, updated: 0, unchanged: 0, skipped: [] })).toBe('записувати нічого: товари вже розкладено')
  })

  it('the card shows categories with counts and a few names, and a note when the model did not answer', () => {
    const html = renderToStaticMarkup(<SiteOwnSortCard summary={summary({ note: 'Помічник відповів не на всі види.' })} moreGroups={5} />)
    expect(html).toContain('Фільтри')
    expect(html).toContain('169')
    expect(html).toContain('Фільтр масляний MANN W79 s')
    expect(html).toContain('і ще 5 категорій')
    expect(html).toContain('Помічник відповів не на всі види.')
    expect(html).toContain('Змінюється лише категорія')
    expect(html.match(/data-site-own-sort-group/g)).toHaveLength(2)
    expect(html).not.toContain('data-site-own-sort-missing')
  })

  it('products with no fitting category are named, not hidden among «лишаються без категорії»', () => {
    const missing = summary({ needs_new: 40, new_names: [{ name: 'Аксесуари', count: 31 }, { name: 'Щітки s', count: 9 }] })
    expect(ownSortMissing(missing)).toBe('Немає підхожої категорії для 40 товарів: ШІ назвав би її «Аксесуари» (31), «Щітки s» (9). Вони лишаються без категорії.')
    expect(ownSortMissing(summary())).toBe('')
    expect(renderToStaticMarkup(<SiteOwnSortCard summary={missing} moreGroups={0} />)).toContain('Немає підхожої категорії для 40 товарів')
  })

  it('every category has a tick; an unticked one is dimmed and its products leave the button number', () => {
    expect(ownSortSelected(summary(), new Set())).toBe(1900)
    expect(ownSortSelected(summary(), new Set(['c-filters']))).toBe(1900 - 169)
    expect(ownSortSelected(summary({ placed: 175 }), new Set(['c-filters', 'c-akb']))).toBe(0)
    const html = renderToStaticMarkup(<SiteOwnSortCard summary={summary()} moreGroups={0} skipped={new Set(['c-akb'])} onToggle={() => undefined} />)
    expect(html.match(/type="checkbox"/g)).toHaveLength(2)
    expect(html).toContain('data-site-own-sort-group="off"')
    expect(html).toContain('aria-label="Записати категорію «АКБ», товарів: 6"')
    expect(html).toContain('Зніміть галочку з категорії, яку записувати не треба')
    // Уже записано: галочки лише показують, що було вибрано.
    expect(renderToStaticMarkup(<SiteOwnSortCard summary={summary()} moreGroups={0} />).match(/disabled=""/g)).toHaveLength(2)
  })

  it('inside the assistant the card has one button with the number of products, and after writing — the result instead', () => {
    const action: SeoAction = { id: 'seo_1', kind: 'own_category_sort', title: 'Категорії для наших товарів: 1900', summary: summary(), more_groups: 0 }
    const open = renderToStaticMarkup(<SeoActionCard action={action} busy={false} loading={false} progress="" onConfirm={() => undefined} onReject={() => undefined} />)
    expect(open).toContain('Підтвердити (1900)')
    expect(open).toContain('data-site-own-sort')
    const done = renderToStaticMarkup(<SeoActionCard action={action} done="категорію поставлено 1900 товарам" busy={false} loading={false} progress="" onConfirm={() => undefined} onReject={() => undefined} />)
    expect(done).toContain('категорію поставлено 1900 товарам')
    expect(done).not.toContain('Підтвердити (')
  })

  it('there is a ready task for it, named so that it is not mistaken for the supplier products strip', () => {
    const quick = SEO_QUICK.find(item => item.label === 'Наші товари по категоріях')
    expect(quick?.text).toContain('наші товари без категорії')
    expect(SEO_QUICK.map(item => item.label)).not.toContain('Розклади по категоріях')
  })

  it('the next message tells the assistant what happened to the card — by its title, without thousands of rows', () => {
    const action: SeoAction = { id: 'seo_1', kind: 'own_category_sort', title: 'Категорії для наших товарів: 1900', summary: summary(), more_groups: 0 }
    const history = seoHistory([{ role: 'user', text: 'розклади' }, { role: 'model', text: 'Підготував.', actions: [action] }], { seo_1: 'категорію поставлено 1900 товарам' })
    expect(history[1].text).toContain('«Категорії для наших товарів: 1900»: категорію поставлено 1900 товарам')
  })
})
