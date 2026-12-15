import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalSupplyRepository } from '../src/repositories/supplyRepository'
import { commitReceiving } from '../src/repositories/receivingCommit'

let root: string, db: LocalDatabase, supply: LocalSupplyRepository, supplier: string, product: string
function open() {
  db = new LocalDatabase(root)
  supply = new LocalSupplyRepository(db, { requireSupplier: true })
}
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-supply-cancel-'))
  open()
  supplier = supply.saveSupplier({name: 'Постачальник'}).id
  product = new LocalCatalogRepository(db).saveProduct({
    id: randomUUID(), sku: 'F-123', name: 'Фільтр', purchase_price: 10000, retail_price: 15000, qty_on_hand: 2,
  }).id
})
afterEach(() => {
  db.close()
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-supply-cancel-'))
    rmSync(root, {recursive: true, force: true})
})
const line = (purchase_price = 23000, qty = 5) => ({product_id: product, qty, purchase_price})
const draft = (price?: number) => supply.createInvoice({supplier_id: supplier, items: [line(price)]})
const post = (price?: number) => supply.postInvoice(draft(price).id)
const pay = (id: string) => supply.payInvoice(id, {payment_id: randomUUID(), amount: 25000, payment_method: 'cash', fund_source: 'owner_funds'})
const card = () => db.prepare('SELECT qty_on_hand,purchase_price,retail_price FROM products WHERE id=?').get(product)
const snapshot = () => Object.fromEntries(['products','suppliers','supply_invoices','supplier_payments','inventory_movements',
  'customer_orders','stock_reserves','app_meta','sync_outbox'].map(table => [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()]))
const at = '2026-12-01T12:00:00.000Z'

