import type { LocalDatabase } from '../../db/localDatabase'
import { documentRevision } from '../documentRevision'
import { supplyWriteConflict } from '../supplyWriteSafety'

export interface CardPrices { purchase_price: number; retail_price: number }
type Card = CardPrices & { id: string; name: string }
type PriceChange = { id: string; previous: string | null; before: CardPrices; after: CardPrices }
const key = (tenant: string, invoice: string) => 'supply-prices:' + tenant + ':' + invoice
const prices = ({ purchase_price, retail_price }: CardPrices): CardPrices => ({ purchase_price, retail_price })
const valid = (p: CardPrices) => p && Number.isSafeInteger(p.purchase_price) && p.purchase_price >= 0
  && Number.isSafeInteger(p.retail_price) && p.retail_price >= 0

// The local append order distinguishes two receipts even with identical clock
// values. Only live postings can own the current prices.
function latest(db: LocalDatabase, tenant: string, product: string, exclude: string | null) {
  const row = db.prepare(`
    SELECT m.source_id FROM inventory_movements m
    JOIN supply_invoices i ON i.id=m.source_id AND i.tenant_id=m.tenant_id
    WHERE m.tenant_id=? AND m.product_id=? AND m.source_type='supply_invoice'
      AND m.deleted_at IS NULL AND m.source_id IS NOT ? AND i.status='posted' AND i.deleted_at IS NULL
    ORDER BY m.rowid DESC LIMIT 1
  `).get(tenant, product, exclude) as {source_id: string} | undefined
  return row?.source_id ?? null
}

// One durable record per posting, separate from the transient sync queue. In
// receiving, the retail edit precedes posting in the same outer transaction.
export function rememberSupplyPrices(db: LocalDatabase, tenant: string, invoice: string, before: Card[],
    after: ReadonlyMap<string, Card>, timestamp: string, original?: ReadonlyMap<string, CardPrices>) {
  const changes = before.map(card => ({
    id: card.id, previous: latest(db, tenant, card.id, invoice),
    before: prices(original?.get(card.id) ?? card), after: prices(after.get(card.id)!),
  }))
  const value = JSON.stringify({ changes, digest: documentRevision([tenant, invoice, changes]) })
  const inserted = db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)')
    .run(key(tenant, invoice), value, timestamp)
  if (inserted.changes !== 1 || !db.prepare('SELECT 1 FROM app_meta WHERE key=? AND value_json=? AND updated_at=?')
    .get(key(tenant, invoice), value, timestamp)) throw supplyWriteConflict()
}

function readChanges(db: LocalDatabase, tenant: string, invoice: string) {
  const row = db.prepare('SELECT value_json FROM app_meta WHERE key=?').get(key(tenant, invoice)) as {value_json: string} | undefined
  if (!row) return null
  try {
    const { changes, digest } = JSON.parse(row.value_json) as {changes: PriceChange[]; digest: string}
    if (!Array.isArray(changes) || documentRevision([tenant, invoice, changes]) !== digest) return null
    return new Map(changes.map(change => [change.id, change]))
  } catch { return null }
}

export function supplyPriceRollback(db: LocalDatabase, tenant: string, invoice: string, cards: Card[]) {
  const restore = new Map<string, CardPrices>()
  const review: string[] = []
  const history = new Map([[invoice, readChanges(db, tenant, invoice)]])
  for (const card of cards) {
    if (latest(db, tenant, card.id, null) !== invoice) continue
    const current = history.get(invoice)?.get(card.id)
    if (!current || !valid(current.before) || !valid(current.after)) {
      review.push(card.name)
      continue
    }
    // If A was cancelled while B was still active, cancelling B must not
    // resurrect A's prices. Follow only a continuous, verified price chain.
    const target = prices(current.before)
    let previous = current.previous
    const seen = new Set([invoice])
    let uncertain = false
    while (previous) {
      const prior = db.prepare('SELECT status FROM supply_invoices WHERE id=? AND tenant_id=? AND deleted_at IS NULL')
        .get(previous, tenant) as { status: string } | undefined
      if (prior?.status === 'posted') break
      if (prior?.status !== 'cancelled' || seen.has(previous)) { uncertain = true; break }
      seen.add(previous)
      if (!history.has(previous)) history.set(previous, readChanges(db, tenant, previous))
      const link = history.get(previous)?.get(card.id)
      if (!link || !valid(link.before) || !valid(link.after)) { uncertain = true; break }
      if (target.purchase_price === link.after.purchase_price) target.purchase_price = link.before.purchase_price
      if (target.retail_price === link.after.retail_price) target.retail_price = link.before.retail_price
      previous = link.previous
    }
    if (uncertain) { review.push(card.name); continue }
    // Fields can be edited independently. Never overwrite a newer manual edit.
    if (card.purchase_price !== current.after.purchase_price) target.purchase_price = card.purchase_price
    if (card.retail_price !== current.after.retail_price) target.retail_price = card.retail_price
    if (target.retail_price < target.purchase_price) {
      target.retail_price = card.retail_price
      review.push(card.name)
    }
    if (target.purchase_price !== card.purchase_price || target.retail_price !== card.retail_price) restore.set(card.id, target)
  }
  return { restore, review }
}
