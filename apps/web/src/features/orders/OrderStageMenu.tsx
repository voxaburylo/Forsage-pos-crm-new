import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { itemsToMarkArrived, itemsToMarkOrdered } from './orderBulkOrdered'
import { allowedOrderStatusTransitions } from './orderWorkflow'
import type { CustomerOrderStatus } from './orderApi'
import { ACTIVE_ORDER_STATUSES } from './orderStatus'

export type OrderStageAction = 'ordered' | 'arrived' | 'called' | 'no_answer' | 'ready' | 'in_progress' | 'new'
  | 'partial_called' | 'partial_no_answer'
type StageItem = {
  id:string; item_status?:string|null; source_type?:string|null; item_type?:string|null
  product_id?:string|null; is_draft_note?:boolean
  qty?:number; partial_received_qty?:number
}
export type StageOrder = {
  pickup_cell?:string|null
  partial_contact?: 'called' | 'no_answer' | 'changed'
  partial_contact_at?: string
  id:string; status:string; items?:StageItem[]; sale_id?:string|null; lan_sync?:unknown; updated_at?:string
}
type Choice = {action:OrderStageAction; label:string}
const active = new Set(ACTIVE_ORDER_STATUSES.split(','))

/** Кількість штук показуємо лише для однієї позиції, щоб не змішувати різні одиниці. */
export function partialProgress(goods:StageItem[], arrived:number) {
  const split=goods.find(i=>(i.item_status==='pending'||i.item_status==='ordered') && (i.partial_received_qty ?? 0)>0)
  if (split && goods.length===1 && split.qty) return split.partial_received_qty+' з '+split.qty+' шт.'
  if (split) return 'частково'
  if (arrived) return arrived+' з '+goods.length
}

/** Готовність визначають деталі. Дзвінок лише фіксує результат розмови. */
export function stageActions(order:StageOrder):Choice[] {
  if (!active.has(order.status) || order.lan_sync || order.sale_id ||
    order.items?.some(i=>i.item_status==='handed' || i.item_status==='returned')) return []
  const toOrder = itemsToMarkOrdered([order]).length
  const toArrive = itemsToMarkArrived([order]).length
  const actions:Choice[] = []
  if (toOrder) actions.push({ action:'ordered', label:'Замовлено постачальнику · '+toOrder+' поз.' })
  if (toArrive && !order.items?.some(i=>i.is_draft_note))
    actions.push({ action:'arrived', label:'Приїхало · '+toArrive+' поз.' })
  const lines=order.items?.filter(i=>i.item_status!=='canceled') ?? []
  const goods=lines.filter(i=>i.item_type!=='service')
  const received=goods.filter(i=>i.item_status==='arrived')
  const count=partialProgress(goods,received.length)
  if (order.updated_at && !['called','no_answer'].includes(order.status) && count &&
      received.length < goods.length && received.every(i=>i.product_id) && !lines.some(i=>i.is_draft_note)) {
    if (order.partial_contact!=='called') actions.push({action:'partial_called',label:'Дозвін · '+count})
    if (order.partial_contact!=='no_answer') actions.push({action:'partial_no_answer',label:'Недозвін · '+count})
  }
  const canCall=lines.length>0 && lines.every(i=>!i.is_draft_note && i.product_id &&
    (i.item_status==='arrived' || (i.item_type==='service' && i.source_type==='warehouse' && i.item_status==='pending')))
  for (const next of allowedOrderStatusTransitions(order.status as CustomerOrderStatus)) {
    if (next==='called' && canCall) actions.push({action:next,label:'Дозвін'})
    if (next==='no_answer' && canCall) actions.push({action:next,label:'Недозвін'})
    if (next==='ready' && canCall) actions.push({action:next,label:'Повернути до видачі'})
    if (next==='in_progress' && toOrder && !toArrive) actions.push({action:next,label:'В роботу'})
    if (next==='new' && order.status==='in_progress' && toOrder) actions.push({action:next,label:'Нове'})
  }
  return actions
}

type Props = {
  order:StageOrder
  label:string
  hint?:string
  className:string
  disabled?:boolean
  onAction?:(action:OrderStageAction)=>void
  onPositions?:()=>void
}

export function OrderStageMenu({order,label,hint,className,onAction,onPositions,disabled}:Props) {
  const [opened,setOpened] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const actions = onAction ? stageActions(order) : []
  const version=JSON.stringify([order.id,order.updated_at,order.status,actions,!!onPositions])
  const open=opened===version && !disabled
  useEffect(()=>{
    if (!opened) return
    if (!open) {setOpened('');return}
    const close=(e:PointerEvent)=>{if (!box.current?.contains(e.target as Node)) setOpened('')}
    document.addEventListener('pointerdown',close,true)
    return ()=>document.removeEventListener('pointerdown',close,true)
  },[open,opened])
  useLayoutEffect(()=>{
    if (!open) return
    const menu=box.current?.querySelector<HTMLElement>('[data-order-stage-menu]')
    if (!menu) return
    const bounds=menu.getBoundingClientRect()
    const top=box.current!.getBoundingClientRect().top
    if (bounds.bottom>window.innerHeight-8 && top>bounds.height+8) {
      menu.style.top='auto'
      menu.style.bottom='calc(100% + 4px)'
    }
    menu.scrollIntoView({block:'nearest',inline:'nearest'})
    menu.querySelector('button')?.focus({preventScroll:true})
  },[open])

  if (!actions.length && !onPositions)
    return <span data-order-stage title={hint} className={'inline-flex min-h-8 items-center rounded-lg px-2 text-sm font-semibold '+className}>{label}</span>
  function close() {
    setOpened('')
    trigger.current?.focus({preventScroll:true})
  }
  return <div ref={box} className="relative max-w-full" onClick={e=>e.stopPropagation()}
    onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node))setOpened('')}}
    onKeyDown={e=>{
      if (e.key==='Escape' && open) {e.stopPropagation();close()}
      if (!['ArrowDown','ArrowUp'].includes(e.key)) return
      e.preventDefault()
      if (!open) {setOpened(version);return}
      const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      options[(options.indexOf(document.activeElement as HTMLButtonElement)+(e.key==='ArrowDown'?1:-1)+options.length)%options.length]?.focus()
    }}>
    <button type="button" ref={trigger} data-order-stage data-order-stage-button disabled={disabled}
      title={hint || 'Змінити стан'} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpened(open?'':version)}
      className={'inline-flex min-h-11 max-w-full items-center gap-1 rounded-lg px-2 text-sm font-semibold border border-slate-200 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-60 md:min-h-8 '+className}>
      {label} <ChevronDown size={15} aria-hidden className="shrink-0"/>
    </button>
    {open && <div role="menu" aria-label="Стан замовлення" data-order-stage-menu
      className="absolute right-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-3rem)] rounded-xl border border-slate-200 bg-white p-1 text-sm font-medium text-slate-900 shadow-lg [&>button]:block [&>button]:min-h-11 [&>button]:w-full [&>button]:rounded-lg [&>button]:px-3 [&>button]:text-left [&>button:focus-visible]:bg-amber-50 [&>button:hover]:bg-slate-100">
      {actions.map(item=><button key={item.action} type="button" role="menuitem" data-order-stage-action={item.action}
        data-order-arrival={item.action==='arrived'?order.id:undefined}
        onClick={()=>{close();onAction?.(item.action)}}>{item.label}</button>)}
      {onPositions && <button type="button" role="menuitem" className="text-blue-700" data-order-stage-action="positions"
        onClick={()=>{close();onPositions()}}>За позиціями</button>}
    </div>}
  </div>
}
