import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../db/localTypes'
import { normalizeReportDateRange } from '../lib/reportDateRange'

/**
 * «Аналітика → Контроль» з бази головного ПК (09.12.2026, слово власника «так» на перенесення: звіт питав сервер,
 * а сервер призупинено, і на касі було «Не вдалося побудувати звіт»). Те саме, що server/src/services/controlReportService.ts:
 * порівняння з попереднім періодом, продажі нижче закупки й з низькою націнкою, залежані товари, підсумки по працівниках,
 * «закінчуються за продажами». Лише читання. Суми — копійки. Закупка рядка — знімок purchase_price у чеку;
 * порожня чи 0 означає «невідома», такі рядки не судимо.
 */
export interface ControlReportInput {
  period: { from: string; to: string }
  previous_period: { from: string; to: string }
  /** Межі періодів як моменти часу (київська північ), порахував екран тим самим способом, що інші звіти каси. */
  current_range: { from: string; to: string }
  previous_range: { from: string; to: string }
  margin_pct: number
  stale_days: number
  low_days: number
}

const LINE_LIMIT = 300
export const RUNNING_OUT_WINDOW_DAYS = 30
const DAY = 86_400_000

const SALE_DATE = 'COALESCE(s.completed_at, s.created_at)'
const SALE_IN_RANGE = `s.tenant_id = ? AND s.deleted_at IS NULL AND s.status IN ('completed','returned')
  AND julianday(${SALE_DATE}) >= julianday(?) AND julianday(${SALE_DATE}) <= julianday(?)`
// Хто оформив чек: менеджер чека, інакше менеджер замовлення, інакше касир (як «Прибутковість» на касі). Підзапит, а не JOIN,
// щоб чек, привʼязаний до двох замовлень, не рахувався двічі.
const EMPLOYEE = `COALESCE(s.manager_id, (SELECT o.manager_id FROM customer_orders o WHERE o.sale_id = s.id AND o.tenant_id = s.tenant_id
  AND o.deleted_at IS NULL AND o.manager_id IS NOT NULL LIMIT 1), s.cashier_id)`

const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
const whole = (value: unknown) => Math.round(Number(value) || 0)

function checkedInput(input: ControlReportInput): ControlReportInput {
  const periodOk = (p: { from: string; to: string } | undefined) => !!p && isDate(p.from) && isDate(p.to) && p.from <= p.to
  if (!input || !periodOk(input.period) || !periodOk(input.previous_period)) throw new Error('Некоректний період звіту')
  const days = (p: { from: string; to: string }) => Math.round((Date.parse(p.to) - Date.parse(p.from)) / DAY) + 1
  if (days(input.period) > 400) throw new Error('Період звіту — не більше 400 днів')
  const margin = Number(input.margin_pct), stale = Number(input.stale_days), low = Number(input.low_days ?? 14)
  if (!(margin >= 0 && margin <= 100) || !Number.isInteger(stale) || stale < 14 || stale > 730 || !Number.isInteger(low) || low < 3 || low > 60) {
    throw new Error('Некоректні умови звіту')
  }
  return {
    ...input,
    current_range: normalizeReportDateRange(input.current_range?.from, input.current_range?.to),
    previous_range: normalizeReportDateRange(input.previous_range?.from, input.previous_range?.to),
    margin_pct: margin, stale_days: stale, low_days: low,
  }
}

