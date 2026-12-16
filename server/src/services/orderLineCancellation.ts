import type { PoolClient } from 'pg'
import { AppError } from '../middleware/errorHandler.js'
import { orderStatusFromItems } from './sync/orderReadiness.js'

type Line = {id:string;qty:number;sell_price:number;core_deposit_amount?:number;item_status:string;source_type:string}
type Header = {status:string;total_amount:number;total_paid:number;prepayment:number;discount_amount:number}
const changed=()=>new AppError('ORDER_CHANGED','Замовлення змінилося. Оновіть його та звірте оплату.',409)

export function afterLineCancellation(order:Header,lines:Line[],itemId:string) {
  const item=lines.find(i=>i.id===itemId)
  if (!item || !['pending','ordered'].includes(item.item_status) ||
      lines.some(i=>['handed','returned'].includes(i.item_status)))throw changed()
  const active=lines.filter(i=>i.item_status!=='canceled')
  const rest=active.filter(i=>i.id!==itemId)
  const goods=(i:Line)=>Math.round(Number(i.sell_price)*Number(i.qty))
  const amount=(i:Line)=>goods(i)+Math.round(Number(i.core_deposit_amount??0)*Number(i.qty))
  const total=rest.reduce((sum,i)=>sum+amount(i),0)
  const paid=Math.max(Number(order.prepayment??0),Number(order.total_paid??0))
  const discount=Number(order.discount_amount??0)
  if (!rest.length || ![total,paid,discount].every(n=>Number.isSafeInteger(n)&&n>=0) ||
      Number(order.total_amount)!==total+amount(item) || discount>rest.reduce((sum,i)=>sum+goods(i),0))throw changed()
  if(paid>total-discount)throw new AppError('PAID_ORDER_EDIT','Перевірте вже внесені кошти. Оплата перевищить новий підсумок.',409)
  return {total,status:orderStatusFromItems(order.status,rest)}
}

// The version seen in the review, payment balance and reserve changes belong to
// the same transaction. An exception, including a failed reserve, rolls back all of it.
export async function cancelReviewedLine(client:PoolClient,tenant:string,user:string,order:string,id:string,version:string) {
  const header=await client.query<Header>(`SELECT status,total_amount,discount_amount,total_paid,prepayment
    FROM customer_orders WHERE id=$1 AND tenant_id=$2 AND updated_at=$3::timestamptz
    AND deleted_at IS NULL AND sale_id IS NULL AND status NOT IN ('lead','quoted','completed','canceled','archived') FOR UPDATE`,[order,tenant,version])
  if (!header.rowCount) throw changed()
  const rows=await client.query<Line>(`SELECT id,item_status,source_type,sell_price,qty,core_deposit_amount
    FROM customer_order_items WHERE order_id=$1 FOR UPDATE`,[order])
  const next=afterLineCancellation(header.rows[0],rows.rows,id)
  const update=await client.query("UPDATE customer_order_items SET item_status='canceled' WHERE id=$1 AND order_id=$2",[id,order])
  if (update.rowCount!==1)throw changed()
  await client.query('UPDATE customer_orders SET total_amount=$3,status=$4,updated_at=clock_timestamp() WHERE id=$1 AND tenant_id=$2',
    [order,tenant,next.total,next.status])
  await client.query('SELECT reserve_order_items($1,$2,$3)',[tenant,order,user])
  await client.query(`INSERT INTO order_activity_log(order_id,user_id,action,details,created_at)
    VALUES ($1,$2,'item_status:canceled',$3::jsonb,now())`,[order,user,JSON.stringify({item_id:id})])
}
