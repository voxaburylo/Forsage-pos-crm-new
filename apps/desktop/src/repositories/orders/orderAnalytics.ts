import type { LocalDatabase } from '../../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../../db/localTypes'
import { normalizeReportDateRange } from '../../lib/reportDateRange'
import { orderStatusFromItems } from './orderItemReadiness'

/**
 * «Аналітика → Замовлення» і «Що потребує уваги» з бази головного ПК (12.12.2026, слово власника «виконуй все по
 * аналітиці» на план: підсумок за період, де зараз замовлення, по днях, по постачальниках, менеджерах і джерелах).
 * Лише читання. Суми — копійки.
 *
 * Що як рахується (і чого програма не знає):
 *  - «Нові» — оформлені замовлення (не чернетки) за датою створення.
 *  - «Видано» — замовлення «виконано»: дата й сума — з чека видачі; старі без чека — дата останньої зміни й сума замовлення.
 *  - Прибуток — з рядків чека видачі: продаж мінус закупка, що записана в чеку; рядки без закупки не рахуємо, лише лічимо.
 *  - «Скасовано» — за датою останньої зміни: окремої дати скасування програма не зберігає.
 *  - Стан «зараз» — тим самим правилом, що список замовлень (orderItemReadiness.ts).
 *  - Часу «від замовлено до приїхало» немає: дата зміни стану позиції не зберігається.
 */
export interface OrderAnalyticsInput {
  period: { from: string; to: string }
  /** Межі періоду моментами часу (київська північ), як в інших звітах каси. */
  range: { from: string; to: string }
}

export type OrderStage = 'drafts' | 'to_order' | 'ordered' | 'ready' | 'in_work'

export interface OrderAnalyticsReport {
  period: { from: string; to: string }
  summary: {
    created: number; created_sum: number
    drafts: number; drafts_sum: number
    handed: number; handed_sum: number
    /** null — прибуток бачать лише власник і адміністратор. */
    handed_profit: number | null
    profit_unknown_lines: number
    canceled: number; canceled_sum: number
    prepayments: number; prepayments_sum: number
  }
  stages: Array<{ stage: OrderStage; orders: number; sum: number }>
  days: Array<{ day: string; created: number; created_sum: number; handed: number; handed_sum: number }>
  /** days — середній строк від «замовлено» до «приїхало» (днів), timed — скільки позицій виміряно (17.12.2026, план пункт 2). */
  suppliers: Array<{ supplier: string; lines: number; qty: number; buy_sum: number; waiting: number; days: number | null; timed: number }>
  managers: Array<{ manager: string; orders: number; sum: number; handed: number; handed_sum: number; profit: number | null }>
  sources: Array<{ source: string; orders: number; sum: number }>
}

export interface OrderAttention {
  /** Усе готове до видачі, клієнт ще не забрав. */
  ready: { orders: number; sum: number }
  /** Позиції під замовлення, ще не замовлені постачальнику (в оформлених замовленнях). */
  to_order: { orders: number; lines: number }
  /** Замовлено постачальнику, ще не приїхало; з них — після очікуваної дати. */
  ordered: { orders: number; lines: number; late_lines: number }
  negative_products: number
  open_shifts: number
}

const DRAFTS = ['lead', 'quoted']
const CLOSED = ['completed', 'canceled', 'archived']
const kyivDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' })
const dayOf = (iso: string) => kyivDay.format(new Date(iso))
const whole = (value: unknown) => Math.round(Number(value) || 0)
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
const inList = (values: readonly string[]) => values.map(() => '?').join(',')

function checkedInput(input: OrderAnalyticsInput): OrderAnalyticsInput {
  const period = input?.period
  if (!period || !isDate(period.from) || !isDate(period.to) || period.from > period.to) throw new Error('Некоректний період звіту')
  if ((Date.parse(period.to) - Date.parse(period.from)) / 86_400_000 > 400) throw new Error('Період звіту — не більше 400 днів')
  return { period, range: normalizeReportDateRange(input.range?.from, input.range?.to) }
}

