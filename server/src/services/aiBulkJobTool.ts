import { SchemaType, type FunctionDeclaration } from './aiClaude.js'
import { db } from '../db/supabase.js'
import { AppError } from '../middleware/errorHandler.js'
import { isAiBudgetError, type AiExecutionBudget } from './aiExecutionBudget.js'

/**
 * Інструмент чату «prepare_bulk_job» — фонова задача на сервері (винесено з aiService.ts 29.11.2026, правило власника
 * «ділити великі файли»). 26.11.2026: порядок у назвах і переклад; 29.11.2026: «опис і характеристики» наших товарів
 * (власник: «не можемо взяти 1000 товарів і зробити до них опис і характеристики — він пише, що не може»).
 */
export const PREPARE_BULK_JOB_TOOL: FunctionDeclaration = {
  name: 'prepare_bulk_job',
  description: 'ФОНОВА ЗАДАЧА на сервері для ВСІХ відповідних товарів одразу — без сторінок по 200: порядок у назвах і/або переклад (наших товарів або товарів постачальника за API), а також ОПИС І ХАРАКТЕРИСТИКИ наших товарів (task=describe: опис у порожнє поле «Примітки» й порожні поля характеристик за категорією, лише з даних товару). Нічого не змінює в картках: сервер готує пропозиції, власник переглядає й застосовує їх у «Фонових задачах» над чатом. Використовуй, коли просять зробити щось для «усіх», «весь каталог», «товари Омеги/GPL», «1000 товарів» чи товарів більше ніж на одну сторінку.',
  parameters: {
    type: SchemaType.OBJECT,
    properties: {
      target: { type: SchemaType.STRING, description: 'products — наші товари | supplier_offers — товари постачальника за API (Омега, GPL)' },
      task: { type: SchemaType.STRING, description: 'cleanup — порядок у назвах | translate — переклад українською | cleanup_translate — обидва | describe — опис і характеристики (лише products)' },
      filter: { type: SchemaType.STRING, description: 'Для назв: messy_names — лише «брудні» (за замовч.) | russian_names — лише російські | all — усі. Для describe: in_stock — лише в наявності (за замовч.) | all — усі' },
      supplier: { type: SchemaType.STRING, description: 'Для supplier_offers: назва постачальника (Омега, GPL)' },
      category: { type: SchemaType.STRING, description: 'Для describe, необовʼязково: назва категорії з list_categories («Акумулятори»), якщо просять лише її' },
    },
    required: ['target', 'task'],
  },
}

export const PREPARE_BULK_JOB_RULE = '- ФОНОВА ЗАДАЧА (26.11.2026, 29.11.2026): коли просять навести порядок у назвах чи перекласти, АБО зробити опис і характеристики для багатьох товарів (усіх, весь каталог, категорію, «1000 товарів», товари постачальника Омега/GPL) — НЕ гортай сторінки й НЕ кажи, що не можеш, а виклич prepare_bulk_job (target, task, filter; для опису task=describe, filter=in_stock або all, category за потреби). Вона нічого не змінює: лише готує задачу на сервері, задача запускається сама. Скажи власнику кількість, орієнтовну вартість і час і що результат зʼявиться у «Фонових задачах» над чатом. Опис пишеться лише туди, де його немає, характеристики — лише в порожні поля шаблону категорії; вигаданого програма не пропускає. Сторінки list_products_page + update_products_bulk — для кількох конкретних товарів чи однієї сторінки.'

type Ctx = { tenantId: string; userId: string | null | undefined; role: unknown; budget: AiExecutionBudget }

