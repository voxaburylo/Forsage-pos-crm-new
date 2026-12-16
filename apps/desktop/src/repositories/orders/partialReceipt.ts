import type { LocalDatabase } from '../../db/localDatabase'

// Keep the original keys readable, including SKU-only lines whose product is known
// only from an invoice. The indexed prefix is scoped to one tenant/order/line.
export function arrivalPrefix(tenant: string, order: string, line: string) {
  return 'order-arrival-part:' + JSON.stringify([tenant, order, line]).slice(0, -1) + ','
}

export function carryPartialArrival(db: LocalDatabase, tenant: string, order: string, line: string, at: string, nextOrder = order) {
  const prefix = arrivalPrefix(tenant, order, line)
  db.prepare(`
    UPDATE app_meta SET key = ? || substr(key, length(?) + 1),
      value_json = json_set(value_json, '$.version', ?), updated_at = ?
    WHERE key >= ? AND key < ? AND json_extract(value_json, '$.version') = (
      SELECT updated_at FROM customer_order_items WHERE tenant_id=? AND order_id=? AND id=? AND deleted_at IS NULL
    )`).run(arrivalPrefix(tenant, nextOrder, line), prefix, at, at, prefix, prefix + '\uffff', tenant, order, line)
}

// A posted part of a line can be put in a cell. It does not reserve that line
// or make it eligible for issue. Like automatic receipt, ignore old revisions
// and canceled invoices. The key range uses the app_meta primary key.
const prefix = "('order-arrival-part:[' || json_quote(i.tenant_id) || ',' || json_quote(i.order_id) || ',' || json_quote(i.id) || ',')"
const liveQuantity = `CASE WHEN i.source_type='supplier' AND i.item_type<>'service'
    AND i.item_status IN ('ordered','pending') THEN (
    SELECT ROUND(SUM(r.value), 3) FROM app_meta a
    JOIN json_each(CASE WHEN json_valid(a.value_json) THEN a.value_json END, '$.receipts') r
    JOIN supply_invoices s ON s.tenant_id=i.tenant_id AND s.id=r.key AND s.status='posted' AND s.deleted_at IS NULL
    WHERE a.key>=${prefix} AND a.key<${prefix} || char(65535)
      AND CASE WHEN json_valid(a.value_json) THEN json_extract(a.value_json,'$.version') END = i.updated_at
      AND (i.product_id IS NULL OR a.key=${prefix} || json_quote(i.product_id) || ']')
      AND r.type IN ('integer','real') AND r.value>0
  ) END`

// Only the calculated quantity goes to the manager replica, never the invoices.
// On the till this key is absent. The copy is read-only and version-bound.
export const partialReceiptColumn = `COALESCE(${liveQuantity},
  CASE WHEN i.source_type='supplier' AND i.item_type<>'service' AND i.item_status IN ('ordered','pending')
  THEN (SELECT CAST(value_json AS REAL) FROM app_meta
    WHERE key='copy-received:'||i.tenant_id||':'||i.order_id||':'||i.id AND updated_at=i.updated_at)
  END) AS partial_received_qty`

export function copyReceiptProjection(columns:string[]) {
  columns.push('partial_received_qty')
  return '*, '+liveQuantity+' AS partial_received_qty'
}
