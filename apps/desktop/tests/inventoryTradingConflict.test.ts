import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalInventoryRepository } from '../src/repositories/inventoryRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'

describe('inventory and trading between count and completion', () => {
  let root: string, db: LocalDatabase, inventory: LocalInventoryRepository
  let catalog: LocalCatalogRepository, pos: LocalPosRepository
  let productId: string, sessionId: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-count-conflict-'))
    db = new LocalDatabase(root)
    catalog = new LocalCatalogRepository(db)
    inventory = new LocalInventoryRepository(db)
    pos = new LocalPosRepository(db)
    productId = catalog.upsertProduct({ id: 'part', sku: 'PART', name: 'Part', qty_on_hand: 10, retail_price: 100 }).id
    sessionId = inventory.createSession({ name: 'Count' }).id
    inventory.startSession(sessionId)
    inventory.countProduct(sessionId, { product_id: productId, qty: 10 })
    db.prepare(`INSERT INTO shifts(id, tenant_id, cashier_id, status, opening_cash, opened_at, created_at, updated_at)
      VALUES ('shift', ?, 'cashier', 'open', 0, '2026-09-09', '2026-09-09', '2026-09-09')`).run(tenant)
  })
  afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }) })
  function sell() {
    pos.checkout({ cashier_id: 'cashier', shift_id: 'shift', items: [{ product_id: productId, qty: 1, unit_price: 100 }], payments: [{ method: 'cash', amount: 100 }] })
  }
  it('does not restore a sold unit when completing an older count', () => {
    sell()
    expect(() => inventory.complete(sessionId)).toThrow(/перерах/i)
    expect(catalog.findById(productId)?.qty_on_hand).toBe(9)
    expect(inventory.getSessionData(sessionId).status).toBe('in_progress')
  })
  it.each([false, true])('rejects a draft typed before a sale even if stock recovers (%s)', recovered => {
    const before = inventory.getSessionData(sessionId).items[0]
    sell()
    if (recovered) db.prepare('UPDATE products SET qty_on_hand = 10 WHERE id = ?').run(productId)
    expect(() => inventory.setItemQty(sessionId, before.id, {
      counted_stock: 10, expected_revision: before.edit_revision,
    })).toThrow('DOCUMENT_CONFLICT')
    const current = inventory.getSessionData(sessionId).items[0]
    expect(current.needs_recount).toBe(true)
    expect(() => inventory.complete(sessionId)).toThrow(/перерах/i)
    const saved = inventory.setItemQty(sessionId, current.id, {
      counted_stock: recovered ? 10 : 9, expected_revision: current.edit_revision,
    })
    expect(saved.edit_revision).toBe(inventory.getSessionData(sessionId).items[0].edit_revision)
  })
  it('permits explicit recount after trading and preserves that checkpoint across restart', () => {
    expect(inventory.getSessionData(sessionId).items[0].needs_recount).toBeFalsy()
    sell()
    const item = inventory.getSessionData(sessionId).items[0]
    expect(item.needs_recount).toBe(true)
    expect(inventory.listSessions()[0].recount_count).toBe(1)
    inventory.setItemQty(sessionId, item.id, { counted_stock: 9 })
    expect(inventory.getSessionData(sessionId).items[0].needs_recount).toBeFalsy()
    expect(inventory.listSessions()[0].recount_count).toBeFalsy()
    db.close()
    db = new LocalDatabase(root)
    inventory = new LocalInventoryRepository(db)
    expect(inventory.complete(sessionId)).toEqual({ items_updated: 1 })
    expect(db.prepare('SELECT qty_on_hand qty FROM products WHERE id = ?').get(productId)).toEqual({ qty: 9 })
  })
  it('detects intervening movements even when the net quantity returns to its old value', () => {
    sell()
    db.prepare('UPDATE products SET qty_on_hand = 10 WHERE id = ?').run(productId)
    expect(() => inventory.complete(sessionId)).toThrow(/перерах/i)
  })
  it.each([8, 9, 10])('reviews and syncs the same stock delta after an explicit recount of %i', counted => {
    sell(); sell()
    const item = inventory.getSessionData(sessionId).items[0]
    expect(inventory.setItemQty(sessionId, item.id, { counted_stock: counted, expected_revision: item.edit_revision }))
      .toMatchObject({ expected_stock: 8, counted_stock: counted })
    db.close()
    db = new LocalDatabase(root)
    inventory = new LocalInventoryRepository(db)
    const review = inventory.getSessionData(sessionId)
    expect(review.items[0].expected_stock).toBe(8)
    inventory.complete(sessionId, { expected_revision: review.edit_revision })
    const movements = db.prepare("SELECT qty_delta, qty_after FROM inventory_movements WHERE source_type='inventory'").all()
    expect(movements).toEqual(counted === 8 ? [] : [{ qty_delta: counted - 8, qty_after: counted }])
    const copy = db.prepare("SELECT payload_json FROM sync_outbox WHERE operation_type='inventory.completed'").get() as { payload_json: string }
    expect(JSON.parse(copy.payload_json).items).toEqual([{ product_id: productId, expected_stock: 8, counted_stock: counted }])
  })
  it('keeps an incremental scan stale, but a removed and re-added row starts from the new stock', () => {
    sell()
    const { item } = inventory.scan(sessionId, { product_id: productId })
    expect(() => inventory.complete(sessionId)).toThrow(/перерах/i)
    inventory.removeItem(sessionId, item.id)
    expect(inventory.scan(sessionId, { product_id: productId }).item.expected_stock).toBe(9)
    inventory.complete(sessionId)
  })
  it('blocks a legacy draft whose reviewed quantity does not match the stored baseline', () => {
    sell()
    const item = inventory.getSessionData(sessionId).items[0]
    inventory.setItemQty(sessionId, item.id, { counted_stock: 10 })
    db.prepare('UPDATE inventory_items SET expected_stock = 10 WHERE id = ?').run(item.id)
    expect(() => inventory.complete(sessionId)).toThrow(/перерах/i)
    expect(catalog.findById(productId)?.qty_on_hand).toBe(9)
  })
})
