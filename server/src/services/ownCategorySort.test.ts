import { beforeEach, describe, expect, it, vi } from 'vitest'

// 11.12.2026, власник: «у Сайті ШІ-помічник має вміти теж розкладати по категоріях, тільки гібридно, для економії
// токенів: ті товари, які й так зрозуміло що це, наприклад шини чи АКБ, — автосортування, а ті, що незрозуміло, — ШІ».
const sql = vi.hoisted(() => ({ calls: [] as Array<{ text: string; params: any[] }>, products: [] as any[], rules: [] as any[] }))
vi.mock('../db/pg.js', () => ({ pool: { query: async (text: string, params: any[] = []) => {
  sql.calls.push({ text, params })
  if (/FROM products/.test(text)) return { rows: sql.products }
  if (/FROM supplier_category_rules WHERE/.test(text)) return { rows: sql.rules.filter(rule => (params[1] as string[]).includes(rule.key)) }
  return { rows: [], rowCount: 0 }
} } }))
vi.mock('./siteCatalogCategories.js', () => ({ categoryRows: async () => [
  { id: 'c-tires', parent_id: null, name: 'Шини' }, { id: 'c-akb', parent_id: null, name: 'АКБ' }, { id: 'c-filters', parent_id: null, name: 'Фільтри' },
  { id: 'c-cooling', parent_id: null, name: 'Система охолодження' }, { id: 'c-tools', parent_id: null, name: 'Інструмент' },
] }))
import { ownSortGroups, ownSortPlan, proposeOwnSort, splitOwnProducts } from './ownCategorySort.js'
import { categoryOptions } from './supplierCategoryKey.js'
import type { SortModel } from './supplierCategorySort.js'
import { AiExecutionBudget } from './aiExecutionBudget.js'
import { AppError } from '../middleware/errorHandler.js'

const options = categoryOptions([
  { id: 'c-tires', parent_id: null, name: 'Шини' }, { id: 'c-akb', parent_id: null, name: 'АКБ' }, { id: 'c-filters', parent_id: null, name: 'Фільтри' },
  { id: 'c-cooling', parent_id: null, name: 'Система охолодження' }, { id: 'c-tools', parent_id: null, name: 'Інструмент' },
])
const number = (id: string) => options.findIndex(option => option.id === id) + 1
const PRODUCTS = [
  { id: 'p-tire', name: 'Шина 205/55R16 91V ROSAVA s' },
  { id: 'p-akb', name: 'АКБ EXTREME PREMIUM (EXT600) ПРАВ [+] 12V' },
  { id: 'p-filter', name: 'Фільтр масляний MANN W79 LOGAN' },
  { id: 'p-rad-1', name: 'Радиатор отопителя алюминиевый Ланос' },
  { id: 'p-rad-2', name: 'Радиатор отопителя Сенс' },
  { id: 'p-funnel', name: 'Лейка автомобильная металл' },
  { id: 'p-brand', name: 'VALEO VL 700431 Дросельна заслонка' },
]
const savedRules = () => sql.calls.filter(call => /INSERT INTO supplier_category_rules/.test(call.text)).flatMap(call => JSON.parse(call.params[1]) as Array<{ key: string; category_id: string | null }>)
const writes = () => sql.calls.filter(call => /^\s*(UPDATE|DELETE)/i.test(call.text) || /INSERT INTO (?!supplier_category_rules)/i.test(call.text))
/** Модель, що відповідає на рядки «№n | … «вид» …» за таблицею вид → номер категорії. */
function model(answers: Record<string, number | string>, seen: string[] = []): SortModel {
  return { complete: async (_budget, input) => {
    seen.push(input.text)
    const items = input.text.split('\n').map((line, index) => {
      const kind = Object.keys(answers).find(key => line.includes('«' + key + '»'))
      const answer = kind ? answers[kind] : 0
      // Рядок замість номера — «підхожої категорії немає, назвав би її так» (c = -1).
      return typeof answer === 'string' ? { n: index + 1, c: -1, new: answer } : { n: index + 1, c: answer }
    })
    return { text: JSON.stringify({ items }), truncated: false, promptTokens: 100, completionTokens: 20 }
  } }
}
const budget = () => new AiExecutionBudget(60_000)

