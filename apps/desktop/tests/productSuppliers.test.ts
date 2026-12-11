import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { PRODUCT_SUPPLIERS_MAX_PRODUCTS, productSupplierIds, productSuppliers } from '../src/repositories/productSuppliers'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { isLanProxyChannel } from '../src/lan/localNetwork'

describe('у кого купували товар', () => {
  let root: string, db: LocalDatabase, product: string, other: string
  const supplier = (name: string, deleted = false) => {
    const id = randomUUID()
    db.prepare('INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, DEFAULT_TENANT_ID, name, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', deleted ? '2026-02-01T00:00:00Z' : null)
    return id
  }
  const invoice = (supplierId: string, productId: string, price: number, at: string, status = 'posted') => {
    const id = randomUUID()
    db.prepare('INSERT INTO supply_invoices (id, tenant_id, supplier_id, status, posted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, DEFAULT_TENANT_ID, supplierId, status, status === 'posted' ? at : null, at, at)
    db.prepare('INSERT INTO supply_invoice_items (id, tenant_id, invoice_id, product_id, qty, purchase_price, total, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)')
      .run(randomUUID(), DEFAULT_TENANT_ID, id, productId, price, price, at, at)
  }
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-product-suppliers-'))
    db = new LocalDatabase(root)
    const catalog = new LocalCatalogRepository(db)
    product = catalog.upsertProduct({ id: randomUUID(), sku: 'W79s', name: 'Фільтр масляний s', purchase_price: 2500, qty_on_hand: 2 }).id
    other = catalog.upsertProduct({ id: randomUUID(), sku: 'GDB1330s', name: 'Колодки s', purchase_price: 9000, qty_on_hand: 0 }).id
  })
  afterEach(() => {
    db.close()
    if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-product-suppliers-')) rmSync(root, { recursive: true, force: true })
  })

  it('показує останню закупку в кожного постачальника, найновішу першою', () => {
    const omega = supplier('Омега'), gpl = supplier('GPL')
    invoice(omega, product, 2400, '2026-10-01T10:00:00Z')
    invoice(gpl, product, 2600, '2026-11-01T10:00:00Z')
    invoice(omega, product, 2550, '2026-12-01T10:00:00Z')
    expect(productSuppliers(db, [product])).toEqual([
      { product_id: product, supplier_id: omega, supplier_name: 'Омега', purchase_price: 2550, received_at: '2026-12-01T10:00:00Z' },
      { product_id: product, supplier_id: gpl, supplier_name: 'GPL', purchase_price: 2600, received_at: '2026-11-01T10:00:00Z' },
    ])
  })

  it('не бере чернетки, скасовані накладні, видалених постачальників і чужі товари', () => {
    const omega = supplier('Омега'), gone = supplier('Старий', true)
    invoice(omega, product, 2400, '2026-10-01T10:00:00Z', 'draft')
    invoice(omega, product, 2400, '2026-10-02T10:00:00Z', 'cancelled')
    invoice(gone, product, 2300, '2026-10-03T10:00:00Z')
    invoice(omega, other, 9000, '2026-10-04T10:00:00Z')
    expect(productSuppliers(db, [product])).toEqual([])
    expect(productSuppliers(db, [product, other]).map(row => row.product_id)).toEqual([other])
  })

  it('не більше трьох постачальників на товар', () => {
    for (let index = 1; index <= 5; index += 1) invoice(supplier('Постачальник ' + index), product, 2000 + index, `2026-11-0${index}T10:00:00Z`)
    expect(productSuppliers(db, [product]).map(row => row.supplier_name)).toEqual(['Постачальник 5', 'Постачальник 4', 'Постачальник 3'])
  })

  it('приймає лише перелік номерів товарів і не більше дозволеного', () => {
    expect(productSuppliers(db, null)).toEqual([])
    expect(productSuppliers(db, 'x')).toEqual([])
    expect(productSupplierIds([product, product, '', 5, null, ' ' + other + ' '])).toEqual([product, other])
    expect(productSupplierIds(Array.from({ length: 500 }, (_, index) => 'id-' + index))).toHaveLength(PRODUCT_SUPPLIERS_MAX_PRODUCTS)
  })

  it('дія каси дозволена працівникам, іде через головний ПК і прописана в програмі', () => {
    const channel = 'desktop:purchases:product-suppliers'
    for (const role of ['owner', 'manager', 'cashier']) expect(isDesktopChannelAllowed(channel, role as never)).toBe(true)
    expect(isLanProxyChannel(channel)).toBe(true)
    expect(readFileSync(path.join(__dirname, '../src/main.ts'), 'utf8')).toContain(`handleDesktopIpc('${channel}'`)
    expect(readFileSync(path.join(__dirname, '../src/desktopApi.ts'), 'utf8')).toContain(`'${channel}'`)
  })
})