it('refuses to strand order 42, including repeated rows, and accepts the same edit after release', () => {
  const a = supply.createInvoice({supplier_id: supplier, items: [line(10000, 2),line(10000, 3)]})
  const posted = supply.postInvoice(a.id)
  db.prepare("INSERT INTO customer_orders(id,tenant_id,status,order_number,created_at,updated_at) VALUES('ord',?,'ready',42,?,?)")
    .run(tenant, at, at)
  db.prepare("INSERT INTO stock_reserves(id,tenant_id,product_id,order_id,qty,created_at,updated_at) VALUES('res',?,?,'ord',3,?,?)")
    .run(tenant, product, at, at)
  const before = snapshot()
  expect(() => supply.cancelInvoice(a.id,tenant,posted.edit_revision)).toThrow(/Фільтр.*вільно 4.*потрібно 5.*№42/)
  expect(snapshot()).toEqual(before)
  db.prepare("UPDATE stock_reserves SET released_at=? WHERE id='res'").run(at)
  expect(supply.cancelInvoice(a.id,tenant,posted.edit_revision).status).toBe('cancelled')
})
it('counts live standalone reserves and ignores expired and hidden holds', () => {
  const posted = post()
  for (const [id, expires, deleted] of [['a', null, null],['b','2000-01-01',null],['c',null,at]]) {
    db.prepare('INSERT INTO stock_reserves(id,tenant_id,product_id,qty,created_at,updated_at,expires_at,deleted_at) VALUES(?,?,?,6,?,?,?,?)')
      .run(id,tenant,product,at,at,expires,deleted)
  }
  expect(() => supply.cancelInvoice(posted.id)).toThrow('у резерві 6')
  db.exec("UPDATE stock_reserves SET qty=2 WHERE id='a'")
  supply.cancelInvoice(posted.id)
  expect(card()?.qty_on_hand).toBe(2)
})
it.each([23000,5000])('restores the old retail and purchase prices after restart and cleanup, new cost %i', cost => {
  const a = post(cost)
  db.exec('DELETE FROM sync_outbox')
  db.close(); open()
  supply.cancelInvoice(a.id,tenant,a.edit_revision)
  expect(card()).toEqual({qty_on_hand: 2, purchase_price: 10000, retail_price: 15000})
  const after = snapshot()
  supply.cancelInvoice(a.id,tenant,a.edit_revision)
  expect(snapshot()).toEqual(after)
})
it('captures prices before receiving edits the card and preserves a later manual price', () => {
  const invoice_id = randomUUID()
  commitReceiving(db, {supplier_id: supplier, operation_id: randomUUID(), invoice_id, payments: [],
    items: [{...line(12000), client_key: 'a', product_name: 'Фільтр', sku: 'F-123', retail_price: 17900,
      product_base: {name: 'Фільтр', sku: 'F-123', barcode: null, category_id: null, storage_bin: null, retail_price: 15000, photo_url: null}}]})
  expect(card()?.retail_price).toBe(17900)
  supply.cancelInvoice(invoice_id)
  expect(card()?.retail_price).toBe(15000)
  const a = post()
  new LocalCatalogRepository(db).saveProduct({id:product,sku:'F-123',name:'Фільтр',retail_price:32000})
  supply.cancelInvoice(a.id)
  expect(card()).toMatchObject({purchase_price:10000,retail_price:32000})
})
it('does not undo a later receipt of equal cost or resurrect an earlier cancelled price', () => {
  const a = post()
  const b = supply.postInvoice(supply.createInvoice({supplier_id:supplier, items:[line(23000, 2)]}).id)
  supply.cancelInvoice(a.id)
  expect(card()).toEqual({qty_on_hand:4,purchase_price:23000,retail_price:30000})
  supply.cancelInvoice(b.id)
  expect(card()).toEqual({qty_on_hand:2,purchase_price:10000,retail_price:15000})
})
it.each(['missing','damaged'])('preserves prices and persists a warning for %s history', kind => {
  const a = post()
  db.exec(kind === 'missing' ? "DELETE FROM app_meta WHERE key LIKE 'supply-prices:%'"
    : "UPDATE app_meta SET value_json='{}' WHERE key LIKE 'supply-prices:%'")
  expect(supply.cancelInvoice(a.id).price_review).toEqual(['Фільтр'])
  expect(supply.getInvoice(a.id).price_review).toEqual(['Фільтр'])
  expect(card()).toEqual({qty_on_hand:2,purchase_price:23000,retail_price:30000})
})
it('rolls back cancellation if the restored price cannot be queued', () => {
  const a = post(), before = snapshot()
  db.exec("CREATE TRIGGER reject_price BEFORE INSERT ON sync_outbox WHEN NEW.operation_type='product.upsert' BEGIN SELECT RAISE(IGNORE); END")
  expect(() => supply.cancelInvoice(a.id)).toThrow()
  expect(snapshot()).toEqual(before)
})
it.each(['draft','prepaid','posted'])('protects supplier with %s invoice against deletion', mode => {
  const a = draft(20000)
  if (mode === 'posted') supply.postInvoice(a.id)
  if (mode !== 'draft') pay(a.id)
  const before = snapshot()
  expect(() => supply.deleteSupplier(supplier)).toThrow('Постачальника не видалено')
  expect(snapshot()).toEqual(before)
  if (mode === 'posted') {
    supply.saveSupplier({is_active:false},supplier)
    expect(supply.getSupplierDebts().total_debt).toBe(75000)
  }
})
it('retains legacy debt in the summary after deletion but blocks fresh payments and posting', () => {
  const posted = post(20000), a = draft()
  pay(posted.id)
  db.prepare('UPDATE suppliers SET deleted_at=? WHERE id=?').run(at,supplier)
  expect(supply.getSupplierDebts().total_debt).toBe(75000)
  expect(() => pay(posted.id)).toThrow('Постачальника не знайдено')
  expect(() => supply.postInvoice(a.id)).toThrow('Постачальника не знайдено')
})
it('keeps a supplier while the linked customer order is active, including before the first posting', () => {
  db.prepare("INSERT INTO customer_orders(id,tenant_id,status,order_number,created_at,updated_at) VALUES('ord',?,'ordered',44,?,?)")
    .run(tenant, at, at)
  db.prepare("INSERT INTO customer_order_items(id,tenant_id,order_id,name,product_id,supplier_id,created_at,updated_at) VALUES('a',?,'ord','Фільтр',?,?,?,?)")
    .run(tenant,product,supplier,at,at)
  expect(() => supply.deleteSupplier(supplier)).toThrow('№44')
  db.exec("UPDATE customer_orders SET status='archived'")
  expect(supply.deleteSupplier(supplier)).toEqual({ok:true})
})
it('retains a manual reduction that is below the restored cost, flagging the card for review', () => {
  const a = post(5000)
  new LocalCatalogRepository(db).saveProduct({id:product,sku:'F-123',name:'Фільтр',retail_price:9500})
  expect(supply.cancelInvoice(a.id).price_review).toEqual(['Фільтр'])
  expect(card()).toMatchObject({purchase_price:10000,retail_price:9500})
})
it('accepts an unassigned draft but refuses cashier posting, advance or new payments until assigned', () => {
  const a = supply.createInvoice({items:[line()]})
  const before = snapshot()
  expect(() => supply.createInvoice({items:[line()],paid_amount:100,fund_source:'owner_funds'})).toThrow('Виберіть постачальника')
  expect(() => supply.postInvoice(a.id)).toThrow('Виберіть постачальника')
  expect(() => pay(a.id)).toThrow('Виберіть постачальника')
  expect(snapshot()).toEqual(before)
  supply.updateInvoice(a.id,{supplier_id:supplier})
  supply.postInvoice(a.id)
  pay(a.id)
  db.prepare('UPDATE supply_invoices SET supplier_id=NULL WHERE id=?').run(a.id)
  expect(supply.getSupplierDebts()).toMatchObject({total_debt:90000,suppliers:[{supplier_name:'Без постачальника'}]})
})
