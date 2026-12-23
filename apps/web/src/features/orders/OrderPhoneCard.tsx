import { useEffect, useRef, useState } from 'react'
import { CheckSquare, Copy, MoreHorizontal, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatDateTime, formatMoney } from '@/lib/utils'
import { customerName } from './customerLabel'
import { formatOrderNo } from './orderActions'
import { orderItemPreview } from './orderConvenience'
import { OrderLanBadge } from './OrderLanNotice'
import { OrderCardCars } from './OrderListCars'
import { orderBalanceLabel, orderHasDebt } from './orderListDebt'
import { orderDue, orderPaidAmount, orderPayable } from './orderMoney'
import { orderStageOr } from './orderStage'
import { canDeleteDraftOrder } from './orderStatus'
import { isDraftOrder } from './orderQueues'
import { STATUS_CONFIG, type BadgeColor, type CustomerOrder } from './ordersPageModel'
import { OrderRowActions, OrderWorkToggle } from './OrderWorkToggle'
import type { OrderStageAction } from './OrderStageMenu'
import type { WorkControl } from './orderWorkState'
import { draftPreview, orderContact } from './quickDraft'

type Props = {
  onStageAction?:(action:OrderStageAction)=>void
  busy?:boolean
  work?: WorkControl
  order: CustomerOrder; search: string; picked: boolean; canDelete: boolean
  grouped: boolean; selecting: boolean
  onPick: (on: boolean) => void; onOpen: () => void; onQuickOrder: () => void; onRepeat: () => void; onDelete: () => void
}

function PhoneActions({ order, picked, work, canDelete, onPick, onRepeat, onDelete }:Props) {
  const [open,setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(!open) return
    menu.current?.querySelector('[data-order-menu]')?.scrollIntoView({block:'nearest'})
    const outside=(e:Event)=>{if(!menu.current?.contains(e.target as Node))setOpen(false)}
    document.addEventListener('pointerdown',outside,true)
    return ()=>document.removeEventListener('pointerdown',outside,true)
  },[open])
  return <div className="relative ml-auto shrink-0" ref={menu} onClick={e=>e.stopPropagation()}
    onBlur={e=>{if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node))setOpen(false)}}
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);trigger.current?.focus()}}}>
    <button type="button" ref={trigger} aria-expanded={open} aria-label={'Дії '+formatOrderNo(order)} data-order-more
      onClick={()=>setOpen(!open)}
      className="flex size-10 items-center justify-center rounded-lg text-slate-700 active:bg-slate-100"><MoreHorizontal size={21}/></button>
    {open && <div data-order-menu className="absolute right-0 top-full z-30 min-w-44 rounded-xl border border-slate-200 bg-white p-1 text-sm shadow-lg [&>button]:flex [&>button]:min-h-11 [&>button]:w-full [&>button]:items-center [&>button]:gap-2 [&>button]:rounded-lg [&>button]:px-3 [&>button:hover]:bg-slate-100"
      onClick={()=>setOpen(false)}>
      <div className="px-3 py-2 text-slate-600">{formatDateTime(order.created_at)}<br/>Сума {formatMoney(orderPayable(order))}</div>
      <button type="button" disabled={work?.outsidePage} onClick={()=>onPick(!picked)}><CheckSquare size={17}/>{picked?'Зняти вибір':'Вибрати'}</button>
      <button type="button" title="Повторити" onClick={onRepeat}><Copy size={17}/>Повторити</button>
      {canDelete && canDeleteDraftOrder(order) && <button type="button" title="Видалити замовлення" className="text-red-700" onClick={onDelete}><Trash2 size={17}/>Видалити</button>}
    </div>}
  </div>
}

