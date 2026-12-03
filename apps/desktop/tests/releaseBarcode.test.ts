import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { barcodesWithout, releaseNote, releaseProductBarcode } from '../src/repositories/releaseBarcode'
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
    expect(releaseNote(null, '5906534021649', 'Щітка K2 (K503)', when, 'card')).toBe('03.12.2026: старий штрихкод 5906534021649 передано картці «Щітка K2 (K503)» (у товару один штрихкод).')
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
    it('the K2 case as it is in the database now: the brush card takes its code hidden in the lubricant card, the lubricant keeps its own', () => {
      // Після ручного виправлення 03.12 у картці змазки E0725 основний код балончика, а код щітки й «00» лишились прихованими.
      catalog.saveProduct({ id: 'can', sku: 'E0725', name: 'Мастило K2 аерозоль 250 мл (E0725)', barcode: '5906534006271', additional_barcodes: ['5906534021649', '00'], qty_on_hand: 1, retail_price: 15500 })
      expect(catalog.findByBarcode('5906534021649')?.id).toBe('can')
      const brush = catalog.saveProduct({ id: 'brush', sku: 'K503', name: 'Щітка K2 (K503)', barcode: '5906534021649', qty_on_hand: 1, retail_price: 11500 })
      expect(brush.barcode).toBe('5906534021649')
      expect(catalog.findByBarcode('5906534021649')?.id).toBe('brush')
      expect(catalog.findByBarcode('5906534006271')?.id).toBe('can')
      expect(catalog.findById('can')).toMatchObject({ barcode: '5906534006271', qty_on_hand: 1, retail_price: 15500 })
      // Основний код змазки іншій картці не дістанеться — відмова з назвою й артикулом.
      expect(() => catalog.saveProduct({ id: 'brush', sku: 'K503', name: 'Щітка K2 (K503)', barcode: '5906534006271' })).toThrow('«Мастило K2 аерозоль 250 мл (E0725)», артикул E0725')
    })
  })

  it('has no separate «take the barcode» or «list barcodes» actions any more (03.12 evening: one barcode per card)', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    const api = readFileSync(new URL('../src/desktopApi.ts', import.meta.url), 'utf8')
    for (const channel of ['desktop:catalog:release-barcode', 'desktop:catalog:list-barcodes']) {
      expect(main).not.toContain(`'${channel}'`)
      expect(api).not.toContain(`'${channel}'`)
    }
  })
})
