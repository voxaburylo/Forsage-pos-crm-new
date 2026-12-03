import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'

// 03.12.2026 (тести вкладки «Товари» на копії бази): зміна лише «Місця зберігання» видаляла всі 145 кросів картки
// «MANN W67/1» і писала їх заново з джерелом «Картка товару», без бренду. Так само в робочій базі 02.12 — картка 84772.
describe('saving a product card keeps its cross numbers as they are', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository
  const rows = () => db.prepare(`SELECT cross_number AS n, brand AS b, source AS s, created_at AS c FROM product_cross_numbers
    WHERE product_id = 'a' AND deleted_at IS NULL ORDER BY cross_number`).all() as Array<{ n: string; b: string | null; s: string; c: string }>
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-cross-kept-'))
    db = new LocalDatabase(root)
    catalog = new LocalCatalogRepository(db)
    catalog.saveProduct({ id: 'a', sku: '77282', name: 'Фільтр масляний MANN W67/1 s', qty_on_hand: 9, retail_price: 35500, purchase_price: 26000 })
    catalog.changeCrossNumbers('a', { add: [{ number: '4899-14300', brand: 'Toyota' }, { number: 'OC 195', brand: 'KNECHT' }, 'W 67/1'] })
    db.prepare("UPDATE product_cross_numbers SET source = 'https://www.mann-filter.com/w67/1', created_at = '2026-09-07T07:50:19.000Z' WHERE product_id = 'a'").run()
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-cross-kept-')) rmSync(root, { recursive: true, force: true }) })

  it('a partial save (storage bin) does not touch the crosses at all', () => {
    const before = rows()
    catalog.saveProduct({ id: 'a', sku: '77282', name: 'Фільтр масляний MANN W67/1 s', storage_bin: 'A1' })
    expect(rows()).toEqual(before)
    expect(rows().every(row => row.s.startsWith('https://www.mann-filter.com') && row.c.startsWith('2026-09-07'))).toBe(true)
  })

  it('the same list from the card keeps source and brand; only added and removed numbers change', () => {
    catalog.saveProduct({ id: 'a', sku: '77282', name: 'Фільтр масляний MANN W67/1 s', cross_numbers: ['4899-14300', 'oc 195 ', 'W 67/1'] })
    expect(rows().map(row => [row.n, row.b, row.s.startsWith('https://')])).toEqual([
      ['4899-14300', 'Toyota', true], ['OC 195', 'KNECHT', true], ['W 67/1', null, true]])
    catalog.saveProduct({ id: 'a', sku: '77282', name: 'Фільтр масляний MANN W67/1 s', cross_numbers: ['4899-14300', 'HU 7008 z'] })
    expect(rows().map(row => [row.n, row.b, row.s])).toEqual([
      ['4899-14300', 'Toyota', 'https://www.mann-filter.com/w67/1'], ['HU 7008 z', null, 'Картка товару']])
    // Прибраний номер повертається в картку — знову з’являється (без старого бренду: його видалили разом із номером).
    catalog.saveProduct({ id: 'a', sku: '77282', name: 'Фільтр масляний MANN W67/1 s', cross_numbers: ['4899-14300', 'HU 7008 z', 'OC 195'] })
    expect(rows().map(row => row.n)).toEqual(['4899-14300', 'HU 7008 z', 'OC 195'])
    catalog.saveProduct({ id: 'a', sku: '77282', name: 'Фільтр масляний MANN W67/1 s', cross_numbers: [] })
    expect(rows()).toEqual([])
  })

  it('a number deleted earlier comes back when the card lists it again', () => {
    const id = (db.prepare("SELECT id FROM product_cross_numbers WHERE product_id = 'a' AND cross_number = 'OC 195'").get() as { id: string }).id
    db.prepare("UPDATE product_cross_numbers SET deleted_at = '2026-12-01T00:00:00.000Z' WHERE id = ?").run(id)
    catalog.saveProduct({ id: 'a', sku: '77282', name: 'Фільтр масляний MANN W67/1 s', cross_numbers: ['4899-14300', 'W 67/1', 'OC 195'] })
    expect(rows().find(row => row.n === 'OC 195')).toMatchObject({ b: 'KNECHT' })
  })
})
