import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalSupplyRepository } from '../src/repositories/supplyRepository'
import { commitReceiving, type ReceivingLine } from '../src/repositories/receivingCommit'
import { linkedRowRenamesCard, linkedRowRenameMessage } from '../src/repositories/receivingRenameGuard'

describe('linked invoice row never turns another card into a different product (03.12.2026)', () => {
  it('detects the incident: lubricant card «0725» vs brush row «K503»', () => {
    const card = { name: 'Проникаюча змазка K2 250мл', sku: '0725' }
    const row = { product_name: 'Щітка K2 для чищення дисків (K503)', sku: 'K503' }
    expect(linkedRowRenamesCard(card, row)).toBe(true)
    expect(linkedRowRenameMessage(card, row)).toContain('Каса не перейменовує чужу картку')
  })
  it('allows the same sku with a new name, the same name with a new sku, AUTO- cards and rows without sku', () => {
    const card = { name: 'Фільтр масляний Ssangyong', sku: 'W 811/80' }
    expect(linkedRowRenamesCard(card, { product_name: 'Фільтр масляний SsangYong Kyron', sku: 'w 811/80' })).toBe(false)
    expect(linkedRowRenamesCard(card, { product_name: 'Фільтр  масляний   sSANGYONG', sku: 'W81180' })).toBe(false)
    expect(linkedRowRenamesCard({ name: 'Без артикулу', sku: 'AUTO-1234' }, { product_name: 'Свічка NGK', sku: 'BKR6E' })).toBe(false)
    expect(linkedRowRenamesCard(card, { product_name: 'Інша назва', sku: '' })).toBe(false)
  })
})

describe('receiving commit refuses the rename and leaves the database unchanged', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository, supplier: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-rename-guard-'))
    db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db)
    supplier = new LocalSupplyRepository(db).saveSupplier({ name: 'Гпл' }).id
  })
  afterEach(() => { db.close(); if (path.basename(root).startsWith('forsage-rename-guard-')) rmSync(root, { recursive: true, force: true }) })
  const snapshot = () => Object.fromEntries(['products', 'product_barcodes', 'supply_invoices', 'inventory_movements', 'sync_outbox']
    .map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]))

  it('the brush row linked to the lubricant card is refused; the lubricant keeps its name, barcode, prices and stock', () => {
    const lubricant = catalog.saveProduct({ id: randomUUID(), sku: '0725', name: 'Проникаюча змазка K2 250мл', barcode: '5906534006271',
      purchase_price: 110, retail_price: 155, qty_on_hand: 1 })
    const row: ReceivingLine = { client_key: randomUUID(), product_id: lubricant.id, product_name: 'Щітка K2 для чищення дисків (K503)',
      sku: 'K503', barcode: '5906534021649', qty: 1, purchase_price: 71, retail_price: 115, category_id: null,
      product_base: { name: lubricant.name, sku: lubricant.sku, barcode: lubricant.barcode, retail_price: 155, storage_bin: null, category_id: null, photo_url: null } }
    const before = snapshot()
    expect(() => commitReceiving(db, { invoice_id: randomUUID(), operation_id: randomUUID(), supplier_id: supplier, items: [row], payments: [] }))
      .toThrow(/RECEIVING_LINE:0:.*не перейменовує чужу картку/s)
    expect(snapshot()).toEqual(before)
    const kept = catalog.findById(lubricant.id)!
    expect([kept.name, kept.sku, kept.barcode, kept.retail_price, kept.qty_on_hand]).toEqual(['Проникаюча змазка K2 250мл', '0725', '5906534006271', 155, 1])
  })

  it('one barcode per card (03.12 evening): an old hidden code of another card does not make the row red — the row takes it', () => {
    const can = catalog.saveProduct({ id: randomUUID(), sku: 'E0725', name: 'Мастило K2 аерозоль 250 мл (E0725)', barcode: '5906534006271',
      additional_barcodes: ['5906534021649'], purchase_price: 110, retail_price: 155, qty_on_hand: 1 })
    const brush = catalog.saveProduct({ id: randomUUID(), sku: 'K503', name: 'Щітка K2 (K503)', purchase_price: 71, retail_price: 115, qty_on_hand: 0 })
    const row: ReceivingLine = { client_key: randomUUID(), product_id: brush.id, product_name: brush.name, sku: 'K503', barcode: '5906534021649',
      qty: 1, purchase_price: 71, retail_price: 115, category_id: null,
      product_base: { name: brush.name, sku: brush.sku, barcode: null, retail_price: 115, storage_bin: null, category_id: null, photo_url: null } }
    commitReceiving(db, { invoice_id: randomUUID(), operation_id: randomUUID(), supplier_id: supplier, items: [row], payments: [] })
    expect(catalog.findByBarcode('5906534021649')?.id).toBe(brush.id)
    expect(catalog.findById(brush.id)?.qty_on_hand).toBe(1)
    expect(catalog.findById(can.id)).toMatchObject({ barcode: '5906534006271', qty_on_hand: 1, retail_price: 155 })
    // Основний код змазки рядок щітки не забере: відмова з назвою й артикулом змазки, база без змін.
    const before = snapshot()
    expect(() => commitReceiving(db, { invoice_id: randomUUID(), operation_id: randomUUID(), supplier_id: supplier,
      items: [{ ...row, client_key: randomUUID(), barcode: '5906534006271' }], payments: [] })).toThrow('RECEIVING_LINE:0:')
    expect(snapshot()).toEqual(before)
  })

  it('a linked row with the card sku and a corrected name still posts', () => {
    const card = catalog.saveProduct({ id: randomUUID(), sku: 'SS-44', name: 'Свічка запалювання', purchase_price: 50, retail_price: 90, qty_on_hand: 0 })
    const row: ReceivingLine = { client_key: randomUUID(), product_id: card.id, product_name: 'Свічка запалювання NGK BKR6E (SS-44)', sku: 'SS-44',
      qty: 4, purchase_price: 50, retail_price: 90, category_id: null,
      product_base: { name: card.name, sku: card.sku, barcode: null, retail_price: 90, storage_bin: null, category_id: null, photo_url: null } }
    commitReceiving(db, { invoice_id: randomUUID(), operation_id: randomUUID(), supplier_id: supplier, items: [row], payments: [] })
    expect(catalog.findById(card.id)?.qty_on_hand).toBe(4)
  })
})
