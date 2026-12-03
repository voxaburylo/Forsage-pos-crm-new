import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalSupplyRepository } from '../src/repositories/supplyRepository'
import { commitReceiving, type ReceivingLine } from '../src/repositories/receivingCommit'
import { archivedSkuMark, claimSkuFromArchived } from '../src/repositories/catalogSkuRelease'

// 03.12.2026, власник: «в оприходуванні міняю штрихкод чи артикул — не дає зберегти. Нехай буде повна заміна,
// дублі не створюються, а йде заміна». Причина: артикул тримала ВИДАЛЕНА картка (після злиття дублів).
describe('an article held by a deleted card', () => {
  it('marks the deleted card’s article with a short id suffix', () => {
    expect(archivedSkuMark(' OC264 ', 'a5b7866e-7012-4200-9af6-b34c75ca87f8')).toBe('OC264~видалено-a5b7866e')
  })
  it('releases deleted holders, refuses a live one, and does nothing for a free article', () => {
    const release = vi.fn()
    const holders = [{ id: 'd1', name: 'Стара', sku: 'X', deleted_at: '2026-09-06' }]
    claimSkuFromArchived('X', 'me', () => holders.shift() ?? null, release)
    expect(release).toHaveBeenCalledTimes(1)
    expect(() => claimSkuFromArchived('X', 'me', () => ({ id: 'live', name: 'Жива картка', sku: 'X', deleted_at: null }), release))
      .toThrow('Артикул «X» уже має інший товар: «Жива картка»')
    claimSkuFromArchived('X', 'me', () => null, release)
    claimSkuFromArchived('X', 'me', () => ({ id: 'me', name: 'Я', sku: 'X', deleted_at: null }), release)
    expect(release).toHaveBeenCalledTimes(1)
  })
})

describe('receiving: changed article and barcode replace them in the same card', () => {
  let root: string, db: LocalDatabase, catalog: LocalCatalogRepository, supplier: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-sku-release-'))
    db = new LocalDatabase(root); catalog = new LocalCatalogRepository(db)
    supplier = new LocalSupplyRepository(db).saveSupplier({ name: 'Тестовий постачальник' }).id
  })
  afterEach(() => { db.close(); if (path.dirname(root) === tmpdir() && path.basename(root).startsWith('forsage-sku-release-')) rmSync(root, { recursive: true, force: true }) })
  const post = (items: ReceivingLine[]) => commitReceiving(db, { invoice_id: randomUUID(), operation_id: randomUUID(), supplier_id: supplier, items, payments: [] })
  const base = (card: { name: string; sku: string; barcode?: string | null }) =>
    ({ name: card.name, sku: card.sku, barcode: card.barcode ?? null, category_id: null, storage_bin: null, retail_price: 27000, photo_url: null })

  it('takes the deleted card’s article and barcode — one live card, stock added, old label still scans', () => {
    // Як на справжній базі: жива картка з AUTO-артикулом, справжній OC264 тримає видалена картка після злиття.
    const live = catalog.saveProduct({ id: randomUUID(), sku: 'AUTO-38C9615B6A4B', name: 'Фільтр масляний MAHLE OC264', barcode: '027067667656', qty_on_hand: 1, purchase_price: 19000, retail_price: 27000 })
    const old = catalog.saveProduct({ id: randomUUID(), sku: 'OC264', name: 'Фільтр масляний Skoda MAHLE OC264', barcode: '4009026095973', qty_on_hand: 0, purchase_price: 18000, retail_price: 26000 })
    catalog.deleteProduct(old.id)
    const activeBefore = (db.prepare('SELECT COUNT(*) AS n FROM products WHERE deleted_at IS NULL').get() as { n: number }).n
    post([{ client_key: randomUUID(), product_id: live.id, product_base: base(live), product_name: live.name, sku: 'OC264', barcode: '4009026095973',
      qty: 2, purchase_price: 19000, retail_price: 27000, category_id: null }])
    const card = db.prepare('SELECT sku, barcode, qty_on_hand FROM products WHERE id=?').get(live.id) as any
    expect(card).toMatchObject({ sku: 'OC264', barcode: '4009026095973', qty_on_hand: 3 })
    expect((db.prepare('SELECT COUNT(*) AS n FROM products WHERE deleted_at IS NULL').get() as { n: number }).n).toBe(activeBefore)
    expect(db.prepare('SELECT sku, deleted_at FROM products WHERE id=?').get(old.id)).toMatchObject({ sku: archivedSkuMark('OC264', old.id) })
    // Старий штрихкод з наклеєних етикеток лишається за цією карткою (правило 22.11.2026).
    expect(catalog.findByBarcode('027067667656')?.id).toBe(live.id)
    expect(catalog.findByBarcode('4009026095973')?.id).toBe(live.id)
    // На сервер іде звичайне оновлення живої картки з новим артикулом; видалена картка не надсилається.
    const sent = db.prepare("SELECT aggregate_id, payload_json FROM sync_outbox WHERE operation_type='product.upsert' ORDER BY rowid DESC LIMIT 1").get() as any
    expect(sent.aggregate_id).toBe(live.id)
    expect(JSON.parse(sent.payload_json)).toMatchObject({ sku: 'OC264', barcode: '4009026095973' })
  })

  it('still refuses an article that another LIVE card has — that is a real duplicate', () => {
    const live = catalog.saveProduct({ id: randomUUID(), sku: 'AUTO-1', name: 'Фільтр масляний MAHLE OC264', qty_on_hand: 1, purchase_price: 19000, retail_price: 27000 })
    catalog.saveProduct({ id: randomUUID(), sku: 'OC264', name: 'Фільтр масляний Skoda MAHLE OC264', qty_on_hand: 4, purchase_price: 20000, retail_price: 27000 })
    expect(() => post([{ client_key: randomUUID(), product_id: live.id, product_base: base(live), product_name: live.name, sku: 'OC264', qty: 1, purchase_price: 19000, retail_price: 27000, category_id: null }]))
      .toThrow(/належить іншому товару/)
    expect(db.prepare('SELECT sku FROM products WHERE id=?').get(live.id)).toMatchObject({ sku: 'AUTO-1' })
  })
})
