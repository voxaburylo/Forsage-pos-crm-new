import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalWarehouseRepository } from '../src/repositories/warehouseRepository'

// 21.12.2026 (перевірка агентами, пункт 3): списання не зачіпає товар, заброньований під замовлення.
describe('write-off keeps reserved stock', () => {
  let root: string, db: LocalDatabase, warehouse: LocalWarehouseRepository
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-writeoff-reserves-'))
    db = new LocalDatabase(root); warehouse = new LocalWarehouseRepository(db)
    new LocalCatalogRepository(db).upsertProduct({ id: 'p', name: 'Фільтр', sku: 'F1', qty_on_hand: 10, purchase_price: 100, unit: 'шт' })
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-writeoff-reserves-')) rmSync(root, { recursive: true, force: true }) })
  const stock = () => (db.prepare('SELECT qty_on_hand n FROM products WHERE id=?').get('p') as { n: number }).n
  const reserve = (qty: number) => warehouse.createReserve({ product_id: 'p', qty, user_id: 'cashier' })

  it('refuses to write off into a reserve and keeps the stock', () => {
    reserve(8)
    expect(() => warehouse.createWriteoff({ user_id: 'cashier', reason: 'damage', items: [{ product_id: 'p', qty: 5 }] }))
      .toThrow('вільно 2')
    expect(stock()).toBe(10)
    expect(db.prepare('SELECT count(*) n FROM writeoffs').get()).toEqual({ n: 0 })
  })

  it('writes off the free part', () => {
    reserve(8)
    warehouse.createWriteoff({ user_id: 'cashier', reason: 'damage', items: [{ product_id: 'p', qty: 2 }] })
    expect(stock()).toBe(8)
  })

  it('a released reserve does not block', () => {
    const r = reserve(8)
    warehouse.releaseReserve(r.id)
    warehouse.createWriteoff({ user_id: 'cashier', reason: 'loss', items: [{ product_id: 'p', qty: 5 }] })
    expect(stock()).toBe(5)
  })
})
