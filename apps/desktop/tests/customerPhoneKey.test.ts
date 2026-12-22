import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { customerPhoneFragment, customerPhoneKey } from '../src/repositories/pos/customerValidation'

// 22.12.2026 (QA Е3): три написання того самого номера створювали другу картку клієнта.
describe('one customer per phone number, however it is typed', () => {
  let root = ''
  let db: LocalDatabase
  let pos: LocalPosRepository

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-phone-key-'))
    db = new LocalDatabase(root)
    pos = new LocalPosRepository(db)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-phone-key-')) rmSync(root, { recursive: true, force: true })
  })

  it.each(['501234567', '80501234567', '0038 050 123 45 67', '0501234567', '+38 (050) 123-45-67'])('finds the existing customer by %s', (phone) => {
    const old = pos.saveCustomer({ phone: '+380501234567', full_name: 'Євген' }).data
    const again = pos.saveCustomer({ phone, full_name: 'Той самий' })
    expect(again.data.id).toBe(old.id)
    expect(again.meta?.reused).toBe(true)
    expect((db.prepare('SELECT count(*) n FROM customers WHERE deleted_at IS NULL').get() as { n: number }).n).toBe(1)
  })

  it('keeps another number a separate customer and leaves typed search fragments as typed', () => {
    pos.saveCustomer({ phone: '+380501234567', full_name: 'Євген' })
    expect(pos.saveCustomer({ phone: '0501234568', full_name: 'Інший' }).meta?.reused).toBe(false)
    expect(customerPhoneKey('501234567')).toBe('380501234567')
    // неповний номер у пошуку не добудовується: «380501234» шукає саме ці цифри
    expect(customerPhoneFragment('380501234')).toBe('380501234')
    expect(customerPhoneFragment('0501234567')).toBe('380501234567')
    expect(pos.searchCustomers({ search: '380501234' }).length).toBe(2)
    expect(pos.searchCustomers({ search: '501234567' }).length).toBe(1)
  })
})

// 22.12.2026 (QA Е4): пошук клієнта за іменем у будь-якому порядку слів.
describe('customer name search ignores word order', () => {
  let root = ''
  let db: LocalDatabase
  let pos: LocalPosRepository
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-phone-key-'))
    db = new LocalDatabase(root)
    pos = new LocalPosRepository(db)
    pos.saveCustomer({ phone: '+380501234567', full_name: 'Іван Петренко' })
    pos.saveCustomer({ phone: '+380501234568', full_name: 'Іван Сидоренко' })
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-phone-key-')) rmSync(root, { recursive: true, force: true })
  })
  it('finds «Іван Петренко» by «Петренко Іван» in both the quick search and the list', () => {
    expect(pos.searchCustomers({ search: 'Петренко Іван' }).map(row => row.full_name)).toEqual(['Іван Петренко'])
    expect(pos.listCustomers({ search: 'петренко  іван' }).data.map((row: any) => row.full_name)).toEqual(['Іван Петренко'])
    expect(pos.searchCustomers({ search: 'іван' }).length).toBe(2)
    expect(pos.searchCustomers({ search: 'Петренко Олег' }).length).toBe(0)
  })
})
