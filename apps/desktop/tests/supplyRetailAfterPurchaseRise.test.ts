import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalSupplyRepository } from '../src/repositories/supplyRepository'
import { raisedRetailPrice } from '../src/repositories/supply/retailAfterPurchaseRise'

// 05.12.2026 (перевірка математики): після подорожчання в накладній картка ставала «нижче закупки».
describe('posting an invoice raises a retail price that fell below the new purchase price', () => {
  let root = ''
  let db: LocalDatabase
  let catalog: LocalCatalogRepository
  let supply: LocalSupplyRepository

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-supply-retail-'))
    db = new LocalDatabase(root)
    catalog = new LocalCatalogRepository(db)
    supply = new LocalSupplyRepository(db)
  })

  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-supply-retail-')) rmSync(root, { recursive: true, force: true })
  })

  const card = (purchase: number, retail: number) => catalog.upsertProduct({
    id: randomUUID(), sku: `RISE-${randomUUID().slice(0, 6)}s`, name: 'Колодки s', qty_on_hand: 1, purchase_price: purchase, retail_price: retail,
  })
  const post = (productId: string, purchase: number) => {
    const invoice = supply.createInvoice({ items: [{ product_id: productId, qty: 2, purchase_price: purchase }] })
    supply.postInvoice(invoice.id)
  }

  it('the rule: only when retail is below the new purchase; by the grid; up to 5 UAH; never down', () => {
    const settings = { markup_rules: [{ minPrice: 0, maxPrice: 100000, markupPct: 40 }] }
    expect(raisedRetailPrice({ retail: 50000, purchase: 40000, categoryId: null }, settings)).toBeNull()
    expect(raisedRetailPrice({ retail: 40000, purchase: 40000, categoryId: null }, settings)).toBeNull()
    // 410 грн × 1,4 = 574 грн → угору до 575 грн.
    expect(raisedRetailPrice({ retail: 40000, purchase: 41000, categoryId: null }, settings)).toBe(57500)
    // Без сітки — 30%; націнка категорії важливіша за сітку.
    expect(raisedRetailPrice({ retail: 0, purchase: 10000, categoryId: null }, {})).toBe(13000)
    expect(raisedRetailPrice({ retail: 0, purchase: 10000, categoryId: 'c1' }, { ...settings, category_markups: [{ category_id: 'c1', markup_pct: 10 }] })).toBe(11000)
    // Нульова чи від'ємна націнка не опускає нижче закупки.
    expect(raisedRetailPrice({ retail: 0, purchase: 10010, categoryId: null }, { markup_rules: [{ minPrice: 0, maxPrice: 100000, markupPct: -20 }] })).toBe(10500)
  })

  it('a dearer invoice lifts the card; a cheaper one leaves the price alone', () => {
    const dear = card(30000, 35000)
    post(dear.id, 40000)
    expect(catalog.findById(dear.id)).toMatchObject({ purchase_price: 40000, retail_price: 52000, qty_on_hand: 3 })

    const cheap = card(30000, 35000)
    post(cheap.id, 25000)
    expect(catalog.findById(cheap.id)).toMatchObject({ purchase_price: 25000, retail_price: 35000, qty_on_hand: 3 })
  })

  it('the new price goes to the server with the card copy', () => {
    const dear = card(30000, 35000)
    post(dear.id, 40000)
    const copies = db.prepare("SELECT payload_json FROM sync_outbox WHERE aggregate_id = ? ORDER BY sequence DESC").all(dear.id) as Array<{ payload_json: string }>
    expect(copies.length).toBeGreaterThan(0)
    expect(JSON.stringify(JSON.parse(copies[0].payload_json))).toContain('52000')
  })
})