async function findOne(ctx: Ctx, table: 'supplier_api_connections' | 'categories', wanted: string): Promise<{ id: string } | { error: string }> {
  const lower = wanted.toLocaleLowerCase('uk-UA')
  if (table === 'supplier_api_connections') {
    const { data } = await ctx.budget.run(signal => db.from('supplier_api_connections').select('id, name, provider').eq('tenant_id', ctx.tenantId).abortSignal(signal))
    const found = (data ?? []).filter((row: any) => !lower || String(row.name).toLocaleLowerCase('uk-UA').includes(lower) || String(row.provider).includes(lower.replace('омега', 'omega')))
    if (found.length !== 1) return { error: found.length ? 'Уточніть постачальника: ' + found.map((row: any) => row.name).join(', ') : 'Постачальника за API не знайдено' }
    return { id: found[0].id }
  }
  const { data } = await ctx.budget.run(signal => db.from('categories').select('id, name').eq('tenant_id', ctx.tenantId).is('deleted_at', null).abortSignal(signal))
  const rows = (data ?? []) as Array<{ id: string; name: string }>
  const exact = rows.filter(row => row.name.toLocaleLowerCase('uk-UA') === lower)
  const found = exact.length ? exact : rows.filter(row => row.name.toLocaleLowerCase('uk-UA').includes(lower))
  if (found.length !== 1) return { error: found.length ? 'Уточніть категорію: ' + found.slice(0, 10).map(row => row.name).join(', ') : 'Категорію «' + wanted + '» не знайдено' }
  return { id: found[0].id }
}

/** Фонова задача лише готується й одразу запускається (власник сам попросив у чаті); картки не змінюються до «Застосувати». */
export async function prepareBulkJob(ctx: Ctx, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!['owner', 'admin'].includes(String(ctx.role ?? ''))) return { error: 'Фонові задачі готує й запускає власник або адміністратор.' }
  if (!ctx.userId) return { error: 'Невідомий користувач' }
  const userId = ctx.userId
  try {
    const { createJob, createJobSchema, changeJobStatus } = await import('./aiJobService.js')
    let connectionId: string | undefined, categoryId: string | undefined
    if (args?.target === 'supplier_offers') {
      const found = await findOne(ctx, 'supplier_api_connections', String(args?.supplier ?? '').trim())
      if ('error' in found) return found
      connectionId = found.id
    }
    const describe = args?.task === 'describe'
    if (describe && typeof args?.category === 'string' && args.category.trim()) {
      const found = await findOne(ctx, 'categories', args.category.trim())
      if ('error' in found) return found
      categoryId = found.id
    }
    const filter = args?.filter ?? (describe ? 'in_stock' : 'messy_names')
    const parsed = createJobSchema.safeParse({ target: args?.target, task: args?.task, filter, connection_id: connectionId, category_id: categoryId })
    if (!parsed.success) return { error: parsed.error.issues.map(issue => issue.message).join('; ') }
    const job = await ctx.budget.run(() => createJob(ctx.tenantId, userId, parsed.data))
    // 26.11.2026, власник: «дав завдання виправити — чекав 5 хв, 0%»: задача стояла «готова до запуску». Власник сам
    // попросив у чаті — це і є згода: запускаємо одразу. Картки однаково не змінюються до перегляду й «Застосувати».
    const started = job.total > 0 ? await ctx.budget.run(() => changeJobStatus(ctx.tenantId, job.id, 'start')).then(() => true, () => false) : false
    return { prepared: true, started, title: job.title, total: job.total, estimate_cost_usd: job.estimate.cost_usd, estimate_minutes: job.estimate.minutes,
      hint: started
        ? 'Задачу запущено на сервері. Скажи власнику коротко: скільки товарів, орієнтовна вартість і час; що хід видно у «Фонових задачах» над чатом; що картки НЕ змінюються, доки він не перегляне готові пропозиції й не натисне «Застосувати». Не перелічуй товари в чаті.'
        : 'Задачу підготовлено, але не запущено. Скажи власнику: запуск — кнопка «Запустити» у «Фонових задачах» над чатом.' }
  } catch (e: any) {
    if (isAiBudgetError(e)) throw e
    return { error: e instanceof AppError ? e.message : 'Не вдалося підготувати задачу' }
  }
}
