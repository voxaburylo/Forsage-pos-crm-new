import { useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { Modal } from '@/components/ui/Modal'
import { toast } from '@/components/ui/Toast'
import { formatMoney } from '@/lib/utils'
import { orderApi } from './orderApi'
import { orderLineAmounts, orderPaidAmount, type MoneyOrder } from './orderMoney'

type Line={id:string;name:string;sell_price:number;qty:number;item_status:string;core_deposit_amount?:number|null}
type Order=MoneyOrder & {id:string;updated_at?:string;items:Line[]}

export function cancellationAmounts(order:Order,id:string) {
  const active=order.items.filter(i=>i.item_status!=='canceled')
  const item=active.find(i=>i.id===id)
  if (!item || !['ordered','pending'].includes(item.item_status) || !order.updated_at || order.sale_id) return null
  const paid=orderPaidAmount(order)
  const discount=order.discount_amount??0
  const total=(row:Line)=>orderLineAmounts(row.sell_price,row.qty,row.core_deposit_amount??0)
  const sum=active.reduce((s,row)=>s+total(row).total,0)
  if (!Number.isSafeInteger(sum) || sum!==order.total_amount ||
    ![order.total_paid??0,order.prepayment??0,discount].every(k=>Number.isSafeInteger(k)&&k>=0)) return null
  const left=active.filter(i=>i.id!==id)
  const goods=left.reduce((s,row)=>s+total(row).goods,0)
  const invalidDiscount=discount>goods
  const next=sum-total(item).total-discount
  return {item,paid,discount,invalidDiscount,last:!left.length,next,due:Math.max(0,next-paid),excess:Math.max(0,paid-next)}
}

export function useLineCancellation(order:Order|null,refresh:()=>void) {
  const [pending,setPending]=useState<{id:string;version?:string;line:string}>()
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const ask=(line:string)=>{if(order)setPending({id:order.id,version:order.updated_at,line})}
  if(!order || !pending || pending.id!==order.id)return {ask,dialog:null}
  const result=order.updated_at===pending.version ? cancellationAmounts(order,pending.line) : null
  const blocked=!result || result.excess>0 || result.invalidDiscount || result.last
  const close=()=>{if(!lock.current)setPending(undefined)}
  async function cancel(){
    if(!pending?.version || blocked || lock.current)return
    lock.current=true
    setBusy(true)
    try{
      await orderApi.updateItemStatus(pending.id,pending.line,'canceled',{silent:true,expected_updated_at:pending.version})
      toast.success('Позицію скасовано')
    } catch(reason){
      toast.error(reason instanceof Error?reason.message:'Звірте стан позиції на касі.')
    } finally {
      setPending(undefined)
      lock.current=false
      setBusy(false)
      refresh()
    }
  }
  const dialog=<Modal open onClose={close} title="Скасувати позицію?" size="sm">
    <div data-line-cancellation className="space-y-3 text-base text-slate-900">
      {!result ? <p role="alert">Дані змінилися. Оновіть замовлення й перевірте суму.</p> : <>
        <p className="font-semibold [overflow-wrap:anywhere]">{result.item.name} × {result.item.qty}</p>
        {result.paid>0 && <div className="flex justify-between gap-2"><span>Вже внесено</span><span>{formatMoney(result.paid)}</span></div>}
        {result.last ? <p>Це остання позиція. Щоб закрити замовлення, виберіть «Скасувати замовлення» в діях.</p>
          : result.invalidDiscount ? <p role="alert">Знижка перевищить вартість решти товарів. Звірте замовлення.</p>
          : <>
            <div className="flex justify-between gap-2"><span>Новий підсумок</span><span>{formatMoney(result.next)}</span></div>
            {result.excess>0 ? <p role="alert" className="text-amber-900">Переплата {formatMoney(result.excess)}. Спершу звірте повернення з касиром. Гроші та позиція без змін.</p>
              : <div className="flex justify-between gap-2 font-semibold"><span>Залишиться сплатити</span><span>{formatMoney(result.due)}</span></div>}
          </>}
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={close}>Назад</Button>
        {!blocked && <Button variant="danger-outline" loading={busy} onClick={()=>void cancel()}>Скасувати позицію</Button>}
      </div>
    </div>
  </Modal>
  return {ask,dialog}
}
