import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { readCashJournal } from '../src/repositories/pos/cashJournal'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'

// 26.12.2026, огляд «Чеків та касових операцій», пп. 1, 2, 26–29 і список минулих змін.
let root: string, db: LocalDatabase, pos: LocalPosRepository
const ts = new Date().toISOString()
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-cash-journal-')); db = new LocalDatabase(root); pos = new LocalPosRepository(db)
  for (const [id, name, role] of [['owner', 'Власник', 'owner'], ['first', 'Перший', 'cashier'], ['second', 'Другий', 'cashier']])
    db.prepare('INSERT INTO staff_users(id,tenant_id,full_name,role,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, tenant, name, role, ts, ts)
})
afterEach(() => {
  db.close()
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-cash-journal-')) rmSync(root, { recursive: true, force: true })
})
function move(shift: string, user: string, type: string, amount: number, at = ts, source = 'cashbox') {
  db.prepare('INSERT INTO cash_operations(id,tenant_id,shift_id,user_id,type,source,amount,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(randomUUID(), tenant, shift, user, type, source, amount, type, at, at)
}
const actor = (id: string, role: string) => ({ id, role, tenant_id: tenant })

it('shows salary and supplier money and the real drawer, so the page agrees with the shift closing', () => {
  const shift = pos.openShift({ cashier_id: 'first', opening_cash: 100000 })
  move(shift, 'first', 'sale_cash', 50000); move(shift, 'first', 'cash_in', 20000, ts, 'change_fund')
  move(shift, 'first', 'salary_payout', 30000); move(shift, 'first', 'supplier_payment', 40000); move(shift, 'first', 'cash_out', 10000)
  const journal = pos.cashJournal(actor('first', 'cashier'))
  expect(journal).toMatchObject({ scope: 'shift', shift_id: shift, total_in: 20000, total_out: 80000 })
  expect(journal.rows.map(row => row.kind).sort()).toEqual(['cash_in', 'cash_out', 'salary_payout', 'supplier_payment'])
  expect(journal.rows.find(row => row.kind === 'cash_in')).toMatchObject({ type: 'in', source: 'change_fund', cashier_name: 'Перший' })
  // 1000 + 500 + 200 − 300 − 400 − 100
  expect(journal.drawers).toEqual([{ shift_id: shift, cashier_id: 'first', cashier_name: 'Перший', amount: 90000 }])
  expect(journal.drawers[0].amount).toBe(pos.getExpectedCash('first')!.expected_amount)
  expect(pos.getCashOperationSummary(shift)).toEqual({ total_in: 20000, total_out: 80000, net: -60000 })
})

it('gives a cashier only the own shift and the owner every cashier for the day', () => {
  const first = pos.openShift({ cashier_id: 'first', opening_cash: 0 }), second = pos.openShift({ cashier_id: 'second', opening_cash: 5000 })
  move(first, 'first', 'cash_in', 1000); move(second, 'second', 'cash_in', 2000)
  expect(pos.cashJournal(actor('first', 'cashier')).rows.map(row => row.amount)).toEqual([1000])
  const owner = pos.cashJournal(actor('owner', 'owner'))
  expect(owner).toMatchObject({ scope: 'day', shift_id: null, total_in: 3000 })
  expect(owner.rows.map(row => row.cashier_name).sort()).toEqual(['Другий', 'Перший'])
  expect(owner.drawers.map(drawer => drawer.amount).sort()).toEqual([1000, 7000])
  expect(pos.cashJournal(actor('manager', 'manager'))).toMatchObject({ scope: 'shift', shift_id: null, rows: [], drawers: [] })
})

it('counts the owner day by the Kyiv date, not by UTC', () => {
  const shift = pos.openShift({ cashier_id: 'first', opening_cash: 0 })
  move(shift, 'first', 'cash_in', 100, '2026-12-25T21:59:00.000Z') // 23:59 25.12 у Києві
  move(shift, 'first', 'cash_in', 200, '2026-12-25T22:01:00.000Z') // 00:01 26.12
  move(shift, 'first', 'cash_in', 400, '2026-12-26T21:59:00.000Z') // 23:59 26.12
  expect(readCashJournal(db, actor('owner', 'owner'), new Date('2026-12-26T21:59:30.000Z')).rows.map(row => row.amount)).toEqual([400, 200])
})

it('tells what to do when there is not enough cash, without a payout choice that is not there', () => {
  const shift = pos.openShift({ cashier_id: 'first', opening_cash: 5000 })
  const take = () => pos.createCashOperation({ shift_id: shift, user_id: 'first', type: 'out', amount: 6000 })
  expect(take).toThrow('Доступно 50.00 грн. Вкажіть меншу суму або спочатку внесіть готівку.')
  expect(take).not.toThrow('інший спосіб')
})

it('lists closed shifts with the money handed over, the change left and the difference', () => {
  const shift = pos.openShift({ cashier_id: 'first', opening_cash: 260000 })
  move(shift, 'first', 'cash_out', 5000)
  pos.closeShift('first', 250000, 'бракує 50 грн', shift, tenant, 'owner', 'first', 50000)
  pos.openShift({ cashier_id: 'second' })
  expect(pos.listClosedShifts()).toEqual([expect.objectContaining({ id: shift, cashier_name: 'Перший', handed_over: 200000, left_in_drawer: 50000, variance: -5000, notes: 'бракує 50 грн' })])
  for (const role of ['owner', 'admin'] as const) expect(isDesktopChannelAllowed('desktop:pos:list-closed-shifts', role)).toBe(true)
  for (const role of ['manager', 'cashier', 'storekeeper'] as const) expect(isDesktopChannelAllowed('desktop:pos:list-closed-shifts', role)).toBe(false)
  expect(isDesktopChannelAllowed('desktop:pos:cash-journal', 'cashier')).toBe(true)
  expect(isDesktopChannelAllowed('desktop:pos:cash-journal', 'storekeeper')).toBe(false)
})
