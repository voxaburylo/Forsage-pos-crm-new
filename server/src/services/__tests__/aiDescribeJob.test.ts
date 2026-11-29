import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const query = vi.hoisted(() => vi.fn())
vi.mock('../../db/pg.js', () => ({ pool: { query } }))
vi.mock('../../db/supabase.js', () => ({ db: {} }))
import { AiExecutionBudget } from '../aiExecutionBudget.js'
import { createJobSchema, estimateJob, processChunk } from '../aiJobService.js'
import { describeLine, describeSystemPrompt, judgeDescribe, missingFields, parseDescribeReply, specTemplateFor, type DescribeFacts } from '../aiDescribeJob.js'
import { SERVER_SPEC_TEMPLATES } from '../aiSpecTemplates.js'
import { PREPARE_BULK_JOB_RULE, PREPARE_BULK_JOB_TOOL } from '../aiBulkJobTool.js'

// 29.11.2026, слово власника: «через помічника не можемо взяти 1000 товарів і зробити до них опис і характеристики,
// він пише, що так не може». Тепер це фонова задача; головне — модель не може дописати в картку те, чого немає в даних.
const battery = (over: Partial<DescribeFacts> = {}): DescribeFacts => ({
  name: 'Акумулятор Varta Blue Dynamic 60Ah 540A 12V (+ справа) D24', sku: 'D24', brand: 'Varta', category: 'АКБ', unit: 'шт', oem: null,
  specs: {}, specsObject: {}, crosses: [], notes: null, ...over,
})

describe('describe job: templates are the same as the product card', () => {
  it('the server copy has exactly the web keys, labels and options', async () => {
    // Шаблони вебу — той самий файл, що показує картка товару.
    const { SPEC_TEMPLATES } = await import(new URL('../../../../apps/web/src/features/products/productSpecs.ts', import.meta.url).href) as { SPEC_TEMPLATES: Array<{ match: string[]; template: { fields: Array<{ key: string; label: string; type: string; unit?: string; options?: string[] }> } }> }
    expect(SERVER_SPEC_TEMPLATES.map(row => ({ match: row.match, fields: row.fields.map(field => [field.key, field.label, field.type, field.unit ?? null, field.options ?? null]) })))
      .toEqual(SPEC_TEMPLATES.map(row => ({ match: [...row.match], fields: row.template.fields.map(field => [field.key, field.label, field.type, field.unit ?? null, field.options ? [...field.options] : null]) })))
    expect(specTemplateFor('АКБ')?.fields.map(field => field.key)).toContain('capacity')
    expect(specTemplateFor('Щітки склоочисника')).toBeNull()
  })

  it('asks only for the empty fields and never sends prices', () => {
    const facts = battery({ specsObject: { capacity: '60' }, specs: { capacity: '60' } })
    expect(missingFields(specTemplateFor('АКБ'), facts.specsObject).map(field => field.key)).not.toContain('capacity')
    const line = describeLine(3, facts, specTemplateFor('АКБ'))
    expect(line).toContain('№3 | назва: Акумулятор Varta')
    expect(line).toContain('опис: потрібен')
    expect(line).toContain('cca (Пусковий струм, А)')
    expect(line).not.toMatch(/ціна|закуп|грн/i)
    expect(describeLine(1, battery({ notes: 'Є опис' }), null)).toContain('опис: вже є, не пиши')
    expect(describeSystemPrompt()).toContain('НЕ ВИГАДУЙ')
  })
})

describe('describe job: the program checks every card itself', () => {
  const template = specTemplateFor('АКБ')

  it('a description and fields taken from the name are ready to apply', () => {
    const verdict = judgeDescribe(battery(), template, {
      notes: 'Акумулятор Varta Blue Dynamic ємністю 60 Ач і пусковим струмом 540 А для легкових авто з напругою 12 В.',
      specs: { capacity: '60', cca: '540', voltage: '12', polarity: 'Зворотна (+ справа)' },
    })
    expect(verdict.state).toBe('proposed')
    expect(verdict.fields).toEqual({ notes: expect.stringContaining('Varta'), specs: { capacity: '60', cca: '540', voltage: '12', polarity: 'Зворотна (+ справа)' } })
  })

  it('an invented number, size or brand makes the card «suspicious», with the reason', () => {
    const verdict = judgeDescribe(battery(), template, { notes: 'Акумулятор Varta 60 Ач, гарантія 24 місяці, підходить для Toyota Camry і має ресурс до 5 років.', specs: { length: '242' } })
    expect(verdict.state).toBe('suspicious')
    expect(verdict.note).toContain('гарантія')
    expect(verdict.note).toContain('toyota')
    expect(verdict.note).toContain('Довжина: числа 242 немає в даних товару')
  })

  it('never rewrites a description or a filled field; unknown keys and options outside the list are dropped', () => {
    const verdict = judgeDescribe(battery({ notes: 'Написав власник', specsObject: { capacity: '60' } }), template,
      { notes: 'Новий опис товару, який мав би замінити старий опис власника в картці товару.', specs: { capacity: '70', price: '100', technology: 'Літій' } })
    expect(verdict.state).toBe('unchanged')
    expect(verdict.fields).toBeNull()
    expect(verdict.note).toContain('немає серед варіантів')
  })

  it('«Так/Ні» and words not seen in the data wait for a person', () => {
    const verdict = judgeDescribe(battery(), template, { notes: '', specs: { start_stop: 'Так', technology: 'AGM' } })
    expect(verdict.state).toBe('suspicious')
    expect(verdict.note).toContain('«Так» — перевірте вручну')
    expect(verdict.note).toContain('«AGM» не видно з даних товару')
  })

  it('a too short text is dropped; a model that skipped the card means «no change»', () => {
    expect(judgeDescribe(battery(), template, { notes: 'Акумулятор.', specs: {} }).state).toBe('unchanged')
    expect(judgeDescribe(battery(), template, undefined).state).toBe('unchanged')
  })

  it('model reply: JSON only for this batch', () => {
    const replies = parseDescribeReply('```json\n{"items":[{"n":1,"notes":"A","specs":{"capacity":"60"}},{"n":9,"notes":"X"}]}\n```', new Set([1]))
    expect([...replies.keys()]).toEqual([1])
    expect(() => parseDescribeReply('не можу', new Set([1]))).toThrow()
  })
})

