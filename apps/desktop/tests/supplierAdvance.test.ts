import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { LocalSupplyRepository } from '../src/repositories/supplyRepository'
import { supplierAdvance } from '../src/repositories/supplierAdvance'
import { commitReceiving } from '../src/repositories/receivingCommit'

let root: string, db: LocalDatabase, supply: LocalSupplyRepository, supplier: string
const owner = randomUUID(), product = randomUUID(), at = '2026-12-24T08:00:00Z'
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-supplier-advance-'))
  db = new LocalDatabase(root); supply = new LocalSupplyRepository(db)
  db.prepare('INSERT INTO products(id,tenant_id,sku,name,purchase_price,retail_price,created_at,updated_at) VALUES(?,?,?,?,20000,30000,?,?)')
    .run(product, tenant, 'FS-10s', 'Фільтр masla s', at, at)
  supplier = supply.saveSupplier({ name: 'Постачальник s' }).id
})
afterEach(() => {
  db.close()
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-supplier-advance-')) rmSync(root, { recursive: true, force: true })
})
const invoice = (qty: number, to = supplier) => supply.createInvoice({ supplier_id: to, items: [{ product_id: product, qty, purchase_price: 20000 }] })
const pay = (id: string, amount: number, fund_source: 'owner_funds' | 'supplier_advance' = 'owner_funds') =>
  supply.payInvoice(id, { amount, payment_method: 'transfer', fund_source, user_id: owner })
const post = (id: string) => supply.postInvoice(id, { user_id: owner })
const cancel = (doc: any, asOwner = true) => supply.cancelInvoice(doc.id, tenant, doc.edit_revision, asOwner)
const stock = () => (db.prepare('SELECT qty_on_hand FROM products WHERE id=?').get(product) as any).qty_on_hand
const advance = (id = supplier) => supplierAdvance(db, tenant, id)
const paid = (qty: number, amount = qty * 20000) => { const a = invoice(qty); pay(a.id, amount); return post(a.id) }
const state = () => ['supply_invoices', 'supplier_payments', 'inventory_movements', 'sync_outbox', 'app_meta', 'products'].map(t => db.prepare('SELECT * FROM ' + t).all())

it('10 filters paid 2000: cancel, post 8 from the advance, 400 stay with the supplier', () => {
  const wrong = paid(10)
  const cancelled = cancel(wrong)
  expect(cancelled).toMatchObject({ status: 'cancelled', paid_amount: 200000 })
  expect(stock()).toBe(0); expect(advance()).toBe(200000)
  const last = JSON.parse((db.prepare("SELECT payload_json FROM sync_outbox WHERE operation_type='supplier_invoice.cancelled'").get() as any).payload_json)
  expect(last).toMatchObject({ previous_status: 'posted', paid_amount: 200000 })

  const right = invoice(8); pay(right.id, 160000, 'supplier_advance'); const done = post(right.id)
  expect(done).toMatchObject({ status: 'posted', total: 160000, paid_amount: 160000 })
  expect(stock()).toBe(8); expect(advance()).toBe(40000)
  expect(supply.getSupplierDebts().advances).toEqual([{ supplier_id: supplier, amount: 40000 }])
  // Нових грошей з каси не взято.
  expect(db.prepare('SELECT * FROM cash_operations').all()).toEqual([])
})
it('only the owner may cancel a paid invoice, and nothing changes on refusal', () => {
  const doc = paid(2), before = state()
  expect(() => cancel(doc, false)).toThrow(/лише власник/)
  expect(state()).toEqual(before); expect(advance()).toBe(0)
})
it('a retry after a lost reply does not double the advance or the stock', () => {
  const doc = paid(3); cancel(doc); const before = state()
  cancel(doc); expect(state()).toEqual(before); expect(advance()).toBe(60000)
})
it('cannot spend more than the advance, twice, or from another supplier', () => {
  cancel(paid(2))
  const big = invoice(5)
  expect(() => pay(big.id, 40001, 'supplier_advance')).toThrow(/Авансу/)
  pay(big.id, 40000, 'supplier_advance')
  expect(advance()).toBe(0)
  expect(() => pay(big.id, 1, 'supplier_advance')).toThrow(/Авансу/)
  const foreign = supply.saveSupplier({ name: 'Інший' }).id
  expect(() => pay(invoice(1, foreign).id, 100, 'supplier_advance')).toThrow(/Авансу/)
  expect(advance()).toBe(0)
})
it('cancelling an invoice that was closed by the advance gives the advance back once', () => {
  cancel(paid(5)) // 100 000
  const next = invoice(4); pay(next.id, 80000, 'supplier_advance')
  const posted = post(next.id); expect(advance()).toBe(20000)
  cancel(posted); expect(advance()).toBe(100000); expect(stock()).toBe(0)
})
it('partly paid invoice leaves only what was really paid', () => {
  cancel(paid(5, 30000)); expect(advance()).toBe(30000)
  expect(supply.getSupplierDebts().total_debt).toBe(0)
})
it('sold goods, unpaid drafts and paid drafts keep their old rules', () => {
  const doc = paid(3)
  db.prepare('UPDATE products SET qty_on_hand=1').run()
  expect(() => cancel(doc)).toThrow(/продано/); expect(advance()).toBe(0)
  const draft = invoice(1); pay(draft.id, 100)
  expect(() => cancel(supply.getInvoice(draft.id))).toThrow(/з оплатою/)
  expect(() => supply.deleteInvoice(draft.id)).toThrow(/оплат/)
  expect(() => supply.createInvoice({ supplier_id: supplier, paid_amount: 100, fund_source: 'supplier_advance' as never, items: [{ product_id: product, qty: 1, purchase_price: 100 }] })).toThrow(/Аванс/)
})
it('a supplier with an advance is not deleted; a merge moves the advance', () => {
  cancel(paid(2))
  expect(() => supply.deleteSupplier(supplier)).toThrow(/аванс 400.00/)
  const target = supply.saveSupplier({ name: 'Основний' }).id
  supply.mergeSuppliers(target, supplier)
  expect(advance(target)).toBe(40000); expect(advance(supplier)).toBe(0)
  const next = invoice(2, target); pay(next.id, 40000, 'supplier_advance'); expect(post(next.id).paid_amount).toBe(40000)
})
it('the receiving form closes a new invoice from the advance in one step', () => {
  cancel(paid(4))
  const id = randomUUID()
  const done = commitReceiving(db, { operation_id: randomUUID(), invoice_id: id, tenant_id: tenant, user_id: owner, supplier_id: supplier, invoice_number: 'S-8', notes: null,
    items: [{ client_key: 'a', product_id: product, product_name: 'Фільтр masla s', sku: 'FS-10s', barcode: '', unit: 'шт', qty: 5, purchase_price: 20000, retail_price: 30000, total: 100000 }],
    payments: [{ amount: 80000, payment_method: 'transfer', fund_source: 'supplier_advance', shift_id: null, note: 'Зараховано аванс постачальника' },
      { amount: 20000, payment_method: 'transfer', fund_source: 'owner_funds', shift_id: null, note: null }],
  } as any)
  expect(done).toMatchObject({ status: 'posted', paid_amount: 100000 }); expect(advance()).toBe(0); expect(stock()).toBe(5)
})
