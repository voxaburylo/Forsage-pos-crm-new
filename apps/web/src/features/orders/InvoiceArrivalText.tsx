import { useEffect, useState } from 'react'
import { orderArrivalNotice, arrivalLinks, ukrainianPhone } from './orderArrivalNotice'
import { orderContact } from './quickDraft'
import type { CustomerOrder } from './orderApi'

export function invoiceNotice(order:CustomerOrder, target:{order_id:string; customer_phone?:string|null; updated_at?:string}) {
  if (order.id !== target.order_id || (target.updated_at && target.updated_at !== order.updated_at)) return null
  const phone=orderContact(order).phone
  if (target.customer_phone && ukrainianPhone(target.customer_phone)!==ukrainianPhone(phone)) return null
  const notice=orderArrivalNotice(order)
  return notice && {text:notice.message,links:arrivalLinks(phone,notice.message)}
}

// An invoice contains only newly matched lines. Quote the complete current order on demand.
export function InvoiceArrivalText({target,action,onCopy}: {
  target:Parameters<typeof invoiceNotice>[1]; action:string; onCopy:(text:string)=>void
}) {
  const [notice,setNotice]=useState<ReturnType<typeof invoiceNotice>>()
  useEffect(()=>{
    let current=true
    setNotice(undefined)
    void import('./orderApi').then(({orderApi})=>orderApi.get(target.order_id,{silent:true})).then(({data})=>{
      if (current) setNotice(invoiceNotice(data,target))
    }).catch(()=>{if(current)setNotice(null)})
    return ()=>{current=false}
  },[target])
  if (!notice) return <span role="status">{notice===undefined ? 'Звіряємо замовлення…' : 'Перевірте готовність і суму в картці замовлення.'}</span>
  return <>
    <p className="w-full whitespace-pre-line break-words text-slate-600">{notice.text}</p>
    <button type="button" className={action} onClick={()=>onCopy(notice.text)}>Скопіювати</button>
    {notice.links && <a href={notice.links.viber} className={action}>Viber</a>}
    {notice.links && <a href={notice.links.sms} className={action}>SMS</a>}
  </>
}
