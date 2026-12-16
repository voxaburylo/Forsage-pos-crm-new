import { createHash } from 'node:crypto'
import type { LocalDatabase } from '../../db/localDatabase'
import { assertPickingVersion, hasPhysicalArrival, type PickOrder } from './orderPicking'

type Contact = 'called' | 'no_answer'
type Order = PickOrder & {
  id: string
  customer_id?: string | null
  customer?: { phone?: string | null } | null
  vehicle_info?: { draft_contact?: { name?: string; phone?: string } } | null
  partial_contact?: Contact | 'changed'
}
type Line = { id:string; item_status:string; item_type?:string; product_id?:string|null; qty?:number; sku?:string|null; partial_received_qty?:number }

const key = (tenant:string, order:string) => 'partial-call:' + tenant + ':' + order
export const partialContactColumn = "(SELECT value_json FROM app_meta a WHERE a.key='partial-call:' || o.tenant_id || ':' || o.id) AS partial_call_json"
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const open = new Set(['new','ordered','in_progress','ready','arrived'])

// A phone number from a handwritten note isn't a customer id. Never write it to the marker.
function recipient(order: Pick<Order, 'customer_id'|'customer'|'vehicle_info'>) {
  if (order.customer_id) return fingerprint(['customer',order.customer_id, order.customer?.phone])
  const contact=order.vehicle_info?.draft_contact
  return fingerprint(['guest',contact?.name, contact?.phone])
}

export function recipientChanged(order: Order, customer_id: Order['customer_id'], vehicle_info: Order['vehicle_info']) {
  return (order.customer_id ?? null) !== (customer_id ?? null) ||
    (!customer_id && recipient(order) !== recipient({ vehicle_info }))
}

function contents(items: readonly Line[]) {
  const goods = items.filter(i => i.item_type !== 'service' && i.item_status !== 'canceled')
  const arrived = goods.filter(i => i.item_status === 'arrived')
  if (!goods.some(hasPhysicalArrival) || arrived.some(i => !i.product_id)) return
  // Same number of lines does not imply the same parts. Reordering or editing
  // prices and comments must not invalidate the conversation.
  const parts = goods.map(i => [i.id, i.product_id, i.sku, i.qty, i.item_status === 'arrived', i.partial_received_qty ?? 0])
    .sort(([a],[b])=>String(a).localeCompare(String(b)))
  return { signature:fingerprint(parts), partial:arrived.length < goods.length }
}

export function readPartialContact(raw: string | null, order: Pick<Order,'status'|'customer_id'|'customer'|'vehicle_info'>, items: Line[]) {
  if (!raw || !open.has(order.status)) return {}
  let saved
  try { saved = JSON.parse(raw) } catch { return {} }
  if (!saved || !['called','no_answer'].includes(saved.outcome) || saved.recipient !== recipient(order)) return {}
  const current = contents(items)
  if (!current) return {}
  return {
    partial_contact: current.partial && current.signature === saved.goods ? saved.outcome : 'changed',
    partial_contact_at: typeof saved.at === 'string' && Number.isFinite(Date.parse(saved.at)) ? saved.at : undefined,
  }
}

export function clearPartialContact(db:LocalDatabase, tenant:string, id:string) {
  db.prepare('DELETE FROM app_meta WHERE key=?').run(key(tenant,id))
}

/** Same transactional version check as physical picking. Only the local
 * conversation and the edit version change; never mark the whole order ready. */
export function recordPartialContact(db:LocalDatabase, tenant:string, order:Order, outcome:Contact, expected:string|undefined, at:string) {
  assertPickingVersion(order, expected ?? '')
  const current = contents(order.items)
  if (!open.has(order.status) || !current?.partial)
    throw Error('Перевірте часткове прибуття перед дзвінком.')
  if (order.partial_contact === outcome) return
  const value = { recipient:recipient(order), goods:current.signature, outcome, at }
  db.prepare(`INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
    .run(key(tenant,order.id), JSON.stringify(value), at)
  db.prepare('UPDATE customer_orders SET updated_at=? WHERE tenant_id=? AND id=?').run(at,tenant,order.id)
}
