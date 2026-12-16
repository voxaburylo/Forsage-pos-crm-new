import { formatMoney } from '@/lib/utils'
import { orderDue, orderPaidAmount, type MoneyOrder } from './orderMoney'

type Line = {
  id:string; name:string; sku?:string|null; product_id?:string|null; item_type?:string; source_type?:string
  qty:number; sell_price:number; item_status:string; core_deposit_amount?:number; partial_received_qty?:number
}
type Snapshot = MoneyOrder & {
  id:string; customer_id?:string|null; customer?:{id:string}|null; items:Line[]
}
export const payer = (o:Pick<Snapshot,'customer'|'customer_id'>) => o.customer_id ?? o.customer?.id ?? null

// The till's quote decides the amount, including the discount share for partial delivery.
// Two different clients' purchases must never appear together in one comparison.
export function settlementRevision(before:Snapshot, after:Snapshot, was=orderDue(before), now=orderDue(after), localPick=false) {
  if (after.id!==before.id || payer(before)!==payer(after) || before.customer?.id!==after.customer?.id)
    return 'Змінився клієнт. Заново відкрийте замовлення.'
  if (after.sale_id || after.status==='completed') return 'Замовлення вже видано. Перевірте чек.'
  const present = new Map(after.items.map(i=>[i.id,i]))
  for (const a of before.items) {
    const b=present.get(a.id)
    if (!b) return 'Вилучено позицію «'+a.name+'». Перевірте замовлення.'
    if (b.product_id!==a.product_id || b.sku!==a.sku || b.name!==a.name || b.item_type!==a.item_type || b.source_type!==a.source_type)
      return 'Зміни в позиції «'+a.name+'»'+(b.name!==a.name?' — тепер «'+b.name+'»':'')+'. Перевірте товар.'
    if (b.qty!==a.qty) return 'Кількість «'+a.name+'» була '+a.qty+', тепер '+b.qty+'.'
    if (b.sell_price!==a.sell_price) return 'Ціна «'+a.name+'» була '+formatMoney(a.sell_price)+', тепер '+formatMoney(b.sell_price)+'.'
    if ((b.core_deposit_amount??0)!==(a.core_deposit_amount??0)) return 'Перевірте заставу за «'+a.name+'».'
    if ((!localPick && b.item_status!==a.item_status) || (b.partial_received_qty??0)!==(a.partial_received_qty??0))
      return 'Змінилася готовність «'+a.name+'». Перевірте кількість.'
    present.delete(a.id)
  }
  if (present.size) return 'Додано позицію «'+present.values().next().value!.name+'». Перевірте замовлення.'
  const paid=orderPaidAmount(after)-orderPaidAmount(before)
  if (!paid && (localPick || was===now) && (before.discount_amount??0)===(after.discount_amount??0) && before.total_amount===after.total_amount) return ''
  const amount=paid>0 ? 'Каса прийняла ще '+formatMoney(paid)+'. ' : ''
  if (was===now) return amount || 'Змінилася сума замовлення. Перевірте її.'
  return amount+'До сплати було '+formatMoney(was)+', зараз '+formatMoney(now)+'.'
}
