import { businessDateKey, businessDateRangeUtc } from '@/lib/businessDate'
import { desktopBridge } from '@/lib/desktopBridge'

/**
 * «Аналітика → Замовлення» і «Що потребує уваги» (12.12.2026, слово власника «виконуй все по аналітиці»).
 * Рахує головний ПК зі своєї бази (apps/desktop/src/repositories/orders/orderAnalytics.ts — типи тут ті самі);
 * у браузері — через головний ПК, коли він на звʼязку. Суми — копійки.
 */
export type OrderStage = 'drafts' | 'to_order' | 'ordered' | 'ready' | 'in_work'

export interface OrderAnalyticsReport {
  period: { from: string; to: string }
  summary: {
    created: number; created_sum: number
    drafts: number; drafts_sum: number
    handed: number; handed_sum: number
    handed_profit: number | null
    profit_unknown_lines: number
    canceled: number; canceled_sum: number
    prepayments: number; prepayments_sum: number
  }
  stages: Array<{ stage: OrderStage; orders: number; sum: number }>
  days: Array<{ day: string; created: number; created_sum: number; handed: number; handed_sum: number }>
  /** days/timed — середній строк від «замовлено» до «приїхало» з історії станів головного ПК (17.12.2026); стара каса їх не надсилає. */
  suppliers: Array<{ supplier: string; lines: number; qty: number; buy_sum: number; waiting: number; days?: number | null; timed?: number }>
  managers: Array<{ manager: string; orders: number; sum: number; handed: number; handed_sum: number; profit: number | null }>
  sources: Array<{ source: string; orders: number; sum: number }>
}

export interface OrderAttention {
  ready: { orders: number; sum: number }
  to_order: { orders: number; lines: number }
  ordered: { orders: number; lines: number; late_lines: number }
  negative_products: number
  open_shifts: number
}

export type OrderPeriod = 'today' | 'week' | 'month' | 'custom'
export const ORDER_PERIODS: ReadonlyArray<{ id: OrderPeriod; label: string }> = [
  { id: 'today', label: 'Сьогодні' }, { id: 'week', label: '7 днів' }, { id: 'month', label: 'Цей місяць' }, { id: 'custom', label: 'Свої дати' },
]

/** Межі періоду київськими датами; «свої дати» — як ввели (порядок виправляємо). */
export function orderPeriodRange(period: OrderPeriod, custom: { from: string; to: string }, now = new Date()): { from: string; to: string } {
  const today = businessDateKey(now)
  if (period === 'today') return { from: today, to: today }
  if (period === 'week') {
    const start = new Date(`${today}T12:00:00.000Z`)
    start.setUTCDate(start.getUTCDate() - 6)
    return { from: start.toISOString().slice(0, 10), to: today }
  }
  if (period === 'month') return { from: `${today.slice(0, 8)}01`, to: today }
  const from = custom.from || today, to = custom.to || from
  return from <= to ? { from, to } : { from: to, to: from }
}

export const STAGE_LABELS: Record<OrderStage, string> = {
  drafts: 'Чернетки', to_order: 'Треба замовити', ordered: 'Замовлено постачальнику', ready: 'До видачі', in_work: 'В роботі',
}
/** Куди веде клік по стану: вкладка списку замовлень або «Замовити постачальникам». */
export const STAGE_LINKS: Record<OrderStage, string> = {
  drafts: '/orders?tab=drafts', to_order: '/supplier-order', ordered: '/orders?tab=active', ready: '/orders?tab=ready', in_work: '/orders?tab=active',
}

const SOURCE_LABELS: Record<string, string> = {
  walk_in: 'Магазин', phone: 'Телефон', mobile_draft: 'Телефон (бланк)', messenger: 'Месенджер', telegram_bot: 'Telegram', site: 'Сайт',
}
export const sourceLabel = (source: string) => SOURCE_LABELS[source] ?? source

/** Чи може цей компʼютер порахувати звіт (каса, ПК менеджера або браузер через головний ПК). */
export const orderAnalyticsAvailable = () => Boolean(desktopBridge()?.orders?.analytics)

export async function loadOrderAnalytics(range: { from: string; to: string }): Promise<OrderAnalyticsReport> {
  const load = desktopBridge()?.orders?.analytics
  if (!load) throw new Error('Звіт рахує головний ПК — зараз немає звʼязку з ним')
  return await load({ period: range, range: businessDateRangeUtc(range.from, range.to) }) as OrderAnalyticsReport
}

export async function loadOrderAttention(): Promise<OrderAttention | null> {
  const load = desktopBridge()?.orders?.attention
  return load ? await load() as OrderAttention : null
}

const hryvnia = (kopecks: number) => Math.round(kopecks) / 100

/** Excel: кожна таблиця звіту — окремий аркуш, гривні числами. */
export function orderAnalyticsSheets(report: OrderAnalyticsReport): Array<{ name: string; rows: Array<Record<string, string | number>> }> {
  const s = report.summary
  const summary: Array<Record<string, string | number>> = [
    { Показник: 'Нових замовлень', Кількість: s.created, 'Сума, грн': hryvnia(s.created_sum) },
    { Показник: 'Видано', Кількість: s.handed, 'Сума, грн': hryvnia(s.handed_sum) },
    ...(s.handed_profit === null ? [] : [{ Показник: 'Прибуток з виданого', Кількість: '', 'Сума, грн': hryvnia(s.handed_profit) }]),
    { Показник: 'Скасовано', Кількість: s.canceled, 'Сума, грн': hryvnia(s.canceled_sum) },
    { Показник: 'Отримано передоплат', Кількість: s.prepayments, 'Сума, грн': hryvnia(s.prepayments_sum) },
    { Показник: 'Нових чернеток', Кількість: s.drafts, 'Сума, грн': hryvnia(s.drafts_sum) },
  ]
  return [
    { name: 'Підсумок', rows: summary },
    { name: 'Стан зараз', rows: report.stages.map(row => ({ Стан: STAGE_LABELS[row.stage], Замовлень: row.orders, 'Сума, грн': hryvnia(row.sum) })) },
    { name: 'По днях', rows: report.days.map(row => ({ День: row.day, Нових: row.created, 'Нових, грн': hryvnia(row.created_sum), Видано: row.handed, 'Видано, грн': hryvnia(row.handed_sum) })) },
    { name: 'Постачальники', rows: report.suppliers.map(row => ({ Постачальник: row.supplier, Позицій: row.lines, Кількість: row.qty, 'Закупка, грн': hryvnia(row.buy_sum), 'Ще не приїхало': row.waiting, 'Везе, днів (середнє)': row.days ?? '', 'Виміряно позицій': row.timed ?? '' })) },
    { name: 'Менеджери', rows: report.managers.map(row => ({ Менеджер: row.manager, Замовлень: row.orders, 'Сума, грн': hryvnia(row.sum), Видано: row.handed, 'Видано, грн': hryvnia(row.handed_sum),
      ...(row.profit === null ? {} : { 'Прибуток, грн': hryvnia(row.profit) }) })) },
    { name: 'Джерела', rows: report.sources.map(row => ({ Джерело: sourceLabel(row.source), Замовлень: row.orders, 'Сума, грн': hryvnia(row.sum) })) },
  ]
}
