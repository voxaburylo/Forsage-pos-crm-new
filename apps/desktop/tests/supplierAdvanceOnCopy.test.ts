import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { LocalSupplyRepository } from '../src/repositories/supplyRepository'
import { supplierAdvance } from '../src/repositories/supplierAdvance'

/** Лише на КОПІЇ бази магазину: FORSAGE_ADVANCE_COPY=<тека копії даних>. Без змінної тест пропускається. */
const root = process.env.FORSAGE_ADVANCE_COPY
it.skipIf(!root)('справжні оплачені накладні скасовуються й проводяться наново з авансу, залишки й аванс повертаються', () => {
  const db = new LocalDatabase(root!), supply = new LocalSupplyRepository(db, { requireSupplier: true })
  const ids = (db.prepare("SELECT id FROM supply_invoices WHERE tenant_id=? AND status='posted' AND paid_amount>0 AND deleted_at IS NULL ORDER BY posted_at DESC LIMIT 60").all(tenant) as any[]).map(r => r.id)
  const refused = new Map<string, number>(); let done = 0
  for (const id of ids) {
    const doc = supply.getInvoice(id), before = supplierAdvance(db, tenant, doc.supplier_id)
    const stock = () => doc.items.map((i: any) => (db.prepare('SELECT qty_on_hand q FROM products WHERE id=?').get(i.product_id) as any).q)
    const was = stock()
    try { supply.cancelInvoice(id, tenant, doc.edit_revision, true) }
    catch (error) {
      const text = (error as Error).message.replace(/«.*$/, '').slice(0, 70)
      refused.set(text, (refused.get(text) ?? 0) + 1)
      expect(stock()).toEqual(was); expect(supplierAdvance(db, tenant, doc.supplier_id)).toBe(before); continue
    }
    expect(supplierAdvance(db, tenant, doc.supplier_id)).toBe(before + doc.paid_amount)
    const copy = supply.createInvoice({ supplier_id: doc.supplier_id, invoice_number: 'copy-' + randomUUID(), items: doc.items.map((i: any) => ({ product_id: i.product_id, qty: i.qty, purchase_price: i.purchase_price, total: i.total })) })
    supply.payInvoice(copy.id, { amount: doc.paid_amount, payment_method: 'transfer', fund_source: 'supplier_advance', user_id: doc.posted_by })
    try { supply.postInvoice(copy.id, { user_id: doc.posted_by }) }
    catch (error) { const token = /RECEIVING_REPEAT:([0-9a-f]+)/.exec((error as Error).message)?.[1]; if (!token) throw error; supply.postInvoice(copy.id, { user_id: doc.posted_by, repeat_confirmation: token }) }
    expect(supplierAdvance(db, tenant, doc.supplier_id)).toBe(before); expect(stock()).toEqual(was); done++
  }
  console.log('скасовано й проведено наново', done, 'із', ids.length, '; відмови', JSON.stringify([...refused]))
  expect(done).toBeGreaterThan(0)
  expect((db.prepare('PRAGMA integrity_check').get() as any).integrity_check).toBe('ok')
  db.close()
}, 60_000)
