import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { readProductCatalogSnapshot } from '../src/repositories/productCatalogSnapshot'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'

// Скарга власника 22.11.2026: «вбивали штрихкод 2005543129087, а програма його не знаходить».
// 17.11 проведення накладної замінило основний штрихкод 81 картки й стерло старий — наклеєні етикетки перестали скануватись.
let root: string, db: LocalDatabase, catalog: LocalCatalogRepository
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-barcode-kept-'))
  db = new LocalDatabase(root)
  catalog = new LocalCatalogRepository(db)
  catalog.saveProduct({ id: 'washer', sku: 'GCH-066', name: 'Омивач скла зимовий Гарячий шоколад 5л', barcode: '2005543129087', unit: 'шт', qty_on_hand: 10 })
})
afterEach(() => {
  db.close()
  if (path.dirname(path.resolve(root)) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-barcode-kept-')) rmSync(root, { recursive: true, force: true })
})

it('keeps the old main barcode working when a partial update sets a new one', () => {
  catalog.saveProduct({ id: 'washer', sku: 'GCH-066', name: 'Омивач скла зимовий Гарячий шоколад 5л', barcode: '2009320428684', unit: 'шт' })
  expect(catalog.findByBarcode('2009320428684')?.id).toBe('washer')
  // Стара етикетка й далі сканується.
  expect(catalog.findByBarcode('2005543129087')?.id).toBe('washer')
  expect(catalog.listProducts({ query: '2005543129087' }).data.map(product => product.id)).toEqual(['washer'])
  // Новий код — основний, старий — додатковий; на сервер їде обидва.
  expect(catalog.findById('washer')?.barcode).toBe('2009320428684')
  const snapshot = readProductCatalogSnapshot(db, 'washer', DEFAULT_TENANT_ID) as { barcode: string; additional_barcodes: string[] }
  expect(snapshot.barcode).toBe('2009320428684')
  expect(snapshot.additional_barcodes).toContain('2005543129087')
})

it('still removes a barcode when the card is saved with an explicit list of barcodes', () => {
  catalog.saveProduct({ id: 'washer', sku: 'GCH-066', name: 'Омивач скла зимовий Гарячий шоколад 5л', barcode: '2009320428684', unit: 'шт', additional_barcodes: [] })
  expect(catalog.findByBarcode('2005543129087')).toBeNull()
  expect(catalog.findByBarcode('2009320428684')?.id).toBe('washer')
})

// 03.12.2026 (власник): «у товару може бути лише один штрихкод». Старий прихований код не тримає іншу картку: картка, що ставить
// його основним, забирає код (у примітці старої картки — запис). Основний код іншої картки — відмова з її назвою й артикулом.
it('a kept old barcode is taken by the card that sets it as its main barcode; a main barcode of another card is refused with its name and article', () => {
  catalog.saveProduct({ id: 'washer', sku: 'GCH-066', name: 'Омивач скла зимовий Гарячий шоколад 5л', barcode: '2009320428684', unit: 'шт', qty_on_hand: 10, retail_price: 25000 })
  expect(catalog.findByBarcode('2005543129087')?.id).toBe('washer')
  const other = catalog.saveProduct({ id: 'other', sku: 'X-1', name: 'Інший товар', barcode: '2005543129087', unit: 'шт' })
  expect(other.barcode).toBe('2005543129087')
  expect(catalog.findByBarcode('2005543129087')?.id).toBe('other')
  const washer = catalog.findById('washer')!
  expect([washer.barcode, washer.qty_on_hand, washer.retail_price]).toEqual(['2009320428684', 10, 25000])
  expect((db.prepare('SELECT notes FROM products WHERE id=?').get('washer') as { notes: string }).notes)
    .toContain('старий штрихкод 2005543129087 передано картці «Інший товар»')
  expect((readProductCatalogSnapshot(db, 'washer', DEFAULT_TENANT_ID) as { additional_barcodes: string[] }).additional_barcodes).not.toContain('2005543129087')
  expect(() => catalog.saveProduct({ id: 'third', sku: 'Z-9s', name: 'Третій товар', barcode: '2009320428684', unit: 'шт' }))
    .toThrow('Є ще такий товар з таким штрихкодом 2009320428684: «Омивач скла зимовий Гарячий шоколад 5л», артикул GCH-066.')
})
