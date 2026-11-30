import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalOrderRepository } from '../src/repositories/orderRepository'

// 30.11.2026 (план замовлень, пакет А): у списку показано VIN, а пошук за ним нічого не знаходив (`VF1BR2` → 0).
describe('orders list: search by the car', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-order-vin-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-order-vin-')) rmSync(root, { recursive: true, force: true })
  })

  const order = (vehicle: unknown, name = 'Фільтр масляний s') => orders.saveOrder({
    manager_id: randomUUID(), vehicle_info: vehicle, items: [{ name, qty: 1, sell_price: 500, source_type: 'supplier' }],
  }).id as string
  const found = (search: string) => orders.listOrders({ search }).map(row => row.id)

  it('finds an order by a part of the VIN, by make and by model, in any letter case', () => {
    const megane = order({ make: 'Renault', model: 'Megane', year: 2008, vin: 'VF1BR2A0H39876543' })
    const other = order({ make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE8L0123456' })
    expect(found('VF1BR2')).toEqual([megane])
    expect(found('vf1br2')).toEqual([megane])
    expect(found('megane')).toEqual([megane])
    expect(found('Skoda')).toEqual([other])
    // Назви полів запису авто («vin», «model») самі не шукаються — лише значення.
    expect(found('model')).toEqual([])
    // Пошук за позицією лишився.
    expect(found('масляний').sort()).toEqual([megane, other].sort())
  })

  it('an order without a car or with a damaged car record does not break the search', () => {
    const plain = order(null)
    const broken = order({ make: 'Ford', vin: 'WF0XXXGCDX1234567' })
    db.prepare('UPDATE customer_orders SET vehicle_info_json = ? WHERE id = ?').run('{not json', broken)
    expect(() => found('WF0XXX')).not.toThrow()
    expect(found('WF0XXX')).toEqual([])
    expect(found('масляний').sort()).toEqual([plain, broken].sort())
  })
})
