import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('../../db/supabase.js', () => ({ db: {} }))
vi.mock('../../db/pg.js', () => ({ pool: { query: (sql: string, args: unknown[]) => state.db.query(sql, args) } }))
import { collectOrdersReport, ordersReportDue, ordersReportText, type OrdersDayReport } from '../ownerOrdersReport.js'
import { planOwnerAlerts } from '../ownerAlertService.js'

// 23.12.2026; Київ узимку = UTC+2.
const at = (kyiv: string, day = '2026-12-23') => new Date(`${day}T${kyiv}:00+02:00`)
const iso = (kyiv: string, day?: string) => at(kyiv, day).toISOString()
const tenant = randomUUID(), stranger = randomUUID()
const plain = (text: string | null) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ')

describe('when the orders report is sent', () => {
  it('after the last shift opened today is closed, not after the first one and not in the morning', () => {
    const closed = [{ closed_at: iso('18:16') }]
    expect(ordersReportDue([{ opened_at: iso('08:20') }], closed, at('18:17')).due).toBe(false)
    expect(ordersReportDue([], closed, at('18:20'))).toEqual({ due: true, shift_closed: true })
    // Учорашня зміна, яку так і не закрили, звіт не затримує.
    expect(ordersReportDue([{ opened_at: iso('08:38', '2026-12-21') }], closed, at('18:20')).due).toBe(true)
    expect(ordersReportDue([], [{ closed_at: iso('09:41') }], at('09:45')).due).toBe(false)
    expect(ordersReportDue([], [{ closed_at: iso('18:16', '2026-12-22') }], at('16:00')).due).toBe(false)
  })
  it('at 21:00 when a shift was left open', () => {
    const open = [{ opened_at: iso('08:20') }]
    expect(ordersReportDue(open, [], at('20:59')).due).toBe(false)
    expect(ordersReportDue(open, [], at('21:00'))).toEqual({ due: true, shift_closed: false })
  })
})

describe('the orders of the day from the server copy', () => {
  beforeAll(async () => {
    state.db = new PGlite()
    await state.db.exec(`
      CREATE TABLE customer_orders(id uuid PRIMARY KEY, tenant_id uuid, status text, created_at timestamptz, updated_at timestamptz, sale_id uuid, comment text,
        total_amount int, discount_amount int DEFAULT 0, total_paid int DEFAULT 0, deleted_at timestamptz);
      CREATE TABLE sales(id uuid PRIMARY KEY, tenant_id uuid, status text, total int, debt_amount int, completed_at timestamptz, created_at timestamptz);
      CREATE TABLE order_payments(id uuid PRIMARY KEY, tenant_id uuid, order_id uuid, amount int, method text, created_at timestamptz);
      CREATE TABLE owner_alert_log(tenant_id uuid, alert_key text);`)
  })
  afterAll(async () => state.db.close())
  beforeEach(async () => { await state.db.exec('DELETE FROM customer_orders; DELETE FROM sales; DELETE FROM order_payments; DELETE FROM owner_alert_log') })

  type Order = { status: string; total: number; created?: string; updated?: string; discount?: number; paid?: number; comment?: string; deleted?: boolean; shop?: string
    sale?: { total: number; debt?: number; at: string; status?: string }; pays?: Array<[number, string, string]> }
  const add = async (order: Order) => {
    const id = randomUUID(), saleId = order.sale ? randomUUID() : null, shop = order.shop ?? tenant
    const created = order.created ?? iso('10:00')
    if (order.sale) await state.db.query('INSERT INTO sales VALUES ($1,$2,$3,$4,$5,$6,$6)', [saleId, shop, order.sale.status ?? 'completed', order.sale.total, order.sale.debt ?? 0, order.sale.at])
    await state.db.query('INSERT INTO customer_orders VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [id, shop, order.status, created, order.updated ?? created, saleId, order.comment ?? null,
      order.total, order.discount ?? 0, order.paid ?? 0, order.deleted ? created : null])
    for (const [amount, method, when] of order.pays ?? []) await state.db.query('INSERT INTO order_payments VALUES ($1,$2,$3,$4,$5,$6)', [randomUUID(), shop, id, amount, method, when])
  }
  const report = () => collectOrdersReport(tenant, [], [{ closed_at: iso('18:16') }], at('18:20'))

  it('counts what was made, handed over and paid today, each kopeck once', async () => {
    const before = '2026-12-20'
    // Учорашнє, видане сьогодні: передоплата 20.12, доплата готівкою сьогодні, решта — борг.
    await add({ status: 'completed', total: 100_000, created: iso('12:00', before), sale: { total: 100_000, debt: 20_000, at: iso('11:00') },
      pays: [[30_000, 'transfer', iso('12:05', before)], [50_000, 'cash', iso('11:00')]] })
    await add({ status: 'ordered', total: 60_000, discount: 5_000, paid: 25_000, pays: [[25_000, 'transfer', iso('10:01')]] })
    await add({ status: 'ready', total: 40_000, paid: 10_000, created: iso('09:00', before), pays: [[10_000, 'card', iso('09:00', before)]] })
    await add({ status: 'completed', total: 7_000, sale: { total: 7_000, at: iso('15:00') }, pays: [[4_000, 'account', iso('15:00')], [3_000, 'bonus', iso('15:00')]] })
    await add({ status: 'canceled', total: 9_000, created: iso('09:00', before), updated: iso('16:00') })
    // Не рахуються: чернетка, видалене, чужий магазин, залишок після часткової видачі, перша хвилина наступного дня.
    await add({ status: 'lead', total: 111 })
    await add({ status: 'new', total: 222, deleted: true, pays: [[222, 'cash', iso('10:00')]] })
    await add({ status: 'new', total: 333, shop: stranger, pays: [[333, 'cash', iso('10:00')]] })
    await add({ status: 'ordered', total: 1_000, comment: 'masls\nЗалишок замовлення №130 (частину видано 2026-12-23)' })
    await add({ status: 'new', total: 444, created: iso('00:00', '2026-12-24') })
    await add({ status: 'new', total: 500, created: iso('00:00') })

    expect(await report()).toEqual({ day: '2026-12-23', shift_closed: true, created: 3, created_sum: 55_000 + 7_000 + 500,
      handed: 2, handed_sum: 107_000, handed_debt: 20_000, cash: 50_000, card: 0, transfer: 25_000, mixed: 0, account: 4_000, bonus: 3_000,
      prepaid: 25_000, canceled: 1, canceled_sum: 9_000, ready: 1, ready_sum: 40_000, ready_due: 30_000, ordered: 2, ordered_sum: 56_000 } satisfies OrdersDayReport)
  })
  it('is not collected twice a day, but tomorrow comes again', async () => {
    await state.db.query('INSERT INTO owner_alert_log VALUES ($1, $2)', [tenant, 'orders_day:2026-12-23'])
    expect(await report()).toBeNull()
    expect(await collectOrdersReport(tenant, [], [{ closed_at: iso('18:00', '2026-12-24') }], at('18:05', '2026-12-24'))).toMatchObject({ day: '2026-12-24' })
  })
})

