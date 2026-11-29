import { pool } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'
import { factProblems, factsText, latinWordsIn, numbersIn, type ProductFacts } from './siteTextGuard.js'
import { specTemplateFor, type ServerSpecTemplate, type SpecTemplateField } from './aiSpecTemplates.js'

/**
 * 29.11.2026, слово власника: «через помічника не можемо взяти 1000 товарів і зробити до них опис і характеристики —
 * він пише, що так не може». Фонова задача тепер уміє «опис і характеристики» НАШИХ товарів.
 *
 * Правила (ті самі, що в усього помічника):
 *  - опис пишеться лише в картку БЕЗ опису (поле «Примітки»); написане людиною не переписується;
 *  - характеристики — лише поля шаблону категорії (їх показує картка) і лише ПОРОЖНІ; заповнене не чіпається;
 *  - нічого не вигадується: кожне число, розмір і латинська назва мають бути в даних товару (назва, артикул, бренд,
 *    категорія, наявні характеристики, номери-аналоги). Чого в даних немає — модель лишає порожнім;
 *  - програма перевіряє кожну картку сама; сумнівне йде власнику окремим списком; у картки — лише після «Застосувати».
 */
export const DESCRIBE_CHUNK = 20
export const NOTES_MIN = 60, NOTES_MAX = 1200

export type DescribeFacts = ProductFacts & { notes: string | null; specsObject: Record<string, string> }
export type DescribeFields = { notes?: string; specs?: Record<string, string> }
export type DescribeVerdict = { state: 'proposed' | 'suspicious' | 'unchanged'; fields: DescribeFields | null; note: string | null }

const emptyText = (value: unknown) => typeof value !== 'string' || !value.trim()

function specsObject(raw: unknown): Record<string, string> {
  let value = raw
  if (typeof value === 'string') { try { value = JSON.parse(value) } catch { value = {} } }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) if (item != null && String(item).trim()) out[key] = String(item).trim()
  return out
}

/** Дані товарів із хмарної копії: назва, артикул, бренд, категорія, характеристики, аналоги, наявний опис. */
export async function loadDescribeFacts(tenantId: string, ids: string[]): Promise<Map<string, DescribeFacts>> {
  const { rows } = await pool.query(
    `SELECT p.id::text AS id, p.name, p.sku, p.unit, p.oem_number, p.specs, p.notes, b.name AS brand, c.name AS category,
            (SELECT array_agg(x.cross ORDER BY x.cross) FROM (SELECT COALESCE(n.brand || ' ', '') || n.number AS cross FROM product_cross_numbers n WHERE n.product_id = p.id AND n.tenant_id = p.tenant_id AND n.deleted_at IS NULL ORDER BY n.is_verified DESC, n.number LIMIT 12) x) AS crosses
       FROM products p LEFT JOIN brands b ON b.id = p.brand_id AND b.tenant_id = p.tenant_id LEFT JOIN categories c ON c.id = p.category_id AND c.tenant_id = p.tenant_id
      WHERE p.tenant_id = $1 AND p.deleted_at IS NULL AND p.id = ANY($2::uuid[])`, [tenantId, ids])
  return new Map(rows.map((row: any) => {
    const specs = specsObject(row.specs)
    return [row.id, { name: String(row.name), sku: row.sku && !/^AUTO-/i.test(row.sku) ? String(row.sku) : null, brand: row.brand, category: row.category,
      unit: row.unit, oem: row.oem_number, specs, specsObject: specs, crosses: Array.isArray(row.crosses) ? row.crosses : [], notes: row.notes ?? null }]
  }))
}

/** Поля шаблону, які в картці ще порожні: лише їх просимо заповнити. */
export function missingFields(template: ServerSpecTemplate | null, specs: Record<string, string>): SpecTemplateField[] {
  return (template?.fields ?? []).filter(field => emptyText(specs[field.key]))
}

