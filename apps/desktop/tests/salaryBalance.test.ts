import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { LocalStaffRepository } from '../src/repositories/staffRepository'

// 26.12.2026, рішення власника за оглядом «Видати зарплату» (docs/UX_SALARY_AGENTS_2026-12-26.md).
describe('salary due: everything unpaid since the update', () => {
  let root: string, db: LocalDatabase, pos: LocalPosRepository, staff: LocalStaffRepository
  const at = (day: string, time = '10:00') => vi.setSystemTime(new Date(`${day}T${time}:00Z`))
  const open = (id: string, cash = 0) => { const shift = pos.openShift({ cashier_id: id, opening_cash: cash }); staff.accrueOpenedShifts(); return shift }
  const reopen = (id: string) => { pos.closeShift(id, 0, null, pos.findOpenShift(id)!); return open(id) }
  const row = (id: string, day?: string) => staff.payoutList(day).find(item => item.employee_id === id)!
  const pay = (id: string, shift: string, day: string, extra = {}) => staff.dailyPayout({ employee_id: id, method: 'cash', fund_source: 'cashbox', shift_id: shift, work_date: day, user_id: 'manager', ...extra })
  const manual = (id: string, type: 'salary' | 'bonus' | 'advance' | 'penalty', amount: number, extra = {}) => staff.createSalary({ employee_id: id, type, amount, method: 'cash', user_id: 'manager', ...extra })
  const cash = (id = 'manager') => pos.getExpectedCash(id)?.expected_amount
  const owner = { user_id: 'owner', owner: true }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] }); at('2026-12-26')
    root = mkdtempSync(path.join(tmpdir(), 'forsage-salary-balance-'))
    db = new LocalDatabase(root); pos = new LocalPosRepository(db); staff = new LocalStaffRepository(db)
    for (const [id, role, rate] of [['owner', 'owner', 0], ['manager', 'manager', 60000], ['anna', 'cashier', 80000], ['bohdan', 'cashier', 80000]] as const) {
      db.prepare('INSERT INTO staff_users(id,tenant_id,full_name,role,is_active,base_rate,rate_period,created_at,updated_at) VALUES (?,?,?,?,1,?,?,?,?)')
        .run(id, tenant, 'Name ' + id, role, rate, 'day', new Date().toISOString(), new Date().toISOString())
    }
    staff.startSalaryCount()
  })
  afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); vi.useRealTimers() })

  it('accrues the cashier rate for the day he opened a shift, once; nobody absent is offered money', () => {
    const shift = open('anna'); pos.closeShift('anna', 0, null, shift); open('anna')
    expect(row('anna')).toMatchObject({ earned: 80000, pending_day_rate: 0, due: 80000 })
    expect(row('bohdan')).toMatchObject({ earned: 0, due: 0 })
    expect(row('manager')).toMatchObject({ earned: 0, pending_day_rate: 0, due: 0 })
    const till = open('manager', 500000)
    expect(() => pay('manager', till, '2026-12-26')).toThrow('Немає невиплаченого заробітку')
  })

  it('keeps an unpaid day as a debt and pays it together with the next one', () => {
    const first = open('anna'); pos.closeShift('anna', 0, null, first)
    at('2026-12-27'); open('anna'); const till = open('manager', 500000)
    expect(row('anna', '2026-12-27')).toMatchObject({ earned: 80000, carried: 80000, due: 160000 })
    expect(pay('anna', till, '2026-12-27')).toMatchObject({ amount: 160000 })
    expect(row('anna', '2026-12-27')).toMatchObject({ due: 0, paid: 160000 })
    expect(() => pay('anna', till, '2026-12-27')).toThrow('Немає невиплаченого')
  })

  it('carries an advance and a penalty bigger than the day over to the next days', () => {
    open('anna'); const till = open('manager', 500000)
    manual('anna', 'advance', 200000, { shift_id: till }); manual('anna', 'penalty', 10000)
    expect(row('anna').due).toBe(0)
    at('2026-12-27'); reopen('anna')
    expect(row('anna', '2026-12-27')).toMatchObject({ carried: -130000, due: 0 })
    at('2026-12-28'); reopen('anna')
    expect(row('anna', '2026-12-28').due).toBe(30000)
  })

  it('does not offer what was unpaid before the update, and paying that debt never eats the new earnings', () => {
    db.exec(`DELETE FROM app_meta WHERE key LIKE 'salary-balance-from:%'`)
    at('2026-11-20'); manual('anna', 'bonus', 500000); at('2026-12-10'); manual('anna', 'bonus', 100000)
    at('2026-12-26'); staff.startSalaryCount(); open('anna'); const till = open('manager', 2000000)
    expect(row('anna').due).toBe(80000)
    manual('anna', 'advance', 500000, { period: '2026-11', shift_id: till })
    expect(row('anna')).toMatchObject({ due: 80000, carried: 0 })
    // Борг того самого місяця: виплата більша за новий заробіток закриває старий залишок і не лишає мінуса на завтра.
    manual('anna', 'advance', 180000, { shift_id: till })
    expect(row('anna').due).toBe(0)
    at('2026-12-27'); reopen('anna')
    expect(row('anna', '2026-12-27').due).toBe(80000)
  })

  it('a rate accrued by hand is the same rate, not a second one', () => {
    manual('anna', 'salary', 80000); open('anna')
    expect(row('anna').due).toBe(80000)
    open('bohdan')
    expect(() => manual('bohdan', 'salary', 80000)).toThrow('Ставку за 26.12.2026 вже нараховано')
    manual('manager', 'salary', 60000)
    expect(staff.accrueManagerWorkDay('manager')).toBe(false)
  })

  it('refuses to pay a sum different from the confirmed one', () => {
    open('anna'); const till = open('manager', 500000); manual('anna', 'bonus', 5000)
    expect(() => pay('anna', till, '2026-12-26', { expected_amount: 80000 })).toThrow('Сума до видачі змінилася')
    expect(cash()).toBe(500000)
    expect(pay('anna', till, '2026-12-26', { expected_amount: 85000 }).amount).toBe(85000)
  })

  it('after a refusal the payer can resolve the attempt and pay again', () => {
    open('anna'); const till = open('manager', 100)
    expect(() => pay('anna', till, '2026-12-26', { operation_id: 'try-1' })).toThrow('У касі недостатньо готівки')
    expect(staff.resolveOperation('daily-salary', 'try-1', 'manager')).toEqual({ status: 'not_committed' })
    expect(pay('anna', till, '2026-12-26', { operation_id: 'try-2', fund_source: 'owner_funds' }).amount).toBe(80000)
    expect(cash()).toBe(100)
  })

  it('names the person in the cash journal', () => {
    open('anna'); const till = open('manager', 500000); pay('anna', till, '2026-12-26')
    manual('bohdan', 'advance', 1000, { shift_id: till, note: 'На паливо' })
    const notes = (db.prepare("SELECT notes FROM cash_operations WHERE type='salary_payout' ORDER BY rowid").all() as any[]).map(item => item.notes)
    expect(notes).toEqual(['Виплата заробітку за 26.12.2026: Name anna', 'На паливо: Name bohdan'])
    const sent = (db.prepare("SELECT payload_json FROM sync_outbox WHERE operation_type='cash_operation.created' ORDER BY sequence").all() as any[]).map(item => JSON.parse(item.payload_json).note)
    expect(sent).toEqual(notes)
  })

  for (const fund of ['cashbox', 'owner_funds'] as const) {
    it(`the owner cancels a wrong payout from an open shift (${fund}): the till and the due sum return`, () => {
      open('anna'); const till = open('manager', 500000)
      const paid = pay('anna', till, '2026-12-26', { fund_source: fund })
      expect(() => staff.deleteSalary(paid.payment.id, tenant, { user_id: 'manager', owner: false })).toThrow('лише власник')
      expect(staff.listSalary({ employee_id: 'anna' }).find((item: any) => item.id === paid.payment.id)).toMatchObject({ can_delete: 1, fund_source: fund })
      staff.deleteSalary(paid.payment.id, tenant, owner)
      expect(cash()).toBe(500000)
      expect(row('anna')).toMatchObject({ due: 80000, paid: 0 })
      expect(db.prepare('SELECT count(*) n FROM cash_operations WHERE deleted_at IS NULL').get()).toEqual({ n: 0 })
      const sent = JSON.parse((db.prepare("SELECT payload_json FROM sync_outbox WHERE operation_type='salary_payment.deleted'").get() as any).payload_json)
      expect(Boolean(sent.deleted_contribution_id)).toBe(fund === 'owner_funds')
      expect(db.prepare("SELECT user_id, action, entity_id FROM audit_log WHERE action='salary.canceled'").get())
        .toEqual({ user_id: 'owner', action: 'salary.canceled', entity_id: paid.payment.id })
    })
  }

  it('a payout from a closed shift stays, and an accrued rate is never cancelled', () => {
    open('anna'); const till = open('manager', 500000); const paid = pay('anna', till, '2026-12-26')
    pos.closeShift('manager', 420000, null, till)
    expect(() => staff.deleteSalary(paid.payment.id, tenant, owner)).toThrow('закритої касової зміни')
    const rows = staff.listSalary({ employee_id: 'anna' }) as any[]
    expect(rows.find(item => item.id === paid.payment.id).can_delete).toBe(0)
    const rate = rows.find(item => item.source === 'daily_rate')
    expect(rate.can_delete).toBe(0)
    expect(() => staff.deleteSalary(rate.id, tenant, owner)).toThrow('Автоматичне нарахування')
  })

  it('the statement shows the debt of earlier months separately', () => {
    at('2026-11-20'); manual('anna', 'bonus', 5000); at('2026-12-26')
    expect(staff.salarySummary('2026-12').find((item: any) => item.employee_id === 'anna')).toMatchObject({ earned: 0, balance: 0, balance_before: 5000 })
  })

  it('the main PC starts the count and accrues on opening a shift; the manager PC does not', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    expect(main).toContain("if (localNetwork?.getStatus().mode !== 'client') noteSalaryCount(session.tenant_id)")
    expect(main).toContain('requireLocalStaff().accrueOpenedShifts(session.tenant_id)')
    expect(main).toContain("owner: session.role === 'owner'")
  })
})
