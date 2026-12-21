import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalWarehouseRepository } from '../src/repositories/warehouseRepository'

// 21.12.2026 (QA склад 8): «А-1», «а-1» і «А -1» — одна комірка.
describe('cell names are compared without case and spaces', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository, warehouse: LocalWarehouseRepository
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-bin-name-'))
    db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db); warehouse = new LocalWarehouseRepository(db)
    catalog.upsertProduct({ id: 'a', name: 'Фільтр', sku: 'F1', qty_on_hand: 2, storage_bin: 'А-1' } as any)
    catalog.upsertProduct({ id: 'b', name: 'Свічка', sku: 'S1', qty_on_hand: 3, storage_bin: 'Б-2' } as any)
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-bin-name-')) rmSync(root, { recursive: true, force: true }) })
  const bin = (id: string) => (db.prepare('SELECT storage_bin b FROM products WHERE id=?').get(id) as { b: string }).b

  it('refuses to "move" into the same cell written differently', () => {
    expect(() => warehouse.createMovement({ product_id: 'a', qty: 2, to_bin: 'а -1' } as any)).toThrow('уже знаходиться')
  })
  it('a move into an existing cell keeps its spelling', () => {
    warehouse.createMovement({ product_id: 'b', qty: 3, to_bin: 'а-1' } as any)
    expect(bin('b')).toBe('А-1')
  })
})