const fieldHint = (field: SpecTemplateField) => field.key + ' (' + field.label + (field.unit ? ', ' + field.unit : '') + (field.options ? ': ' + field.options.join(' | ') : '') + ')'

/** Один рядок товару для моделі. Закупка, ціна й постачальник сюди не потрапляють. */
export function describeLine(seq: number, facts: DescribeFacts, template: ServerSpecTemplate | null): string {
  const known = Object.entries(facts.specsObject).map(([key, value]) => key + '=' + value).join('; ')
  const fields = missingFields(template, facts.specsObject)
  return [`№${seq}`, `назва: ${facts.name.replace(/\s+/g, ' ').trim()}`, facts.sku ? `артикул: ${facts.sku}` : '', facts.brand ? `бренд: ${facts.brand}` : '',
    facts.category ? `категорія: ${facts.category}` : '', facts.oem ? `OE: ${facts.oem}` : '', known ? `характеристики: ${known}` : '',
    facts.crosses?.length ? `аналоги: ${facts.crosses.slice(0, 12).join(', ')}` : '',
    emptyText(facts.notes) ? 'опис: потрібен' : 'опис: вже є, не пиши',
    fields.length ? 'заповни поля: ' + fields.map(fieldHint).join('; ') : 'поля: немає'].filter(Boolean).join(' | ')
}

export function describeSystemPrompt(): string {
  return [
    'Ти — продавець-консультант магазину автозапчастин «Форсаж» (Україна). Пишеш для карток товарів у програмі магазину.',
    'Для кожного товару зі списку:',
    '1) Якщо написано «опис: потрібен» — коротко й по-людськи, українською, 2–4 речення (60–600 знаків): що це за товар, для чого він, на яке авто чи для якого вузла, головні характеристики. Лише з даних товару в рядку.',
    '2) Якщо є «заповни поля» — заповни ТІЛЬКИ ті поля, значення яких прямо видно з даних товару (назва, артикул, бренд, категорія, характеристики, аналоги). Для полів із варіантами пиши рівно один варіант із переліку. Числа — без одиниць.',
    'НЕ ВИГАДУЙ: жодного числа, розміру, обʼєму, моделі авто, стандарту чи бренду, якого немає в даних. Не знаєш — лиши поле порожнім (не включай його). Без ціни, гарантії, «найкращий», «оригінал», країни виробництва, якщо цього немає в даних.',
    'Товар, про який нічого певного сказати не можна, — пропусти.',
    'Поверни ЛИШЕ JSON без Markdown: {"items":[{"n":<номер>,"notes":"<опис або порожньо>","specs":{"<ключ поля>":"<значення>"}}]}.',
  ].join('\n')
}

export function parseDescribeReply(text: string, allowed: ReadonlySet<number>): Map<number, { notes: unknown; specs: unknown }> {
  const body = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  const start = body.indexOf('{'), end = body.lastIndexOf('}')
  if (start < 0 || end <= start) throw new AppError('AI_INVALID_RESPONSE', 'ШІ повернув не JSON', 422)
  const parsed = JSON.parse(body.slice(start, end + 1)) as { items?: unknown }
  const out = new Map<number, { notes: unknown; specs: unknown }>()
  for (const row of Array.isArray(parsed.items) ? parsed.items : []) {
    const n = Number((row as { n?: unknown })?.n)
    if (!Number.isInteger(n) || !allowed.has(n) || out.has(n)) continue
    out.set(n, { notes: (row as { notes?: unknown }).notes, specs: (row as { specs?: unknown }).specs })
  }
  return out
}

const plainNumber = (value: string) => /^\d+(?:[.,]\d+)?$/.test(value.trim())
const lowerStem = (word: string) => word.toLowerCase().slice(0, 5)

/**
 * Перевірка одного поля характеристики програмою. null — поле годиться; рядок — причина, чому воно сумнівне.
 * Число має бути в даних товару; варіант зі словами — має збігатися з переліком і бути видним у даних.
 */
