import type { LocalDatabase } from '../../db/localDatabase'

// Keep the two directions independent: a remainder may itself be split later.
export function rememberOrderSplit(db:LocalDatabase, tenant:string, source:string, rest:string, at:string) {
  const insert = db.prepare('INSERT INTO app_meta (key,value_json,updated_at) VALUES (?,?,?)')
  insert.run('order-rest:'+tenant+':'+source, JSON.stringify(rest), at)
  insert.run('order-origin:'+tenant+':'+rest, JSON.stringify(source), at)
}

type Link = {id:string; order_number:number; status:string}
type Links = {split_origin?:Link; split_rest?:Link}
type Order = {id:string; customer_id:string|null; sale_id:string|null}

// Only confirmed legacy receipts contain both IDs. Build a read-only index once per database
// instead of walking every prior repayment every time the till reads an order.
type Edges = Map<string,string|null>
const legacy = new WeakMap<LocalDatabase, Map<string,Edges>>()
function receiptLinks(db:LocalDatabase, tenant:string) {
  const tenants=legacy.get(db) ?? new Map<string,Edges>()
  const existing=tenants.get(tenant)
  if (existing) return existing
  const prefix = 'partial-issue:'+tenant+':'
  const receipts = db.prepare(`SELECT s.id AS source, r.id AS rest
    FROM app_meta m
    CROSS JOIN customer_orders s ON s.sale_id=CASE WHEN json_valid(m.value_json) THEN json_extract(m.value_json,'$.result.receipt.sale_id') END
    CROSS JOIN customer_orders r ON r.id=CASE WHEN json_valid(m.value_json) THEN json_extract(m.value_json,'$.result.receipt.rest_order_id') END
    WHERE m.key>=? AND m.key<? AND s.tenant_id=? AND r.tenant_id=s.tenant_id AND s.customer_id=r.customer_id
      AND s.deleted_at IS NULL AND r.deleted_at IS NULL AND s.id<>r.id`)
    .all(prefix,prefix+'~',tenant) as {source:string;rest:string}[]
  const edges:Edges=new Map()
  function unique(key:string,id:string) {
    edges.set(key,edges.has(key) && edges.get(key)!==id ? null : id)
  }
  for (const {source,rest} of receipts) {
    unique('order-origin:'+tenant+':'+rest, source)
    unique('order-rest:'+tenant+':'+source, rest)
  }
  tenants.set(tenant,edges)
  legacy.set(db,tenants)
  return edges
}

// Never infer a link from a comment or a visible order number. Recheck the current owner,
// number and deletion state on every opening, including when using the manager's replica.
export function readOrderSplit(db:LocalDatabase, tenant:string, order:Order):Links {
  if (!order.customer_id) return {}
  const origin = 'order-origin:'+tenant+':'+order.id
  const rest = 'order-rest:'+tenant+':'+order.id
  const history = receiptLinks(db,tenant)
  const row = db.prepare(`SELECT
    (SELECT CASE WHEN json_valid(value_json) THEN json_extract(value_json,'$') END FROM app_meta WHERE key=?) AS parent,
    (SELECT CASE WHEN json_valid(value_json) THEN json_extract(value_json,'$') END FROM app_meta WHERE key=?) AS child`)
    .get(origin,rest) as {parent?:string;child?:string}
  const parentId = row.parent ?? history.get(origin)
  const childId = order.sale_id ? row.child ?? history.get(rest) : null
  if (!parentId && !childId) return {}
  const others = db.prepare(`SELECT id, order_number, status, sale_id FROM customer_orders
    WHERE id IN (?,?) AND tenant_id=? AND customer_id=? AND deleted_at IS NULL AND id<>?`)
    .all(parentId??null,childId??null,tenant,order.customer_id,order.id) as (Link & {sale_id?:string})[]
  const result:Links={}
  for (const {id,order_number,status,sale_id} of others) {
    if (id===parentId && sale_id) result.split_origin={id,order_number,status}
    if (id===childId) result.split_rest={id,order_number,status}
  }
  return result
}
