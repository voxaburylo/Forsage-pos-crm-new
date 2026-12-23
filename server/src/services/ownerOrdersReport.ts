import { pool } from '../db/pg.js'
import { kyivDateRange } from '../lib/businessDate.js'

/**
 * Звіт по замовленнях власнику в Telegram (23.12.2026, слово власника: «сделай отчёт по заказам в телеграм бот… уже есть
 * по закрытию смены — сделай так само по заказам: сколько оформлено, на какую сумму, сколько отдано, сколько денег получили»).
 *
 * За день, а не за зміну: зміни касирів перетинаються (буває, одна триває дві доби), і в «звіті на кожну зміну» ті самі
 * замовлення були б кілька разів. Приходить один раз на день — коли закрито останню зміну, відкриту сьогодні;
 * якщо якусь не закрили, то о 21:00 разом із вечірнім звітом. Лише читає копію каси на сервері. Суми — копійки.
 *
 *  - «Оформлено» — замовлення (не чернетки), створені сьогодні. Залишок після часткової видачі новим не рахуємо.
 *  - «Видано» — чеки видачі за сьогодні; «у борг» — неоплачена частина цих чеків.
 *  - «Отримано» — гроші, внесені сьогодні за замовлення (і передоплати, і оплати при видачі). Рахунок клієнта й бонуси —
 *    окремо: ці гроші магазин отримав раніше або не отримував зовсім.
 */
export interface OrdersDayReport {
  day: string
  /** Чи закрито сьогодні хоч одну зміну: тоді пишемо й про порожній день. */
  shift_closed: boolean
  created: number; created_sum: number
  handed: number; handed_sum: number; handed_debt: number
  cash: number; card: number; transfer: number; mixed: number
  account: number; bonus: number
  /** Частина отриманих грошей за замовлення, яких сьогодні не видали. */
  prepaid: number
  canceled: number; canceled_sum: number
  ready: number; ready_sum: number; ready_due: number
  ordered: number; ordered_sum: number
}

export const ORDERS_REPORT_FALLBACK_HOUR = 21
/** Зміна, закрита вранці (учорашня), — ще не кінець дня. */
export const ORDERS_REPORT_FROM_HOUR = 15
export const ordersReportKey = (day: string) => `orders_day:${day}`

const KYIV = 'Europe/Kyiv'
const kyivDay = (value: string | Date) => new Date(value).toLocaleDateString('sv-SE', { timeZone: KYIV })
const kyivHour = (now: Date) => Number(now.toLocaleString('en-US', { timeZone: KYIV, hour: 'numeric', hour12: false })) % 24

/** Чи час надсилати звіт за сьогодні. Чиста функція. */
export function ordersReportDue(open: Array<{ opened_at: string }>, closed: Array<{ closed_at: string }>, now: Date): { due: boolean; shift_closed: boolean } {
  const today = kyivDay(now), hour = kyivHour(now)
  const shiftClosed = closed.some(shift => kyivDay(shift.closed_at) === today)
  const stillWorking = open.some(shift => kyivDay(shift.opened_at) === today)
  return { due: hour >= ORDERS_REPORT_FALLBACK_HOUR || (hour >= ORDERS_REPORT_FROM_HOUR && shiftClosed && !stillWorking), shift_closed: shiftClosed }
}

const money = (kopecks: number) => (kopecks / 100).toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' грн'

/** Текст повідомлення; null — день порожній і зміну не закривали, писати нема про що. */
export function ordersReportText(report: OrdersDayReport): string | null {
  const received = report.cash + report.card + report.transfer + report.mixed
  const quiet = !report.created && !report.handed && !received && !report.account && !report.bonus && !report.canceled
  if (quiet && !report.shift_closed) return null
  const lines = [`📋 Замовлення за ${report.day.split('-').reverse().join('.')}`]
  if (quiet) lines.push('Сьогодні не оформлювали й не видавали.')
  else {
    lines.push(`🆕 Оформлено: ${report.created}${report.created ? ` на ${money(report.created_sum)}` : ''}`)
    lines.push(`📦 Видано: ${report.handed}${report.handed ? ` на ${money(report.handed_sum)}` : ''}${report.handed_debt > 0 ? ` (у борг ${money(report.handed_debt)})` : ''}`)
    lines.push(`💰 Отримано грошей: ${money(received)}`)
    const parts = [report.cash ? 'готівка ' + money(report.cash) : '', report.card ? 'картка ' + money(report.card) : '',
      report.transfer ? 'переказ ' + money(report.transfer) : '', report.mixed ? 'змішана ' + money(report.mixed) : ''].filter(Boolean)
    if (parts.length) lines.push('   ' + parts.join(', '))
    if (report.prepaid > 0) lines.push(`   з них передоплата за ще не видані: ${money(report.prepaid)}`)
    if (report.account > 0) lines.push(`👤 З рахунків клієнтів: ${money(report.account)}`)
    if (report.bonus > 0) lines.push(`🎁 Бонусами: ${money(report.bonus)}`)
    if (report.canceled > 0) lines.push(`❌ Скасовано: ${report.canceled} на ${money(report.canceled_sum)}`)
  }
  if (report.ready || report.ordered) lines.push('', 'Зараз:')
  if (report.ready) lines.push(`• чекають видачі: ${report.ready} на ${money(report.ready_sum)}${report.ready_due > 0 ? `, ще сплатити ${money(report.ready_due)}` : ''}`)
  if (report.ordered) lines.push(`• замовлено постачальнику: ${report.ordered} на ${money(report.ordered_sum)}`)
  return lines.join('\n')
}