export function specProblem(field: SpecTemplateField, value: string, facts: DescribeFacts): string | null {
  const source = factsText(facts), lower = source.toLowerCase()
  const known = new Set(numbersIn(source))
  const numbersOk = (text: string) => numbersIn(text).every(number => known.has(number) || source.replace(/[\s./_-]/g, '').includes(number.replace('.', '')))
  if (field.type === 'number') {
    if (!plainNumber(value)) return 'не число'
    return numbersOk(value) ? null : 'числа ' + value + ' немає в даних товару'
  }
  if (field.type === 'select') {
    if (/\d/.test(value)) return numbersOk(value) ? null : 'числа з «' + value + '» немає в даних товару'
    // «Так/Ні» з назви не видно — це рішення людини.
    if (/^(так|ні)$/i.test(value)) return '«' + value + '» — перевірте вручну'
    const words = value.split(/[\s/]+/).filter(word => word.length >= 3)
    return words.some(word => lower.includes(lowerStem(word))) ? null : '«' + value + '» не видно з даних товару'
  }
  if (!numbersOk(value)) return 'число, якого немає в даних товару'
  const strangers = latinWordsIn(value).filter(word => !lower.includes(word))
  return strangers.length ? 'назви, яких немає в даних: ' + strangers.slice(0, 3).join(', ') : null
}

function matchOption(field: SpecTemplateField, value: string): string | null {
  if (!field.options) return value
  const key = (text: string) => text.toLowerCase().replace(/\s+/g, '').replace(',', '.')
  return field.options.find(option => key(option) === key(value)) ?? null
}

/** Перевірка відповіді моделі для однієї картки. Опис — лише в порожнє поле; характеристики — лише порожні поля шаблону. */
export function judgeDescribe(facts: DescribeFacts, template: ServerSpecTemplate | null, reply: { notes: unknown; specs: unknown } | undefined): DescribeVerdict {
  if (!reply) return { state: 'unchanged', fields: null, note: null }
  const fields: DescribeFields = {}
  const doubts: string[] = [], dropped: string[] = []
  if (emptyText(facts.notes) && typeof reply.notes === 'string' && reply.notes.trim()) {
    const notes = reply.notes.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    if (notes.length < NOTES_MIN) dropped.push('опис закороткий')
    else {
      if (notes.length > NOTES_MAX) doubts.push('опис задовгий (' + notes.length + ' знаків)')
      fields.notes = notes.slice(0, NOTES_MAX)
    }
    if (fields.notes) doubts.push(...factProblems(facts, fields.notes).map(problem => 'опис: ' + problem))
  }
  const open = new Map(missingFields(template, facts.specsObject).map(field => [field.key, field]))
  const specs: Record<string, string> = {}
  if (reply.specs && typeof reply.specs === 'object' && !Array.isArray(reply.specs)) {
    for (const [key, raw] of Object.entries(reply.specs as Record<string, unknown>)) {
      const field = open.get(key)
      const text = raw == null ? '' : String(raw).replace(/\s+/g, ' ').trim()
      if (!field || !text) continue
      if (text.length > 200) { dropped.push(field.label + ': задовге'); continue }
      const value = matchOption(field, text)
      if (value === null) { dropped.push(field.label + ': «' + text + '» немає серед варіантів'); continue }
      const problem = specProblem(field, value, facts)
      if (problem) doubts.push(field.label + ': ' + problem)
      specs[key] = value
    }
  }
  if (Object.keys(specs).length) fields.specs = specs
  if (!fields.notes && !fields.specs) return { state: 'unchanged', fields: null, note: dropped.length ? dropped.join('; ').slice(0, 500) : null }
  const note = [...doubts, ...dropped.map(text => 'не взято — ' + text)].join('; ').slice(0, 500) || null
  return { state: doubts.length ? 'suspicious' : 'proposed', fields, note }
}

export { specTemplateFor }