describe('the message', () => {
  const empty: OrdersDayReport = { day: '2026-12-23', shift_closed: true, created: 0, created_sum: 0, handed: 0, handed_sum: 0, handed_debt: 0, cash: 0, card: 0, transfer: 0, mixed: 0,
    account: 0, bonus: 0, prepaid: 0, canceled: 0, canceled_sum: 0, ready: 0, ready_sum: 0, ready_due: 0, ordered: 0, ordered_sum: 0 }
  it('reads like the shift report', () => {
    const text = plain(ordersReportText({ ...empty, created: 6, created_sum: 1_234_500, handed: 4, handed_sum: 800_000, handed_debt: 50_000, cash: 200_000, transfer: 600_000,
      prepaid: 150_000, ready: 31, ready_sum: 900_000, ready_due: 100_000, ordered: 33, ordered_sum: 700_000 }))
    expect(text.split('\n')).toEqual(['📋 Замовлення за 23.12.2026', '🆕 Оформлено: 6 на 12 345,00 грн', '📦 Видано: 4 на 8 000,00 грн (у борг 500,00 грн)',
      '💰 Отримано грошей: 8 000,00 грн', '   готівка 2 000,00 грн, переказ 6 000,00 грн', '   з них передоплата за ще не видані: 1 500,00 грн', '', 'Зараз:',
      '• чекають видачі: 31 на 9 000,00 грн, ще сплатити 1 000,00 грн', '• замовлено постачальнику: 33 на 7 000,00 грн'])
  })
  it('a quiet day is one line after a closed shift and nothing on a day off', () => {
    expect(ordersReportText(empty)).toContain('Сьогодні не оформлювали й не видавали.')
    expect(ordersReportText({ ...empty, shift_closed: false, ready: 5, ready_sum: 100 })).toBeNull()
  })
  it('goes out as its own alert, one key per day', () => {
    const facts = { till_seen_at: null, open_shifts: [], closed_shifts: [], negative_products: [], last_backup_at: undefined }
    expect(planOwnerAlerts({ ...facts, orders_day: { ...empty, created: 1, created_sum: 100 } }, at('18:20')).map(alert => alert.key)).toEqual(['orders_day:2026-12-23'])
    expect(planOwnerAlerts({ ...facts, orders_day: null }, at('18:20'))).toEqual([])
  })
})
