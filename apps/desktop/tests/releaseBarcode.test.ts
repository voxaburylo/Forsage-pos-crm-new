import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { barcodesWithout, productBarcodes, releaseNote, releaseProductBarcode } from '../src/repositories/releaseBarcode'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'

// 03.12.2026 (власник): «по цьому штрихкоду інший товар» — кнопка в червоному рядку накладної забирає код у чужої картки.
describe('release a barcode from another card (invoice red row)', () => {
  it('drops exactly that code; a released primary is replaced by the first extra one', () => {
    expect(barcodesWithout('111', ['222', '333'], '222')).toEqual({ barcode: '111', additional: ['333'], found: true })
    expect(barcodesWithout('111', ['222', '333'], '111')).toEqual({ barcode: '222', additional: ['333'], found: true })
    expect(barcodesWithout('111', [], '111')).toEqual({ barcode: null, additional: [], found: true })
    expect(barcodesWithout('111', ['222'], '999')).toEqual({ barcode: '111', additional: ['222'], found: false })
    // Пробіли, дефіси й крапки в коді не заважають (у даних є літера «s»: регулярний вираз із \s не зламався).
    expect(barcodesWithout(' 48-20 s12 ', ['5s'], '4820s12')).toEqual({ barcode: '5s', additional: [], found: true })
  })

  it('keeps the old code in the note of the card it was taken from', () => {
    const when = new Date('2026-12-03T10:00:00Z')
    expect(releaseNote(null, '2005018495198', 'Сайлентблок 2108', when)).toBe('03.12.2026: штрихкод 2005018495198 передано в накладній товару «Сайлентблок 2108».')
    expect(releaseNote('стара примітка', '1', '', when)).toBe('стара примітка\n03.12.2026: штрихкод 1 передано в накладній товару «з накладної».')
    expect(releaseNote(null, '5906534006271', null, when, 'card')).toBe('03.12.2026: штрихкод 5906534006271 прибрано з картки (кнопка ✕ у додаткових штрихкодах).')
  })

  describe('on the till database', () => {
    let root: string, db: LocalDatabase, catalog: LocalCatalogRepository
    beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'forsage-release-barcode-')); db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db) })
    afterEach(() => { db.close(); if (path.dirname(root) === tmpdir() && path.basename(root).startsWith('forsage-release-barcode-')) rmSync(root, { recursive: true, force: true }) })
    const save = (input: Parameters<LocalCatalogRepository['saveProduct']>[0]) => catalog.saveProduct(input)

    it('takes the code away, keeps prices, stock, article and cross numbers with their brand, and queues the card', () => {
      catalog.saveProduct({ id: 'x', sku: 'X-1', name: 'Старий товар', barcode: '111', additional_barcodes: ['2005018495198'], qty_on_hand: 4, purchase_price: 10000, retail_price: 15000 })
      catalog.changeCrossNumbers('x', { add: [{ number: 'ABC123', brand: 'Febi' }], source: 'Картка товару' })
      const crossesBefore = db.prepare('SELECT cross_number, brand, source FROM product_cross_numbers WHERE product_id=? AND deleted_at IS NULL').all('x')
      expect(catalog.findByBarcode('2005018495198')?.id).toBe('x')
      const outboxBefore = (db.prepare("SELECT COUNT(*) n FROM sync_outbox WHERE aggregate_id='x'").get() as { n: number }).n

      const saved = releaseProductBarcode(db, save, { productId: 'x', barcode: '2005018495198', toName: 'Сайлентблок 2108' }, tenant, new Date('2026-12-03T10:00:00Z'))

      expect(saved).toMatchObject({ sku: 'X-1', barcode: '111', qty_on_hand: 4, purchase_price: 10000, retail_price: 15000 })
      expect((db.prepare('SELECT notes FROM products WHERE id=?').get('x') as { notes: string }).notes).toContain('штрихкод 2005018495198 передано в накладній товару «Сайлентблок 2108»')
      expect(catalog.findByBarcode('2005018495198')).toBeNull()
      expect(catalog.findByBarcode('111')?.id).toBe('x')
      expect(db.prepare('SELECT cross_number, brand, source FROM product_cross_numbers WHERE product_id=? AND deleted_at IS NULL').all('x')).toEqual(crossesBefore)
      expect((db.prepare("SELECT COUNT(*) n FROM sync_outbox WHERE aggregate_id='x'").get() as { n: number }).n).toBeGreaterThan(outboxBefore)
      // Тепер цей код може взяти нова картка (так зробить рядок накладної під час проведення).
      expect(catalog.saveProduct({ id: 'y', sku: 'Y-1', name: 'Сайлентблок 2108', barcode: '2005018495198', qty_on_hand: 0 }).barcode).toBe('2005018495198')
    })

    it('a released primary code gives way to the extra one; a code the card no longer has is refused without changes', () => {
      catalog.saveProduct({ id: 'x', sku: 'X-1', name: 'Старий товар', barcode: '111', additional_barcodes: ['222'], qty_on_hand: 1 })
      expect(releaseProductBarcode(db, save, { productId: 'x', barcode: '111' }).barcode).toBe('222')
      const before = db.prepare('SELECT * FROM products WHERE id=?').get('x')
      expect(() => releaseProductBarcode(db, save, { productId: 'x', barcode: '111' })).toThrow('уже не належить картці')
      expect(() => releaseProductBarcode(db, save, { productId: '', barcode: '111' })).toThrow('Некоректний')
      expect(db.prepare('SELECT * FROM products WHERE id=?').get('x')).toEqual(before)
    })
    it('card ✕ (03.12, змазка й щітка K2): lists extra codes, removes the lubricant code from the brush, the code is free again', () => {
      catalog.saveProduct({ id: 'brush', sku: 'K503', name: 'Щітка K2 (K503)', barcode: '5906534021649', additional_barcodes: ['5906534006271', '48s20'], qty_on_hand: 2, retail_price: 11500 })
      expect(productBarcodes(db, 'brush')).toEqual({ barcode: '5906534021649', additional: ['48s20', '5906534006271'] })
      expect(catalog.findByBarcode('5906534006271')?.id).toBe('brush')
      const saved = releaseProductBarcode(db, save, { productId: 'brush', barcode: '5906534006271', source: 'card' }, tenant, new Date('2026-12-03T10:00:00Z'))
      expect(saved).toMatchObject({ barcode: '5906534021649', qty_on_hand: 2, retail_price: 11500 })
      expect(productBarcodes(db, 'brush')).toEqual({ barcode: '5906534021649', additional: ['48s20'] })
      expect(catalog.findByBarcode('5906534006271')).toBeNull()
      expect((db.prepare('SELECT notes FROM products WHERE id=?').get('brush') as { notes: string }).notes).toContain('штрихкод 5906534006271 прибрано з картки')
      expect(catalog.saveProduct({ id: 'can', sku: '0725', name: 'Проникаюча змазка K2 250мл', barcode: '5906534006271', qty_on_hand: 0, retail_price: 15500 }).barcode).toBe('5906534006271')
      expect(() => productBarcodes(db, '')).toThrow('Некоректна картка')
    })
  })

  it('is available to everyone who enters receiving, on the main PC and through the web', () => {
    for (const role of ['owner', 'admin', 'manager', 'cashier', 'storekeeper']) expect(isDesktopChannelAllowed('desktop:catalog:release-barcode', role), role).toBe(true)
    for (const role of ['sto_viewer', 'tire_worker']) expect(isDesktopChannelAllowed('desktop:catalog:release-barcode', role), role).toBe(false)
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    expect(main).toContain("handleDesktopIpc('desktop:catalog:release-barcode'")
    expect(main).toContain("handleDesktopIpc('desktop:catalog:list-barcodes'")
    for (const role of ['owner', 'admin', 'manager', 'cashier', 'storekeeper']) expect(isDesktopChannelAllowed('desktop:catalog:list-barcodes', role), role).toBe(true)
    expect(readFileSync(new URL('../src/desktopApi.ts', import.meta.url), 'utf8')).toContain("ipcRenderer.invoke('desktop:catalog:release-barcode', input)")
  })
})