interface OrderRow { id: string; status: string; total_amount: number; manager_id: string | null; source: string | null; created_at: string; updated_at: string; sale_id: string | null }
interface ItemRow { id?: string; order_id: string; item_status: string | null; source_type: string | null; supplier: string | null; qty: number; buy_price: number; expected_date: string | null }

/** Стан замовлення «зараз» для звіту: чернетка, треба замовити, замовлено, до видачі або в роботі. */
export function orderStage(status: string, items: readonly ItemRow[]): OrderStage | null {
  if (DRAFTS.includes(status)) return 'drafts'
  if (CLOSED.includes(status)) return null
  const derived = orderStatusFromItems(status, items)
  if (['ready', 'called', 'no_answer', 'arrived'].includes(derived)) return 'ready'
  if (derived === 'ordered') return 'ordered'
  const toOrder = items.some(item => item.item_status === 'pending' && item.source_type === 'supplier')
  return toOrder ? 'to_order' : 'in_work'
}

export function localOrderAnalytics(db: LocalDatabase, raw: OrderAnalyticsInput, role: string): OrderAnalyticsReport {
  const input = checkedInput(raw)
  const seesProfit = role === 'owner' || role === 'admin'
  return db.readSnapshot(() => {
    const tenant = DEFAULT_TENANT_ID
    const { from, to } = input.range
    const between = (column: string) => `julianday(${column}) >= julianday(?) AND julianday(${column}) <= julianday(?)`
    const names = new Map((db.prepare('SELECT id, full_name FROM staff_users WHERE tenant_id = ?').all(tenant) as Array<{ id: string; full_name: string | null }>)
      .map(row => [row.id, row.full_name?.trim() || 'Без імені']))
    const orders = db.prepare(`SELECT id, status, total_amount, manager_id, source, created_at, updated_at, sale_id FROM customer_orders
      WHERE tenant_id = ? AND deleted_at IS NULL`).all(tenant) as unknown as OrderRow[]
    const items = db.prepare(`SELECT i.id, i.order_id, i.item_status, i.source_type, s.name AS supplier, i.qty, i.buy_price, i.expected_date
      FROM customer_order_items i LEFT JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.tenant_id = ? AND i.deleted_at IS NULL`).all(tenant) as unknown as ItemRow[]
    const travel = itemTravelDays(db, tenant)
    const itemsOf = new Map<string, ItemRow[]>()
    for (const item of items) itemsOf.set(item.order_id, [...(itemsOf.get(item.order_id) ?? []), item])

    // Чеки видачі: сума й прибуток із рядків чека.
    const sales = new Map((db.prepare(`SELECT s.id, s.total, COALESCE(s.completed_at, s.created_at) AS at,
        SUM(CASE WHEN si.purchase_price > 0 THEN si.total - si.purchase_price * si.qty ELSE 0 END) AS profit,
        SUM(CASE WHEN si.id IS NOT NULL AND NOT (si.purchase_price > 0) THEN 1 ELSE 0 END) AS unknown
      FROM sales s LEFT JOIN sale_items si ON si.sale_id = s.id AND si.deleted_at IS NULL
      WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.id IN (SELECT sale_id FROM customer_orders WHERE tenant_id = ? AND sale_id IS NOT NULL)
      GROUP BY s.id`).all(tenant, tenant) as Array<{ id: string; total: number; at: string; profit: number; unknown: number }>)
      .map(row => [row.id, row]))

    const inRange = (iso: string | null | undefined) => !!iso && Date.parse(iso) >= Date.parse(from) && Date.parse(iso) <= Date.parse(to)
    const summary: OrderAnalyticsReport['summary'] = { created: 0, created_sum: 0, drafts: 0, drafts_sum: 0, handed: 0, handed_sum: 0,
      handed_profit: seesProfit ? 0 : null, profit_unknown_lines: 0, canceled: 0, canceled_sum: 0, prepayments: 0, prepayments_sum: 0 }
    const days = new Map<string, OrderAnalyticsReport['days'][number]>()
    const day = (key: string) => { let row = days.get(key); if (!row) { row = { day: key, created: 0, created_sum: 0, handed: 0, handed_sum: 0 }; days.set(key, row) } return row }
    const managers = new Map<string, OrderAnalyticsReport['managers'][number]>()
    const manager = (id: string | null) => {
      const name = id ? names.get(id) ?? 'Працівник не знайдений' : 'Не вказано'
      let row = managers.get(name)
      if (!row) { row = { manager: name, orders: 0, sum: 0, handed: 0, handed_sum: 0, profit: seesProfit ? 0 : null }; managers.set(name, row) }
      return row
    }
    const sources = new Map<string, OrderAnalyticsReport['sources'][number]>()
    const suppliers = new Map<string, OrderAnalyticsReport['suppliers'][number]>()
    const stages = new Map<OrderStage, { stage: OrderStage; orders: number; sum: number }>()

    for (const order of orders) {
      const total = whole(order.total_amount)
      const lines = itemsOf.get(order.id) ?? []
      const stage = orderStage(order.status, lines)
      if (stage) {
        const row = stages.get(stage) ?? { stage, orders: 0, sum: 0 }
        row.orders += 1; row.sum += total; stages.set(stage, row)
      }
      const draft = DRAFTS.includes(order.status)
      if (inRange(order.created_at)) {
        if (draft) { summary.drafts += 1; summary.drafts_sum += total }
        else {
          summary.created += 1; summary.created_sum += total
          const d = day(dayOf(order.created_at)); d.created += 1; d.created_sum += total
          const m = manager(order.manager_id); m.orders += 1; m.sum += total
          const sourceName = order.source || 'walk_in'
          const s = sources.get(sourceName) ?? { source: sourceName, orders: 0, sum: 0 }
          s.orders += 1; s.sum += total; sources.set(sourceName, s)
          if (order.status !== 'canceled') {
            for (const item of lines) {
              if (item.source_type !== 'supplier' || item.item_status === 'canceled') continue
              const name = item.supplier?.trim() || 'Не вказано'
              const row = suppliers.get(name) ?? { supplier: name, lines: 0, qty: 0, buy_sum: 0, waiting: 0, days: null, timed: 0 }
              const qty = Number(item.qty) || 0
              row.lines += 1; row.qty += qty; row.buy_sum += Math.round(whole(item.buy_price) * qty)
              if (item.item_status === 'pending' || item.item_status === 'ordered') row.waiting += 1
              const took = item.id ? travel.get(item.id) : undefined
              if (took !== undefined) { row.days = ((row.days ?? 0) * row.timed + took) / (row.timed + 1); row.timed += 1 }
              suppliers.set(name, row)
            }
          }
        }
      }
      if (order.status === 'completed') {
        const sale = order.sale_id ? sales.get(order.sale_id) : undefined
        const at = sale?.at ?? order.updated_at
        if (inRange(at)) {
          const sum = sale ? whole(sale.total) : total
          summary.handed += 1; summary.handed_sum += sum
          const d = day(dayOf(at)); d.handed += 1; d.handed_sum += sum
          const m = manager(order.manager_id); m.handed += 1; m.handed_sum += sum
          if (sale) {
            summary.profit_unknown_lines += whole(sale.unknown)
            if (seesProfit) { summary.handed_profit = (summary.handed_profit ?? 0) + whole(sale.profit); m.profit = (m.profit ?? 0) + whole(sale.profit) }
          }
        }
      }
      if (order.status === 'canceled' && inRange(order.updated_at)) { summary.canceled += 1; summary.canceled_sum += total }
    }

    const prepay = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM order_payments
      WHERE tenant_id = ? AND deleted_at IS NULL AND ${between('created_at')}`).get(tenant, from, to) as { n: number; total: number }
    summary.prepayments = whole(prepay.n); summary.prepayments_sum = whole(prepay.total)

    const stageOrder: OrderStage[] = ['drafts', 'to_order', 'ordered', 'ready', 'in_work']
    return {
      period: input.period,
      summary,
      stages: stageOrder.map(stage => stages.get(stage) ?? { stage, orders: 0, sum: 0 }),
      days: [...days.values()].sort((a, b) => b.day.localeCompare(a.day)),
      suppliers: [...suppliers.values()].map(row => ({ ...row, days: row.days === null ? null : Math.round(row.days * 10) / 10 })).sort((a, b) => b.buy_sum - a.buy_sum || b.lines - a.lines),
      managers: [...managers.values()].sort((a, b) => b.sum - a.sum || b.handed_sum - a.handed_sum),
      sources: [...sources.values()].sort((a, b) => b.orders - a.orders),
    }
  })
}

/** «Що потребує уваги»: стан зараз, без періоду. `today` — київська дата (YYYY-MM-DD). */
export function localOrderAttention(db: LocalDatabase, today = dayOf(new Date().toISOString())): OrderAttention {
  return db.readSnapshot(() => {
    const tenant = DEFAULT_TENANT_ID
    const orders = db.prepare(`SELECT id, status, total_amount FROM customer_orders WHERE tenant_id = ? AND deleted_at IS NULL
      AND status NOT IN (${inList([...CLOSED, ...DRAFTS])})`).all(tenant, ...CLOSED, ...DRAFTS) as unknown as Array<{ id: string; status: string; total_amount: number }>
    const items = db.prepare(`SELECT order_id, item_status, source_type, expected_date FROM customer_order_items WHERE tenant_id = ? AND deleted_at IS NULL`)
      .all(tenant) as unknown as ItemRow[]
    const itemsOf = new Map<string, ItemRow[]>()
    for (const item of items) itemsOf.set(item.order_id, [...(itemsOf.get(item.order_id) ?? []), item])
    const result: OrderAttention = { ready: { orders: 0, sum: 0 }, to_order: { orders: 0, lines: 0 }, ordered: { orders: 0, lines: 0, late_lines: 0 }, negative_products: 0, open_shifts: 0 }
    for (const order of orders) {
      const lines = itemsOf.get(order.id) ?? []
      if (orderStage(order.status, lines) === 'ready') { result.ready.orders += 1; result.ready.sum += whole(order.total_amount) }
      const toOrder = lines.filter(item => item.item_status === 'pending' && item.source_type === 'supplier')
      if (toOrder.length) { result.to_order.orders += 1; result.to_order.lines += toOrder.length }
      const ordered = lines.filter(item => item.item_status === 'ordered')
      if (ordered.length) {
        result.ordered.orders += 1; result.ordered.lines += ordered.length
        result.ordered.late_lines += ordered.filter(item => !!item.expected_date && item.expected_date.slice(0, 10) < today).length
      }
    }
    result.negative_products = whole((db.prepare(`SELECT COUNT(*) AS n FROM products WHERE tenant_id = ? AND deleted_at IS NULL AND is_active = 1
      AND COALESCE(is_service, 0) = 0 AND qty_on_hand < 0`).get(tenant) as { n: number }).n)
    result.open_shifts = whole((db.prepare(`SELECT COUNT(*) AS n FROM shifts WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'open'`).get(tenant) as { n: number }).n)
    return result
  })
}

/**
 * Днів від першого «замовлено» до першого «приїхало» після нього — з історії станів, яку веде сама каса
 * (order_item_status_history, схема 31). Позиції без обох подій не враховуються.
 */
export function itemTravelDays(db: LocalDatabase, tenant: string): Map<string, number> {
  const rows = db.prepare(`SELECT item_id, item_status, changed_at FROM order_item_status_history
    WHERE tenant_id = ? AND item_status IN ('ordered', 'arrived') ORDER BY item_id, changed_at, id`).all(tenant) as Array<{ item_id: string; item_status: string; changed_at: string }>
  const ordered = new Map<string, number>()
  const result = new Map<string, number>()
  for (const row of rows) {
    const at = Date.parse(row.changed_at)
    if (!Number.isFinite(at) || result.has(row.item_id)) continue
    if (row.item_status === 'ordered') { if (!ordered.has(row.item_id)) ordered.set(row.item_id, at); continue }
    const from = ordered.get(row.item_id)
    if (from !== undefined && at >= from) result.set(row.item_id, (at - from) / 86_400_000)
  }
  return result
}
