import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalWarehouseRepository } from '../src/repositories/warehouseRepository'

// 21.12.2026 (перевірка агентами, пункт 4): картку з бронню не видаляємо.
describe('deleting a product card with work on it', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository, warehouse: LocalWarehouseRepository
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-product-delete-busy-'))
    db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db); warehouse = new LocalWarehouseRepository(db)
    catalog.upsertProduct({ id: 'p', name: 'Колодки', sku: 'K1', qty_on_hand: 4, purchase_price: 500, unit: 'компл' })
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-product-delete-busy-')) rmSync(root, { recursive: true, force: true }) })
  const row = () => db.prepare('SELECT qty_on_hand q, deleted_at d FROM products WHERE id=?').get('p') as { q: number; d: string | null }

  it('refuses while a reserve is active and changes nothing', () => {
    const moves = () => db.prepare("SELECT count(*) n FROM inventory_movements WHERE product_id='p'").get()
    const before = moves()
    warehouse.createReserve({ product_id: 'p', qty: 2, user_id: 'cashier' })
    expect(() => catalog.deleteProduct('p')).toThrow('бронь')
    expect(row()).toEqual({ q: 4, d: null })
    expect(moves()).toEqual(before)
  })

  it('a reserved card cannot become a service or inactive (QA В3)', () => {
    warehouse.createReserve({ product_id: 'p', qty: 2, user_id: 'cashier' })
    expect(() => catalog.saveProduct({ id: 'p', name: 'Колодки', sku: 'K1', is_service: true } as any)).toThrow('бронь')
    expect(() => catalog.saveProduct({ id: 'p', name: 'Колодки', sku: 'K1', is_active: false } as any)).toThrow('бронь')
    catalog.saveProduct({ id: 'p', name: 'Колодки нові', sku: 'K1' } as any)
  })

  it('deletes as before once the reserve is released', () => {
    const r = warehouse.createReserve({ product_id: 'p', qty: 2, user_id: 'cashier' })
    warehouse.releaseReserve(r.id)
    catalog.deleteProduct('p')
    expect(row().q).toBe(0)
    expect(row().d).not.toBeNull()
  })
})

describe('deleting a product card that is in an open order', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-product-delete-busy-'))
    db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db)
    catalog.upsertProduct({ id: 'p', name: 'Колодки', sku: 'K1', qty_on_hand: 0, purchase_price: 500, unit: 'компл' })
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-product-delete-busy-')) rmSync(root, { recursive: true, force: true }) })
  const order = (status: string) => {
    db.prepare('INSERT INTO customer_orders(id,tenant_id,status,created_at,updated_at) VALUES(?,?,?,?,?)').run('o', DEFAULT_TENANT_ID, status, '2026-12-21', '2026-12-21')
    db.prepare('INSERT INTO customer_order_items(id,tenant_id,order_id,product_id,name,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('oi', DEFAULT_TENANT_ID, 'o', 'p', 'Колодки', '2026-12-21', '2026-12-21')
  }
  it('refuses while the order is open', () => {
    order('ordered')
    expect(() => catalog.deleteProduct('p')).toThrow('відкритому замовленні')
  })
  it('names the order and lets handed items and drafts go (QA А-нове 1–2)', () => {
    order('ordered')
    expect(() => catalog.deleteProduct('p')).toThrow('№')
    db.prepare("UPDATE customer_order_items SET item_status='handed' WHERE id='oi'").run()
    catalog.deleteProduct('p')
  })
  it('a draft order does not hold the card', () => {
    order('lead')
    catalog.deleteProduct('p')
  })
  it('allows it once the order is completed', () => {
    order('completed')
    catalog.deleteProduct('p')
    expect((db.prepare('SELECT deleted_at d FROM products WHERE id=?').get('p') as { d: string | null }).d).not.toBeNull()
  })
})