export function OrderPhoneCard(props: Props) {
  const {order:o, search, picked, selecting, grouped, work, onOpen, onQuickOrder, onPick} = props
  const paid = orderPaidAmount(o)
  const [showAll,setShowAll] = useState(false)
  const preview = orderItemPreview(o.items,search,showAll ? Infinity : 2)
  const hasDebt = orderHasDebt(o, paid)
  const openOrder = !isDraftOrder(o) && o.status!=='canceled' && (o.status!=='archived' || !!o.sale_id)
  const due = orderDue(o)
  const conf = orderStageOr(o, STATUS_CONFIG[o.status] ?? { label: o.status, color: 'gray' as BadgeColor })
  const number = formatOrderNo(o)
  const date = formatDateTime(o.created_at)
  const current = work?.verified ?? o
  const note = draftPreview(o)
  const contact = orderContact(current)
  return <div onClick={onOpen} data-order-phone-card
    data-work-context={work?.expanded || undefined}
    className={'cursor-pointer border-b border-slate-200 px-4 py-1 text-sm text-slate-900 active:bg-slate-50 '+(picked?'bg-amber-50': 'bg-white')}>
    <div className="flex items-center gap-2">
      {selecting && <label className="flex min-h-10 items-center pr-1" onClick={e=>e.stopPropagation()}>
        <input type="checkbox" className="size-5 accent-amber-500" disabled={work?.outsidePage} checked={picked}
          aria-label={'Вибрати замовлення '+number} onChange={e=>onPick(e.target.checked)} />
      </label>}
      <button className="shrink-0 font-semibold text-slate-600" title={date} type="button" aria-label={'Відкрити '+number}>{number}</button>
      <span className="min-w-0 flex-1 truncate text-base font-semibold">{current.customer ? customerName(current.customer) : contact.name || (contact.phone ? 'Без імені' : 'Без клієнта')}</span>
      <OrderLanBadge order={o}/>
      {work?.expanded && <b className="shrink-0 tabular-nums" aria-label={'Всього '+formatMoney(orderPayable(current))}>{formatMoney(orderPayable(current))}</b>}
      {work?.expanded ? <OrderWorkToggle work={work}/> : <PhoneActions {...props}/>}
    </div>
    {!grouped && !work?.expanded && <span className="text-sm text-slate-600">{date}</span>}
    {!work?.expanded && <>
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-slate-600 empty:hidden">
        {contact.phone && <button type="button" className="min-h-10 break-all tabular-nums" title="Скопіювати телефон" onClick={async e=>{
          e.stopPropagation()
          try {await navigator.clipboard.writeText(contact.phone);toast.success('Телефон скопійовано')}
          catch {toast.error('Не вдалося скопіювати телефон')}
        }}>{contact.phone}</button>}
        <OrderCardCars info={o.vehicle_info} items={o.items} />
      </div>
      {preview.total>0 && <div className="my-0.5 flex flex-wrap items-center gap-x-2 text-slate-700" data-order-preview>
        {preview.items.map(item=><span key={item.id} className={'min-w-0 max-w-full [overflow-wrap:anywhere] '+(item.item_status==='canceled'?'text-slate-500 line-through':'')}>
          {item.name}{item.sku && !item.name.includes(item.sku) ? ' · '+item.sku : ''}{item.qty!==1?' × '+item.qty:''}
          {item.item_status==='arrived' && !o.items.every(i=>['arrived','canceled','returned','handed'].includes(i.item_status)) && <b className="font-medium text-emerald-800"> · Приїхало</b>}
          {item.item_status==='canceled' ? ' · Скасовано' : item.item_status==='returned' ? ' · Повернено' : ''}
        </span>)}
        {preview.total>2 && <button type="button" data-order-more-items aria-expanded={showAll} className="relative px-1 font-semibold text-blue-700 after:absolute after:-inset-x-1 after:-inset-y-2"
          aria-label={showAll?'Згорнути позиції':'Показати ще '+preview.remaining+' із '+preview.total}
          onClick={e=>{e.stopPropagation();setShowAll(!showAll)}}>{showAll?'Згорнути':'+'+preview.remaining}</button>}
      </div>}
      {note && <p className="line-clamp-2 text-slate-700 [overflow-wrap:anywhere]">{note}</p>}
      {o.comment && <p className="line-clamp-1 break-words text-amber-800">{o.comment}</p>}
      <div className="flex items-center justify-between gap-2 py-1">
        <div className="min-w-0 text-slate-600 tabular-nums">
          {paid>0 && (hasDebt || !openOrder) && <div>Внесено {formatMoney(paid)}</div>}
          {note!==null && !o.total_amount && !paid ? <span>{!note?'Порожня чернетка':''}</span> : <div>
            {openOrder ? due>0 ? orderBalanceLabel(o.status) : 'Оплачено' : 'Сума'}{' '}
            <b className="inline-block text-base text-slate-950">{formatMoney(openOrder && due>0 ? due : orderPayable(o))}</b>
          </div>}
        </div>
        <div className="flex max-w-[55%] shrink-0 flex-col items-end gap-1">
          <OrderRowActions order={o} stage={conf} work={work} onAction={props.onStageAction} disabled={props.busy}/>
          {['lead','quoted'].includes(o.status) && !o.items.some(i=>i.is_draft_note) && (note===null
            ? <Button size="sm" title="Оформити замовлення клієнта" disabled={!!o.lan_sync} onClick={e=>{e.stopPropagation();onQuickOrder()}}>Оформити</Button>
            : <Button size="sm" disabled={!!o.lan_sync} onClick={e=>{e.stopPropagation();onQuickOrder()}}>Дозамовлення</Button>)}
        </div>
      </div>
    </>}
  </div>
}