beforeEach(() => { sql.calls = []; sql.products = PRODUCTS.map(product => ({ ...product })); sql.rules = [] })

describe('our products without a category: the free part first', () => {
  it('a tire, a battery and a filter are placed by the name alone; an unknown kind waits for the model; a brand-first name stays', () => {
    const split = splitOwnProducts(PRODUCTS, options, new Map())
    expect(split.placed).toEqual([
      { product_id: 'p-tire', category_id: 'c-tires' }, { product_id: 'p-akb', category_id: 'c-akb' }, { product_id: 'p-filter', category_id: 'c-filters' },
    ])
    expect([...split.unknown.keys()]).toEqual(['name:радиатор отопителя', 'name:лейка автомобильная'])
    expect(split.unknownProducts).toBe(3)
    expect(split.unsure).toBe(1)
  })

  it('a kind the program already knows is placed by the stored rule, and a rule wins over the algorithm (as for supplier products)', () => {
    const rules = new Map([
      ['name:радиатор отопителя', { category_id: 'c-cooling', wait: false }],
      ['name:фільтр масляний', { category_id: 'c-tools', wait: false }],
      ['name:лейка автомобильная', { category_id: null, wait: false }],
    ])
    const split = splitOwnProducts(PRODUCTS, options, rules)
    expect(split.placed.find(row => row.product_id === 'p-rad-1')?.category_id).toBe('c-cooling')
    expect(split.placed.find(row => row.product_id === 'p-filter')?.category_id).toBe('c-tools')
    expect(split.unknown.size).toBe(0)
    // «Лійка»: помічник колись був не певен — удруге не питаємо, товар лишається без категорії разом із «VALEO …».
    expect(split.unsure).toBe(2)
  })

  it('the card groups: the biggest category first, a few names for the eye', () => {
    const groups = ownSortGroups([{ product_id: 'p-rad-1', category_id: 'c-cooling' }, { product_id: 'p-rad-2', category_id: 'c-cooling' }, { product_id: 'p-tire', category_id: 'c-tires' }], PRODUCTS, options)
    expect(groups.map(group => [group.category, group.count])).toEqual([['Система охолодження', 2], ['Шини', 1]])
    expect(groups[0].samples).toEqual(['Радиатор отопителя алюминиевый Ланос', 'Радиатор отопителя Сенс'])
  })
})