export function localControlReport(db: LocalDatabase, raw: ControlReportInput, role: string) {
  const input = checkedInput(raw)
  const report = db.readSnapshot(() => {
    const tenant = DEFAULT_TENANT_ID
    const names = new Map((db.prepare('SELECT id, full_name FROM staff_users WHERE tenant_id = ?').all(tenant) as Array<{ id: string; full_name: string | null }>)
      .map(row => [row.id, row.full_name?.trim() || null]))
    const nameOf = (id: string | null) => (id ? names.get(id) ?? null : null)

    const totals = (range: { from: string; to: string }) => {
      const head = db.prepare(`SELECT COUNT(*) receipts, COALESCE(SUM(s.total),0) revenue, COALESCE(SUM(s.discount),0) discount
        FROM sales s WHERE ${SALE_IN_RANGE}`).get(tenant, range.from, range.to) as Record<string, number>
      const lines = db.prepare(`SELECT COALESCE(SUM(si.discount),0) item_discount,
          COALESCE(SUM(CASE WHEN si.purchase_price > 0 THEN si.total - si.purchase_price * si.qty END),0) profit,
          COALESCE(SUM(CASE WHEN si.purchase_price > 0 THEN si.total END),0) known
        FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
        WHERE si.deleted_at IS NULL AND ${SALE_IN_RANGE}`).get(tenant, range.from, range.to) as Record<string, number>
      const returns = db.prepare(`SELECT COALESCE(SUM(refund_kopecks),0) returns FROM customer_returns
        WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'completed'
          AND julianday(created_at) >= julianday(?) AND julianday(created_at) <= julianday(?)`).get(tenant, range.from, range.to) as Record<string, number>
      return {
        receipts: whole(head.receipts), revenue: whole(head.revenue), returns: whole(returns.returns),
        discounts: whole(head.discount) + whole(lines.item_discount), profit: whole(lines.profit), profit_known_revenue: whole(lines.known),
      }
    }

    const staff = (range: { from: string; to: string }) => {
      const receipts = db.prepare(`SELECT ${EMPLOYEE} emp, COUNT(*) receipts, COALESCE(SUM(s.total),0) revenue, COALESCE(SUM(s.discount),0) discount
        FROM sales s WHERE ${SALE_IN_RANGE} GROUP BY emp`).all(tenant, range.from, range.to) as Array<Record<string, any>>
      const lines = new Map((db.prepare(`SELECT ${EMPLOYEE} emp, COALESCE(SUM(si.discount),0) item_discount,
          COALESCE(SUM(CASE WHEN si.purchase_price > 0 THEN si.total - si.purchase_price * si.qty END),0) profit,
          COALESCE(SUM(CASE WHEN si.purchase_price > 0 THEN si.total END),0) known,
          SUM(CASE WHEN si.purchase_price > 0 AND si.qty > 0 AND si.total < si.purchase_price * si.qty THEN 1 ELSE 0 END) below
        FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
        WHERE si.deleted_at IS NULL AND ${SALE_IN_RANGE} GROUP BY emp`).all(tenant, range.from, range.to) as Array<Record<string, any>>)
        .map(row => [row.emp ?? '', row]))
      return receipts.map(row => {
        const extra = lines.get(row.emp ?? '') ?? {}
        const count = whole(row.receipts), revenue = whole(row.revenue)
        return {
          employee_id: row.emp ?? null, employee: nameOf(row.emp ?? null), receipts: count, revenue,
          discounts: whole(row.discount) + whole(extra.item_discount), profit: whole(extra.profit), profit_known_revenue: whole(extra.known),
          average_receipt: count ? Math.round(revenue / count) : 0, below_cost_lines: whole(extra.below),
        }
      }).sort((a, b) => b.revenue - a.revenue)
    }

    const marginRows = db.prepare(`SELECT s.sale_number, ${SALE_DATE} completed_at, si.product_id, COALESCE(p.name, si.description) name,
        COALESCE(p.sku, si.sku) sku, si.qty, si.total, ROUND(si.purchase_price * si.qty) cost, ${EMPLOYEE} emp
      FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
      LEFT JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
      WHERE si.deleted_at IS NULL AND ${SALE_IN_RANGE} AND si.purchase_price > 0 AND si.qty > 0
        AND (si.total - si.purchase_price * si.qty) < si.total * ? / 100.0
      ORDER BY (si.total - si.purchase_price * si.qty) ASC, ${SALE_DATE} DESC
      LIMIT ?`).all(tenant, input.current_range.from, input.current_range.to, input.margin_pct, LINE_LIMIT * 2) as Array<Record<string, any>>
    const marginLines = marginRows.map(row => {
      const total = whole(row.total), cost = whole(row.cost)
      return {
        sale_number: String(row.sale_number ?? ''), completed_at: new Date(row.completed_at).toISOString(),
        product_id: row.product_id ?? '', name: row.name ?? 'Без назви', sku: row.sku ?? null, qty: Number(row.qty) || 0,
        total, cost, margin: total - cost, margin_pct: total > 0 ? Math.round(((total - cost) / total) * 1000) / 10 : null,
        employee: nameOf(row.emp ?? null),
      }
    })

    const stale = (db.prepare(`SELECT p.id, p.name, p.sku, p.qty_on_hand qty, p.purchase_price, p.storage_bin,
        (SELECT MAX(${SALE_DATE}) FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
          WHERE si.tenant_id = p.tenant_id AND si.product_id = p.id AND si.deleted_at IS NULL AND s.deleted_at IS NULL
            AND s.status IN ('completed','returned')) last_sale_at
      FROM products p
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.is_active = 1 AND p.is_service = 0 AND p.qty_on_hand > 0
        AND julianday(p.created_at) < julianday('now', '-' || ? || ' days')
        AND (last_sale_at IS NULL OR julianday(last_sale_at) < julianday('now', '-' || ? || ' days'))
      ORDER BY p.qty_on_hand * COALESCE(p.purchase_price, 0) DESC
      LIMIT ?`).all(tenant, input.stale_days, input.stale_days, LINE_LIMIT) as Array<Record<string, any>>).map(row => ({
      id: row.id, name: row.name, sku: row.sku ?? null, qty_on_hand: Number(row.qty) || 0,
      stock_cost: Math.round((Number(row.qty) || 0) * (Number(row.purchase_price) || 0)),
      last_sale_at: row.last_sale_at ? new Date(row.last_sale_at).toISOString() : null, storage_bin: row.storage_bin ?? null,
    }))

    const running = runningOutRows(db.prepare(`WITH sold AS (
        SELECT si.product_id, SUM(si.qty) qty FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
        WHERE si.tenant_id = ? AND si.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status IN ('completed','returned')
          AND julianday(${SALE_DATE}) >= julianday('now', '-${RUNNING_OUT_WINDOW_DAYS} days')
        GROUP BY si.product_id)
      SELECT p.id, p.name, p.sku, p.storage_bin, p.qty_on_hand qty, COALESCE(p.reorder_point, 0) reorder_point,
        COALESCE(sold.qty, 0) sold, COALESCE(p.purchase_price, 0) purchase_price
      FROM products p LEFT JOIN sold ON sold.product_id = p.id
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.is_active = 1 AND p.is_service = 0
        AND (sold.qty > 0 OR (p.reorder_point > 0 AND p.qty_on_hand <= p.reorder_point))`).all(tenant, tenant) as any[], input.low_days)

    return {
      period: input.period, previous_period: input.previous_period,
      current: totals(input.current_range), previous: totals(input.previous_range),
      below_cost: marginLines.filter(line => line.margin < 0).slice(0, LINE_LIMIT),
      low_margin: marginLines.filter(line => line.margin >= 0).slice(0, LINE_LIMIT),
      stale, staff: staff(input.current_range), staff_previous: staff(input.previous_range), running_out: running,
      margin_pct: input.margin_pct, stale_days: input.stale_days, low_days: input.low_days,
    }
  })
  // 21.11.2026 (рішення власника, як на сервері): менеджер не бачить доходів магазину — підсумків періодів і виручки по працівниках.
  if (role === 'owner' || role === 'admin') return report
  const blank = <T extends object>(totals: T): T => Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, typeof value === 'number' ? 0 : value])) as T
  return { ...report, current: blank(report.current), previous: blank(report.previous), staff: [], staff_previous: [] }
}

