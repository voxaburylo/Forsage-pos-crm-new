import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { compactSearchText, orderRowMatchesSearch, orderSearchWords } from '../src/repositories/orders/orderListSearch'

// 11.12.2026 (перевірка вкладки «Замовлення», незручність 8): пошук шукав лише суцільний шматок тексту.
describe('order list search: words in any order, article without separators', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository
  let wanted = ''

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-order-words-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
    const customerId = randomUUID(), now = new Date().toISOString()
    db.prepare(`INSERT INTO customers (id, tenant_id, phone, full_name, created_at, updated_at)
      VALUES (?, ?, '380671234567', 'Петренко Олег', ?, ?)`).run(customerId, DEFAULT_TENANT_ID, now, now)
    wanted = orders.saveOrder({
      tenant_id: DEFAULT_TENANT_ID, manager_id: randomUUID(), customer_id: customerId,
      vehicle_info: { make: 'Renault', model: 'Megane', vin: 'VF1BR2' },
      items: [
        { id: randomUUID(), name: 'Колодки гальмівні передні s', sku: 'GDB1330', buy_price: 70000, sell_price: 98500, qty: 1, source_type: 'supplier' },
        { id: randomUUID(), name: 'Фільтр масляний s', sku: 'W75/3', buy_price: 20000, sell_price: 36500, qty: 1, source_type: 'supplier' },
      ],
    }).id as string
    orders.saveOrder({ tenant_id: DEFAULT_TENANT_ID, manager_id: randomUUID(),
      items: [{ id: randomUUID(), name: 'Свічка s', sku: 'BKR6E', buy_price: 5000, sell_price: 9500, qty: 4, source_type: 'supplier' }] })
  })

  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-order-words-')) rmSync(root, { recursive: true, force: true })
  })

  const found = (search: string) => orders.listOrders({ search }).map(row => row.id as string)

  it('the words: a phone stays whole, the number sign is dropped, no more than six words', () => {
    expect(orderSearchWords('  Олег   Петренко ')).toEqual(['Олег', 'Петренко'])
    expect(orderSearchWords('067 123 45 67')).toEqual(['067 123 45 67'])
    expect(orderSearchWords('#260')).toEqual(['260'])
    expect(orderSearchWords('№260')).toEqual(['260'])
    expect(orderSearchWords('a b c d e f g h')).toHaveLength(6)
    expect(orderSearchWords('')).toEqual([])
    expect(compactSearchText('W75/3 s')).toBe('w753s')
    expect(compactSearchText('ГДБ-13 30')).toBe('гдб1330')
  })

  it('finds what the solid-text search missed', () => {
    for (const search of ['Олег Петренко', 'петренко олег', 'GDB 1330', 'gdb-1330', 'W753', 'w 75 3', 'Петренко Megane', 'колодки фільтр', 'megane gdb1330', 'VF1BR2 олег']) {
      expect(found(search), search).toEqual([wanted])
    }
    const number = String(orders.getOrder(wanted).order_number)
    expect(found('#' + number)).toContain(wanted)
    expect(found('№' + number)).toContain(wanted)
  })

  it('what worked before still works', () => {
    for (const search of ['Петренко', 'GDB1330', 'W75/3', 'megane', '067 123 45 67', '0671234567', 'масляний s']) {
      expect(found(search), search).toEqual([wanted])
    }
  })

  it('every word must be found: a foreign word finds nothing; wildcards are literal', () => {
    expect(found('Петренко свічка')).toEqual([])
    expect(found('олег BKR6E')).toEqual([])
    expect(found('%')).toEqual([])
    expect(found('gd')).toEqual([wanted])
  })

  it('finds a free contact and separate handwritten lines on the till and manager PC', () => {
    const draft = orders.saveOrder({ manager_id: randomUUID(), source: 'mobile_draft', items: [],
      vehicle_info: { draft_contact: { name: 'Шпак Олена', phone: '+38 (050) 876-54-32' },
        draft_list: ['Пильовик', 'Ліва опора W-83/7'], draft_checked: [1], vin: 'TEST992' } })
    for (const search of ['ОЛЕНА шпак', '0508765432', '+380508765432', '050 876-54-32', '876.54.32',
      'Шпак опора', 'пильовик ліва', 'TEST992 олена', 'w837', 'W-83/7']) {
      expect(found(search), search).toEqual([draft.id])
      expect(orderRowMatchesSearch(draft, search), search).toBe(true)
    }
    for (const search of ['Олена свічка', 'draft_list', 'draft_checked', 'draft_contact', 'опора GDB1330', '0508765433']) {
      expect(found(search), search).toEqual([])
      expect(orderRowMatchesSearch(draft, search), search).toBe(false)
    }
    const active = orders.updateOrderStatus(draft.id, 'new')
    expect(found('опора')).toEqual([])
    expect(orderRowMatchesSearch(active, 'опора')).toBe(false)
    expect(found('Шпак')).toEqual([active.id])
    expect(orderRowMatchesSearch(active, 'Шпак')).toBe(true)
  })

  it('ignores malformed notes and a stale contact after selecting a real customer', () => {
    const customer_id = orders.getOrder(wanted).customer_id
    const linked = orders.saveOrder({ manager_id: randomUUID(), source: 'mobile_draft', items: [], customer_id,
      vehicle_info: { draft_contact: { name: 'Старий', phone: '0507778888' }, draft_list: ['Рейка'] } })
    const broken = orders.saveOrder({ manager_id: randomUUID(), source: 'mobile_draft', items: [],
      vehicle_info: { draft_contact: { name: ['Старий'], phone: 380507778888 }, draft_list: ['Інше', { name: 'Зайве' }] } })
    for (const search of ['Старий', '050 777 88 88', 'Інше', 'Зайве']) {
      expect(found(search), search).toEqual([])
      for (const row of [broken, linked]) expect(orderRowMatchesSearch(row, search), search).toBe(false)
    }
    expect(found('рейка Петренко')).toEqual([linked.id])
    expect(orderRowMatchesSearch(linked, 'рейка Петренко')).toBe(true)
  })

  it('the same rule for an order that is already read (the manager PC queue)', () => {
    const row = orders.getOrder(wanted)
    for (const search of ['Олег Петренко', 'GDB 1330', 'W753', 'Петренко Megane', 'колодки фільтр', '067 123 45 67']) {
      expect(orderRowMatchesSearch(row, search), search).toBe(true)
    }
    expect(orderRowMatchesSearch(row, 'Петренко свічка')).toBe(false)
  })
})