describe('describe job: creating and running', () => {
  beforeEach(() => { query.mockReset() })

  it('only our products, «in stock» or «all»; name jobs cannot use «in stock»', () => {
    expect(createJobSchema.safeParse({ target: 'products', task: 'describe', filter: 'in_stock' }).success).toBe(true)
    expect(createJobSchema.safeParse({ target: 'supplier_offers', task: 'describe', filter: 'all' }).success).toBe(false)
    expect(createJobSchema.safeParse({ target: 'products', task: 'describe', filter: 'messy_names' }).success).toBe(false)
    expect(createJobSchema.safeParse({ target: 'products', task: 'cleanup', filter: 'in_stock' }).success).toBe(false)
    expect(estimateJob(1000, 'describe').minutes).toBe(13)
    expect(estimateJob(1000, 'describe').cost_usd).toBeGreaterThan(estimateJob(1000, 'cleanup').cost_usd)
  })

  it('a batch: cards that need nothing skip the model; the verdict and fields are stored, cards are not touched', async () => {
    query.mockImplementation(async (sql: string) => String(sql).includes('FROM products p') ? { rows: [
      { id: 'p1', name: 'Акумулятор Varta 60Ah 540A', sku: 'D24', unit: 'шт', oem_number: null, specs: {}, notes: null, brand: 'Varta', category: 'АКБ', crosses: null },
      { id: 'p2', name: 'Щітка склоочисника Bosch 600 мм', sku: '3397', unit: 'шт', oem_number: null, specs: {}, notes: 'Є опис', brand: 'Bosch', category: 'Щітки', crosses: null },
    ] } : { rows: [], rowCount: 1 })
    const model = { complete: vi.fn(async () => ({ text: '{"items":[{"n":1,"notes":"Акумулятор Varta ємністю 60 Ач і пусковим струмом 540 А для легкових автомобілів.","specs":{"capacity":"60","cca":"540"}}]}', truncated: false, promptTokens: 500, completionTokens: 300 })) }
    const budget = new AiExecutionBudget(10_000)
    await processChunk({ id: 'job', task: 'describe', tenant_id: 'shop' }, [
      { item_key: 'p1', seq: 1, old_name: 'Акумулятор Varta 60Ah 540A', sku: 'D24' }, { item_key: 'p2', seq: 2, old_name: 'Щітка', sku: '3397' },
    ], model, budget)
    budget.dispose()
    expect(model.complete.mock.calls[0][1].text.split('\n')).toHaveLength(1)
    const writes = query.mock.calls.filter(call => String(call[0]).startsWith('UPDATE ai_job_items SET state = $3, new_fields'))
    expect(writes.map(call => [call[1][1], call[1][2]])).toEqual([['p2', 'unchanged'], ['p1', 'proposed']])
    expect(JSON.parse(writes[1][1][3])).toEqual({ notes: expect.any(String), specs: { capacity: '60', cca: '540' } })
    expect(query.mock.calls.some(call => /UPDATE products/.test(String(call[0])))).toBe(false)
  })

  it('the chat knows it can do this and does not say «I cannot»', () => {
    expect(PREPARE_BULK_JOB_TOOL.description).toContain('ОПИС І ХАРАКТЕРИСТИКИ')
    expect(PREPARE_BULK_JOB_RULE).toContain('НЕ кажи, що не можеш')
    const migration = readFileSync(new URL('../../../../supabase/migrations/20261129120000_ai_describe_job.sql', import.meta.url), 'utf8')
    expect(migration).toContain("'describe'")
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS new_fields jsonb')
  })
})