describe('the hybrid run for the site assistant', () => {
  it('the model is asked about KINDS only — never about products the program placed itself — and its answers become rules', async () => {
    const seen: string[] = []
    const { summary, usage } = await proposeOwnSort('t1', { model: model({ 'радиатор отопителя': number('c-cooling') }, seen), budget: budget(), deadline: Date.now() + 60_000 })
    // Два голоси на один запит із двома видами — і жодного слова про шину, АКБ чи фільтр.
    expect(seen).toHaveLength(2)
    expect(seen[0]).toContain('радиатор отопителя')
    expect(seen[0]).toContain('лейка автомобильная')
    expect(seen.join('\n')).not.toMatch(/Шина|АКБ|MANN/)
    expect(usage).toHaveLength(2)
    expect(summary).toMatchObject({ total: 7, placed: 5, by_program: 3, by_ai: 2, unsure: 2, waiting_kinds: 0, waiting_products: 0, asked_kinds: 2 })
    expect(summary.groups[0]).toMatchObject({ category: 'Система охолодження', count: 2 })
    expect(savedRules()).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'name:радиатор отопителя', category_id: 'c-cooling' }),
      expect.objectContaining({ key: 'name:лейка автомобильная', category_id: null }),
    ]))
  })

  it('a clear kind with no fitting category: the products stay without one, and the owner is told which category is missing', async () => {
    const { summary } = await proposeOwnSort('t1', { model: model({ 'радиатор отопителя': number('c-cooling'), 'лейка автомобильная': 'Аксесуари' }), budget: budget(), deadline: Date.now() + 60_000 })
    expect(summary).toMatchObject({ placed: 5, by_ai: 2, unsure: 2, needs_new: 1, new_names: [{ name: 'Аксесуари', count: 1 }] })
    // Плану для запису це не стосується: нової категорії сервер не вигадує й товар у неї не кладе.
    sql.rules = savedRules().map(rule => ({ new_name: null, ...rule }))
    const plan = await ownSortPlan('t1')
    expect(plan.items.map(item => item.product_id)).not.toContain('p-funnel')
    expect(plan.summary).toMatchObject({ needs_new: 0, new_names: [] })
  })

  it('the server writes nothing into products — the catalogue belongs to the till', async () => {
    await proposeOwnSort('t1', { model: model({ 'радиатор отопителя': number('c-cooling') }), budget: budget(), deadline: Date.now() + 60_000 })
    await ownSortPlan('t1')
    expect(writes()).toEqual([])
    expect(sql.calls.find(call => /FROM products/.test(call.text))?.text).toMatch(/category_id IS NULL/)
    expect(sql.calls.find(call => /FROM products/.test(call.text))?.text).toMatch(/is_service/)
  })

  it('the second run costs nothing: the kinds are rules now, and the plan for «Підтвердити» needs no model', async () => {
    sql.rules = [{ key: 'name:радиатор отопителя', category_id: 'c-cooling', new_name: null }, { key: 'name:лейка автомобильная', category_id: null, new_name: null }]
    const seen: string[] = []
    const again = await proposeOwnSort('t1', { model: model({}, seen), budget: budget(), deadline: Date.now() + 60_000 })
    expect(seen).toEqual([])
    expect(again.summary).toMatchObject({ placed: 5, by_program: 5, by_ai: 0, asked_kinds: 0 })
    const plan = await ownSortPlan('t1')
    expect(plan.items).toHaveLength(5)
    expect(plan.items).toContainEqual({ product_id: 'p-rad-2', category_id: 'c-cooling' })
    expect(plan.summary).toMatchObject({ total: 7, placed: 5, unsure: 2, waiting_kinds: 0 })
  })

  it('without the assistant (switched off) the free part still works, and the unknown kinds are reported as waiting', async () => {
    const { summary, usage } = await proposeOwnSort('t1')
    expect(usage).toEqual([])
    expect(summary).toMatchObject({ placed: 3, by_program: 3, by_ai: 0, waiting_kinds: 2, waiting_products: 3, unsure: 1 })
  })

  it('no time left — nothing is asked, the kinds wait for «далі»', async () => {
    const seen: string[] = []
    const { summary } = await proposeOwnSort('t1', { model: model({}, seen), budget: budget(), deadline: Date.now() - 1 })
    expect(seen).toEqual([])
    expect(summary).toMatchObject({ placed: 3, waiting_kinds: 2, asked_kinds: 0 })
  })

  it('the model failed — the free part is still proposed, with a note; a timeout of the whole request is not swallowed', async () => {
    const broken: SortModel = { complete: async () => { throw new Error('529') } }
    const { summary } = await proposeOwnSort('t1', { model: broken, budget: budget(), deadline: Date.now() + 60_000 })
    expect(summary).toMatchObject({ placed: 3, by_ai: 0, waiting_kinds: 2 })
    expect(summary.note).toContain('не на всі види')
    const late: SortModel = { complete: async () => { throw new AppError('AI_TIMEOUT', 'пізно', 504) } }
    await expect(proposeOwnSort('t1', { model: late, budget: budget(), deadline: Date.now() + 60_000 })).rejects.toMatchObject({ code: 'AI_TIMEOUT' })
  })
})