/** Та сама формула, що runningOutRows на сервері: залишку менше ніж на lowDays днів за темпом 30 днів або він не вище мінімуму. */
export function runningOutRows(rows: Array<{ id: string; name: string; sku: string | null; storage_bin: string | null; qty: number; reorder_point: number; sold: number; purchase_price: number }>, lowDays: number) {
  const result = []
  for (const row of rows) {
    const qty = Math.max(0, Number(row.qty) || 0), sold = Math.max(0, Number(row.sold) || 0), reorder = Math.max(0, Number(row.reorder_point) || 0)
    const perDay = sold / RUNNING_OUT_WINDOW_DAYS
    const daysLeft = perDay > 0 ? Math.floor(qty / perDay) : null
    const belowReorder = reorder > 0 && qty <= reorder
    if (!belowReorder && (daysLeft === null || daysLeft >= lowDays)) continue
    const orderQty = Math.max(Math.ceil(perDay * RUNNING_OUT_WINDOW_DAYS - qty), reorder > 0 ? Math.ceil(reorder - qty) + 1 : 0, 1)
    result.push({
      id: row.id, name: row.name, sku: row.sku ?? null, storage_bin: row.storage_bin ?? null, qty_on_hand: qty, reorder_point: reorder,
      sold_30d: Math.round(sold * 1000) / 1000, days_left: daysLeft, order_qty: orderQty, order_cost: Math.round(orderQty * (Number(row.purchase_price) || 0)),
    })
  }
  return result.sort((a, b) => (a.days_left ?? -1) - (b.days_left ?? -1) || b.sold_30d - a.sold_30d).slice(0, LINE_LIMIT)
}
