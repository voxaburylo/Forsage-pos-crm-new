import { formatMoney } from '@/lib/utils'
import { visibleSku } from '@/features/products/visibleSku'
import { parseReturnQuantity } from './returnQuantity'

type Line = {unit_price:number;original_qty:number;qty:string|number;bonus_total?:number;
  available_qty:number;available_refund:number;refundable_total:number}

// Keep the last kopeck on the final units, as the till does. A rounded
// unit price multiplied back by quantity can otherwise overstate a refund.
export function selectedRefund(item:Line) {
  const qty=parseReturnQuantity(item.qty)??0
  if(qty<=0 || qty>item.available_qty || item.original_qty<=0)return 0
  // 21.12.2026: як каса — наростаючим підсумком від усього раніше поверненого за рядком.
  const returnedBefore=item.original_qty-item.available_qty, refundedBefore=item.refundable_total-item.available_refund
  return qty>=item.available_qty-Number.EPSILON ? item.available_refund :
    Math.min(item.available_refund,Math.max(0,Math.round(item.refundable_total*(returnedBefore+qty)/item.original_qty)-refundedBefore))
}

export function RefundLinePrice({item}:{item:Line & {unit:string;sku:string}}) {
  const full=Math.round(item.unit_price*item.original_qty)
  const adjustment=full-item.refundable_total
  const qty=parseReturnQuantity(item.qty)??0
  const each=item.refundable_total/item.original_qty
  const exact=Number.isSafeInteger(each) && Math.round(each*item.available_qty)===item.available_refund
  const show=adjustment>0 && item.available_qty>0
  return <div data-refund-price className="space-y-1 text-sm text-slate-700 tabular-nums">
    <div className="break-words">{visibleSku(item.sku) && visibleSku(item.sku) + ' · '}{show ? <s>{formatMoney(item.unit_price)} / {item.unit}</s> :
      <span>{formatMoney(item.unit_price)} / {item.unit}</span>}</div>
    {show && <div className="font-medium text-emerald-800">
      {item.bonus_total?'З урахуванням бонусів':'Зі знижкою'} {exact ? formatMoney(each)+' / '+item.unit :
        formatMoney(item.refundable_total)+' за рядок'}
    </div>}
    {qty>0 && qty<=item.available_qty && <div className="font-semibold text-slate-900">
      За вибране {formatMoney(selectedRefund(item))}
    </div>}
  </div>
}
