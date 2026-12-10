import { createHash } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'

type Line = { product_id: string; qty: number; purchase_price: number }
type Header = { id: string; created_at?: string; supplier_id?: string | null; invoice_number?: string | null; total: number; paid_amount: number }
type Previous = Header & { stamp: string; lines: Line[] }

function numberKey(value?: string | null) {
  return (value || '').trim().toLocaleUpperCase('uk-UA').replace(/\s+/g, '').replace(/^[№#]+/, '').replace(/^0+(?=\d)/, '')
}
const money = (value: number) => (value / 100).toFixed(2) + ' грн'
const key = (item: Line) => item.product_id + ':' + Math.round(item.qty * 1000)
function signature(items: Line[]) {
  return items.map(row => key(row) + ':' + row.purchase_price).sort()
}

// Compare quantities per product as well as the original rows. Never change the posting rows.
function quantities(items: Line[]) {
  const totals = new Map<string, number>()
  for (const row of items) totals.set(row.product_id, (totals.get(row.product_id) ?? 0) + Math.round(row.qty * 1000))
  return totals
}
function overlap(items: Line[], previous: Line[]) {
  const remaining = new Map<string, number>()
  for (const item of previous) remaining.set(key(item), (remaining.get(key(item)) || 0) + 1)
  let count = 0
  for (const item of items) {
    const n = remaining.get(key(item)) || 0
    if (n) { count++; remaining.set(key(item), n - 1) }
  }
  return count
}

/** Runs inside the posting transaction. The prompt is shown only after rollback. */
export function reviewReceiving(db: LocalDatabase, tenant: string, invoice: Header, items: Line[], confirmation?: string, source?: unknown) {
  if (!invoice.supplier_id) return
  const created = Date.parse(invoice.created_at ?? '')
  const draftDate = Number.isFinite(created) ? new Date(created).toISOString() : null
  const rows = db.prepare(`
    SELECT v.id, v.invoice_number, v.total, v.paid_amount, v.created_at, coalesce(v.posted_at,v.created_at) stamp,
           i.product_id, i.qty, i.purchase_price
    FROM supply_invoices v JOIN supply_invoice_items i
      ON i.invoice_id=v.id AND i.tenant_id=v.tenant_id AND i.deleted_at IS NULL
    WHERE v.tenant_id=? AND v.supplier_id=? AND v.id<>? AND v.status='posted' AND v.deleted_at IS NULL
      AND (julianday(coalesce(v.posted_at,v.created_at)) >= julianday('now','-30 days')
        OR ABS(julianday(coalesce(v.posted_at,v.created_at)) - julianday(?)) <= 30
        OR ABS(julianday(v.created_at) - julianday(?)) <= 30)
    ORDER BY stamp DESC, v.id, i.id
  `).all(tenant, invoice.supplier_id, invoice.id, draftDate, draftDate) as unknown as Array<Omit<Previous, 'lines'> & Line>
  const groups = new Map<string, Previous>()
  for (const row of rows) {
    let group = groups.get(row.id)
    if (!group) {
      group = { id: row.id, created_at: row.created_at, invoice_number: row.invoice_number, total: row.total, paid_amount: row.paid_amount, stamp: row.stamp, lines: [] }
      groups.set(row.id, group)
    }
    group.lines.push({product_id: row.product_id, qty: row.qty, purchase_price: row.purchase_price})
  }
  const number = numberKey(invoice.invoice_number)
  const matches = []
  const now = Date.now()
  const totals = quantities(items)
  for (const doc of groups.values()) {
    const stamp = Date.parse(doc.stamp)
    const otherCreated = Date.parse(doc.created_at ?? '')
    const age = Math.min(Math.abs(now - stamp), draftDate ? Math.abs(created - stamp) : Infinity,
      draftDate && Number.isFinite(otherCreated) ? Math.abs(created - otherCreated) : Infinity) / 86400000
    const sameNumber = !!number && number === numberKey(doc.invoice_number)
    if (!sameNumber && age > 7) continue
    const count = overlap(items, doc.lines)
    const other = quantities(doc.lines)
    const full = totals.size === other.size && [...totals].every(([id, qty]) => other.get(id) === qty)
    const near = age <= 1 && count >= 3 && count >= 0.8 * Math.min(items.length, doc.lines.length)
    if (!sameNumber && !full && !near) continue
    matches.push({doc, count, sameNumber, full, rank: (full ? 4 : 0) + (sameNumber ? 2 : 0) + (invoice.total === doc.total ? 1 : 0)})
  }
  if (!matches.length) return
  matches.sort((a, b) => b.rank - a.rank || b.count - a.count)
  const token = createHash('sha256').update(JSON.stringify([tenant, invoice.supplier_id, invoice.id, number, invoice.total,
    invoice.paid_amount, source ?? signature(items), matches.map(({doc}) => doc)])).digest('hex')
  if (token === confirmation) return
  const examples = matches.slice(0, 3).map(({doc, count, sameNumber, full}) => {
    const date = new Date(doc.stamp).toLocaleString('uk-UA', {dateStyle:'short',timeStyle:'short'})
    const label = doc.invoice_number ? '№ ' + doc.invoice_number.replace(/[\r\n]/g, ' ').slice(0, 60) : 'без номера'
    return date + ' · ' + label + ' · ' + money(doc.total) + ' · оплачено ' + money(doc.paid_amount)
      + '\n' + (sameNumber ? 'Збігається номер. ' : '')
      + (full ? 'Усі товари й сумарні кількості збігаються.' : 'Збіг товару й кількості: ' + count + ' з ' + items.length + ' рядків.')
  })
  throw new Error('RECEIVING_REPEAT:' + token + ':У цього постачальника вже є схожа накладна.\n' + examples.join('\n')
    + '\nЗараз: ' + money(invoice.total) + ', оплата ' + money(invoice.paid_amount)
    + '.\nПроведення ще раз додасть товар на склад. Це окрема поставка?')
}