/** $1 — магазин, $2 і $3 — межі київського дня. Експортовано для тесту на справжньому Postgres. */
export const ORDERS_DAY_SQL = `
WITH live AS (
  SELECT o.id, o.status, o.created_at, o.updated_at, o.sale_id, o.comment, GREATEST(0, o.total_amount - COALESCE(o.discount_amount, 0)) AS total,
    COALESCE(o.total_paid, 0) AS paid
  FROM customer_orders o WHERE o.tenant_id = $1 AND o.deleted_at IS NULL
), handed AS (
  SELECT l.id, s.total, COALESCE(s.debt_amount, 0) AS debt FROM live l JOIN sales s ON s.id = l.sale_id AND s.tenant_id = $1
  WHERE l.status = 'completed' AND s.status IN ('completed', 'returned')
    AND COALESCE(s.completed_at, s.created_at) >= $2 AND COALESCE(s.completed_at, s.created_at) < $3
), pays AS (
  SELECT p.amount, p.method, EXISTS (SELECT 1 FROM handed h WHERE h.id = p.order_id) AS handed FROM order_payments p JOIN live l ON l.id = p.order_id
  WHERE p.tenant_id = $1 AND p.created_at >= $2 AND p.created_at < $3
), made AS (
  SELECT total FROM live WHERE created_at >= $2 AND created_at < $3 AND status NOT IN ('lead', 'quoted', 'archived')
    AND COALESCE(comment, '') NOT LIKE '%Залишок замовлення №%(частину видано%'
), gone AS (SELECT total FROM live WHERE status = 'canceled' AND updated_at >= $2 AND updated_at < $3
), ready AS (SELECT total, paid FROM live WHERE status IN ('ready', 'called', 'no_answer', 'arrived')
), waiting AS (SELECT total FROM live WHERE status = 'ordered')
SELECT (SELECT COUNT(*) FROM made) AS created, (SELECT COALESCE(SUM(total), 0) FROM made) AS created_sum,
  (SELECT COUNT(*) FROM handed) AS handed, (SELECT COALESCE(SUM(total), 0) FROM handed) AS handed_sum, (SELECT COALESCE(SUM(debt), 0) FROM handed) AS handed_debt,
  (SELECT COALESCE(SUM(amount), 0) FROM pays WHERE method = 'cash') AS cash, (SELECT COALESCE(SUM(amount), 0) FROM pays WHERE method = 'card') AS card,
  (SELECT COALESCE(SUM(amount), 0) FROM pays WHERE method = 'transfer') AS transfer, (SELECT COALESCE(SUM(amount), 0) FROM pays WHERE method = 'mixed') AS mixed,
  (SELECT COALESCE(SUM(amount), 0) FROM pays WHERE method = 'account') AS account, (SELECT COALESCE(SUM(amount), 0) FROM pays WHERE method = 'bonus') AS bonus,
  (SELECT COALESCE(SUM(amount), 0) FROM pays WHERE NOT handed AND method NOT IN ('account', 'bonus')) AS prepaid,
  (SELECT COUNT(*) FROM gone) AS canceled, (SELECT COALESCE(SUM(total), 0) FROM gone) AS canceled_sum,
  (SELECT COUNT(*) FROM ready) AS ready, (SELECT COALESCE(SUM(total), 0) FROM ready) AS ready_sum, (SELECT COALESCE(SUM(GREATEST(0, total - paid)), 0) FROM ready) AS ready_due,
  (SELECT COUNT(*) FROM waiting) AS ordered, (SELECT COALESCE(SUM(total), 0) FROM waiting) AS ordered_sum`

/** Звіт за сьогодні, якщо настав його час і його ще не надсилали; інакше null. */
export async function collectOrdersReport(tenantId: string, open: Array<{ opened_at: string }>, closed: Array<{ closed_at: string }>, now: Date): Promise<OrdersDayReport | null> {
  const { due, shift_closed } = ordersReportDue(open, closed, now)
  if (!due) return null
  const day = kyivDay(now)
  const sent = await pool.query('SELECT 1 FROM owner_alert_log WHERE tenant_id = $1 AND alert_key = $2', [tenantId, ordersReportKey(day)])
  if (sent.rows.length) return null
  const { from, toExclusive } = kyivDateRange(day, day)
  const { rows } = await pool.query(ORDERS_DAY_SQL, [tenantId, from, toExclusive])
  if (!rows[0]) return null
  const n = (key: string) => { const value = Number(rows[0][key]); return Number.isFinite(value) ? Math.round(value) : 0 }
  return { day, shift_closed, created: n('created'), created_sum: n('created_sum'), handed: n('handed'), handed_sum: n('handed_sum'), handed_debt: n('handed_debt'),
    cash: n('cash'), card: n('card'), transfer: n('transfer'), mixed: n('mixed'), account: n('account'), bonus: n('bonus'), prepaid: n('prepaid'),
    canceled: n('canceled'), canceled_sum: n('canceled_sum'), ready: n('ready'), ready_sum: n('ready_sum'), ready_due: n('ready_due'),
    ordered: n('ordered'), ordered_sum: n('ordered_sum') }
}
