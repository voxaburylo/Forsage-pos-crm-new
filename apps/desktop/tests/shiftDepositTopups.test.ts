import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalPosRepository } from '../src/repositories/posRepository'

// 21.12.2026, перевірка QA Б4: поповнення рахунку карткою чи переказом раніше не було видно у звіті зміни.
describe('customer account top-ups in the shift report', () => {
  let root = ''
  let db: LocalDatabase
  let pos: LocalPosRepository

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-topups-'))
    db = new LocalDatabase(root)
    pos = new LocalPosRepository(db)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-topups-')) rmSync(root, { recursive: true, force: true })
  })

  it('shows card, transfer and cash top-ups of this shift, not sales revenue', () => {
    const shift = pos.openShift({ cashier_id: 'cashier', opening_cash: 0 })
    const customer = pos.saveCustomer({ phone: '0501112299', full_name: 'Клієнт' }).data.id
    for (const [method, amount] of [['card', 50_000], ['transfer', 20_000], ['cash', 10_000]] as const) {
      pos.addCustomerDeposit({ customer_id: customer, amount, method, shift_id: shift, user_id: 'cashier', operation_id: randomUUID() })
    }
    const report = pos.getShiftReport('cashier')!
    expect(report.deposit_topups).toEqual({ cash: 10_000, card: 50_000, transfer: 20_000 })
    expect(report.gross_revenue).toBe(0)
  })
})
