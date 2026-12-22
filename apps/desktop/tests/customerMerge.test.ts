import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { customerHistory } from '../src/repositories/customerHistory'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'

// 22.12.2026 (слово власника «роби»): дві картки одного клієнта об'єднуються — нічого не губиться, гроші сходяться.
describe('merging two cards of the same customer', () => {
  let root = ''
  let db: LocalDatabase
  let pos: LocalPosRepository
  const tenant = '00000000-0000-0000-0000-000000000001'
  const now = '2026-12-22T09:00:00.000Z'
  let main = '', dup = ''

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-customer-merge-'))
    db = new LocalDatabase(root)
    pos = new LocalPosRepository(db)
    main = pos.saveCustomer({ phone: '+380501111111', full_name: 'Петро Основний' }).data.id
    dup = pos.saveCustomer({ phone: '+380672222222', full_name: 'Петро Дубль', email: 'p@x.ua' }).data.id
    db.prepare('UPDATE customers SET debt_balance = 10000, bonus_balance = 500 WHERE id = ?').run(main)
    db.prepare("UPDATE customers SET debt_balance = 20000, bonus_balance = 1000, deposit_balance = 7000, card_barcode = '2900000000017' WHERE id = ?").run(dup)
    db.prepare(`INSERT INTO bonus_transactions(id, tenant_id, customer_id, amount, transaction_type, created_at, updated_at) VALUES (?, ?, ?, 1000, 'earn', ?, ?)`)
      .run(randomUUID(), tenant, dup, now, now)
    pos.saveCustomerVehicle(main, { make: 'VW', model: 'Golf', vin: 'WVWZZZ1KZAW000001' })
    pos.saveCustomerVehicle(dup, { make: 'VW', model: 'Golf', vin: 'wvwzzz1kzaw000001' })
    pos.saveCustomerVehicle(dup, { make: 'Skoda', model: 'Octavia', vin: 'TMBZZZ1Z0A0000002' })
    db.prepare('DELETE FROM sync_outbox').run()
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-customer-merge-')) rmSync(root, { recursive: true, force: true })
  })
  const card = (id: string) => db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as any

  it('adds the balances, moves history and cars, and removes the duplicate', () => {
    const result = pos.mergeCustomers({ primary_id: main, duplicate_id: dup, user_id: 'owner' })
    expect(card(main)).toMatchObject({ debt_balance: 30000, bonus_balance: 1500, deposit_balance: 7000, email: 'p@x.ua', card_barcode: '2900000000017',
      full_name: 'Петро Основний', phone: '+380501111111', deleted_at: null })
    expect(card(dup)).toMatchObject({ debt_balance: 0, bonus_balance: 0, deposit_balance: 0, card_barcode: null })
    expect(card(dup).deleted_at).not.toBeNull()
    expect(result.data.moved.bonus_transactions).toBe(1)
    expect(customerHistory(db, tenant, main, 'bonus', { limit: 50 }).data).toHaveLength(1)
    // Те саме авто за VIN не подвоїлось; інше перейшло.
    const cars = pos.listCustomerVehicles(main).map((car: any) => String(car.vin).toUpperCase()).sort()
    expect(cars).toEqual(['TMBZZZ1Z0A0000002', 'WVWZZZ1KZAW000001'])
    const queued = db.prepare("SELECT operation_type, aggregate_id, payload_json FROM sync_outbox").all() as any[]
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ operation_type: 'customer.merged', aggregate_id: main })
    const payload = JSON.parse(queued[0].payload_json)
    expect(payload).toMatchObject({ primary_id: main, duplicate_id: dup, debt_balance: 30000, bonus_balance: 1500, deposit_balance: 7000 })
    expect(payload.moved_vehicle_ids).toHaveLength(1)
    expect(payload.dropped_vehicle_ids).toHaveLength(1)
    // Дублікат більше не знаходиться пошуком.
    expect(pos.searchCustomers({ search: 'Петро' }).map((row: any) => row.id)).toEqual([main])
  })

  it('refuses the same card, a missing card and a second merge of the same duplicate — and changes nothing', () => {
    expect(() => pos.mergeCustomers({ primary_id: main, duplicate_id: main })).toThrow('та сама картка')
    expect(() => pos.mergeCustomers({ primary_id: main, duplicate_id: randomUUID() })).toThrow('дублікат не знайдено')
    expect(() => pos.mergeCustomers({ primary_id: randomUUID(), duplicate_id: dup })).toThrow('Основну картку')
    expect(card(main).debt_balance).toBe(10000)
    pos.mergeCustomers({ primary_id: main, duplicate_id: dup })
    expect(() => pos.mergeCustomers({ primary_id: main, duplicate_id: dup })).toThrow('вже об’єднано')
    expect(card(main).debt_balance).toBe(30000)
  })

  it('only the owner and the administrator may merge', () => {
    expect(isDesktopChannelAllowed('desktop:pos:merge-customers', 'owner')).toBe(true)
    expect(isDesktopChannelAllowed('desktop:pos:merge-customers', 'admin')).toBe(true)
    for (const role of ['manager', 'cashier', 'storekeeper', 'sto_viewer']) expect(isDesktopChannelAllowed('desktop:pos:merge-customers', role)).toBe(false)
  })
})
