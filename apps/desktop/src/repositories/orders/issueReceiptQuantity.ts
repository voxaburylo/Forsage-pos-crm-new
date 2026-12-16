import type { LocalDatabase } from '../../db/localDatabase'
import { arrivalPrefix } from './partialReceipt'
import { rememberExistingStock } from './orderPackages'
import { subtractStockQuantity } from '../stockQuantity'

type Line = {id:string;product_id:string|null;qty:number;item_status:string;source_type:string;
  item_type?:string;partial_received_qty?:number}
type Pick = {id:string;qty:number;verified_received?:number}
const problem = () => Error('Звірте фактичну кількість, картку товару і проведені накладні перед видачею.')

// Only an explicit count on the same linked product can unlock this path. A cached
// count from the manager PC and a plain quantity typed into a sale are insufficient.
function allocation(db:LocalDatabase,tenant:string,order:string,line:Line,pick:Pick) {
  if (!line.product_id || line.source_type!=='supplier' || line.item_type==='service' ||
      !['pending','ordered'].includes(line.item_status) || !Number.isSafeInteger(line.qty) ||
      !Number.isSafeInteger(pick.verified_received) || !Number.isSafeInteger(pick.qty) ||
      !line.partial_received_qty || pick.verified_received!==line.partial_received_qty ||
      pick.qty<=0 || pick.qty>line.partial_received_qty || line.partial_received_qty>=line.qty) throw problem()
  const key=arrivalPrefix(tenant,order,line.id)+JSON.stringify(line.product_id)+']'
  const receipts=db.prepare(`SELECT r.key AS invoice, r.value AS qty, SUM(d.qty) AS posted
    FROM customer_order_items l
    JOIN products p ON p.id=l.product_id AND p.tenant_id=l.tenant_id AND p.deleted_at IS NULL AND p.is_active=1 AND p.is_service=0
    JOIN app_meta a ON a.key=? AND json_extract(a.value_json,'$.version')=l.updated_at
    JOIN json_each(a.value_json,'$.receipts') r ON r.type IN ('integer','real') AND r.value>0
    JOIN supply_invoices s ON s.id=r.key AND s.tenant_id=l.tenant_id AND s.status='posted' AND s.deleted_at IS NULL
    JOIN supply_invoice_items d ON d.tenant_id=l.tenant_id AND d.invoice_id=s.id AND d.product_id=l.product_id AND d.deleted_at IS NULL
    WHERE l.tenant_id=? AND l.id=? AND l.order_id=? AND l.product_id=? AND l.deleted_at IS NULL
      AND (s.supplier_id IS NULL OR l.supplier_id IS NULL OR s.supplier_id=l.supplier_id)
    GROUP BY r.key ORDER BY coalesce(s.posted_at,s.created_at),s.id`)
    .all(key,tenant,line.id,order,line.product_id) as {invoice:string;qty:number;posted:number}[]
  if (receipts.some(r=>!Number.isSafeInteger(r.qty) || r.posted<r.qty) ||
    receipts.reduce((sum,r)=>sum+r.qty,0)!==line.partial_received_qty) throw problem()
  return {key,receipts}
}

export function verifiedPicks(db:LocalDatabase,tenant:string,order:{id:string;items:Line[]},lines:Pick[]) {
  const verified=new Set<string>()
  const lookup=new Map(order.items.map(i=>[i.id,i]))
  for(const pick of lines) {
    if (pick.verified_received===undefined) continue
    const item=lookup.get(pick.id)
    if (!item) throw problem()
    allocation(db,tenant,order.id,item,pick)
    verified.add(item.id)
  }
  return verified
}

// Consume just the selected units, oldest invoice first. Any units still in
// the bin follow the new line through the ordinary order split, with their
// original invoice IDs. All changes share the till transaction and rollback.
export function splitReceipt(db:LocalDatabase,tenant:string,order:string,item:Line,pick:Pick,restId:string,at:string) {
  const {key,receipts}=allocation(db,tenant,order,item,pick)
  let remaining=pick.qty
  const rest:Record<string,number>=Object.create(null)
  for(const {invoice,qty} of receipts) {
    const take=Math.min(qty,remaining)
    if(qty>take) rest[invoice]=subtractStockQuantity(qty,take)
    remaining-=take
  }
  if(remaining) throw problem()
  db.prepare('DELETE FROM app_meta WHERE key=?').run(key)
  if(Object.keys(rest).length) {
    const target=arrivalPrefix(tenant,order,restId)+JSON.stringify(item.product_id)+']'
    db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)')
      .run(target,JSON.stringify({version:at,receipts:rest}),at)
  }
  // Older orders sometimes have a pending supplier line under an ordered header.
  db.prepare("UPDATE customer_order_items SET item_status='ordered' WHERE tenant_id=? AND order_id=? AND id=?")
    .run(tenant,order,restId)
  db.prepare("UPDATE customer_order_items SET item_status='arrived' WHERE tenant_id=? AND order_id=? AND id=?")
    .run(tenant,order,item.id)
  rememberExistingStock(db,tenant,item.id,item.product_id!,at)
}

export function copySplitCar(db:LocalDatabase,tenant:string,order:string,original:string,clone:string) {
  const row=db.prepare('SELECT vehicle_info_json FROM customer_orders WHERE tenant_id=? AND id=?')
    .get(tenant,order) as {vehicle_info_json?:string}
  if (!row.vehicle_info_json) return
  const info=JSON.parse(row.vehicle_info_json)
  if(!Array.isArray(info?.cars))return
  const car=info.cars.find((c:{item_ids?:string[]})=>Array.isArray(c?.item_ids) && c.item_ids.includes(original))
  if (!car) return
  car.item_ids.push(clone)
  db.prepare('UPDATE customer_orders SET vehicle_info_json=? WHERE tenant_id=? AND id=?')
    .run(JSON.stringify(info),tenant,order)
}
