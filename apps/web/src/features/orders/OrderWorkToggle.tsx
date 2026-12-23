import { ChevronUp } from 'lucide-react'
import { receivedUnits } from './receivedUnits'
import { OrderStageMenu, partialProgress, type OrderStageAction, type StageOrder } from './OrderStageMenu'
import type { WorkControl } from './orderWorkState'

const color:Record<string,string> = {
  green:'bg-emerald-50 text-emerald-800', red:'bg-red-50 text-red-800', yellow:'bg-amber-50 text-amber-900',
  orange:'bg-orange-50 text-orange-800', blue:'bg-blue-50 text-blue-800', gray:'bg-slate-100 text-slate-700',
}
type Stage = {label:string;color:string;hint?:string}
type Props = {
  order:StageOrder
  stage:Stage
  work?:WorkControl
  disabled?:boolean
  onAction?:(action:OrderStageAction)=>void
}

export function rowStage(order:StageOrder, stage:Stage):Stage {
  if (order.status==='no_answer') return {...stage,label:'Недозвін'}
  if (order.status==='called') return {...stage,label:'Дозвін'}
  if (order.status==='arrived' && !order.partial_contact) return {...stage,label:'Приїхало'}
  if (!['new','in_progress','ordered','ready','arrived'].includes(order.status)) return stage
  const goods=order.items?.filter(i=>i.item_type!=='service' && !i.is_draft_note &&
    !['handed','returned','canceled'].includes(i.item_status ?? '')) ?? []
  if (!goods.length) return stage
  const supply=goods.filter(i=>i.source_type==='supplier')
  if (goods.some(i=>i.item_status==='arrived' && !i.product_id)) {
    // У змішаній посилці «Звірити отримання» вже є окремою дією для старих рядків.
    if (supply.some(i=>i.item_status==='pending')) return {label:'Замовити',color:'orange'}
    if (supply.some(i=>i.item_status==='ordered')) return {label:'Чекаємо',color:'yellow'}
    return stage
  }
  const arrived=goods.filter(i=>i.item_status==='arrived').length
  const cached = typeof order.lan_sync==='object' && order.lan_sync && 'state' in order.lan_sync && order.lan_sync.state==='cached'
  const progress=partialProgress(goods,arrived)
  if (progress && (!order.lan_sync || cached) && order.partial_contact) {
    const hint=order.partial_contact_at && Number.isFinite(Date.parse(order.partial_contact_at))
      ? 'Останній дзвінок · '+new Date(order.partial_contact_at).toLocaleString('uk-UA',{dateStyle:'short',timeStyle:'short'})
      : undefined
    if (order.partial_contact==='changed') return {label:'Подзвонити · '+progress,color:'yellow',hint}
    if (arrived<goods.length) return order.partial_contact==='called'
      ? {label:'Повідомлено · '+progress,color:'blue',hint}
      : {label:'Недозвін · '+progress,color:'orange',hint}
  }
  if (progress && goods.some(i=>i.partial_received_qty)) return {label:'Приїхало '+progress,color:'blue'}
  if (arrived && arrived<goods.length && supply.length!==goods.length)
    return {label:'Готово '+arrived+' з '+goods.length,color:'blue'}
  if (arrived===goods.length) {
    if (order.items?.some(i=>i.item_type==='service' && i.source_type==='supplier' && ['pending','ordered'].includes(i.item_status ?? ''))) return stage
    return {label:supply.length?'Приїхало':'Зібрано',color:'green'}
  }
  if (!supply.length) return goods.every(i=>i.source_type==='warehouse') ? {label:'Зібрати зі складу',color:'yellow'} : stage
  if (arrived) return {...stage,label:'Приїхало '+arrived+' з '+goods.length}
  if (supply.every(i=>i.item_status==='ordered')) return {label:'Чекаємо',color:'yellow'}
  if (supply.every(i=>i.item_status==='pending') && order.status!=='in_progress') return {...stage,label:'Замовити'}
  return stage
}

/** Один стан праворуч, під ним тільки дія, доступна для цих позицій. */
export function OrderRowActions({order,stage,work,onAction,disabled}:Props) {
  if (work?.expanded) return <OrderWorkToggle work={work}/>
  const current=rowStage(order,stage)
  const showDetails=work && !work.state.ready && !work.state.pending && !work.state.missing && !order.items?.some(receivedUnits)
  const verifyOnly=work?.state.missing && !work.state.ready && !work.state.pending
  return <div className="flex min-w-0 flex-col items-end gap-1 text-right">
    {(!verifyOnly || work?.state.waiting || work?.state.toOrder) &&
      <OrderStageMenu order={order} label={current.label} hint={current.hint}
        className={color[current.color] ?? color.gray} onAction={onAction}
        disabled={disabled || work?.disabled} onPositions={work?.state.waiting ? work.toggle : undefined}/>}
    {order.pickup_cell && !order.sale_id && !['completed','archived','canceled'].includes(order.status) &&
      <span className="max-w-36 break-words text-sm font-medium text-slate-700" data-order-cell>Комірка {order.pickup_cell}</span>}
    {work && !showDetails && <OrderWorkToggle work={work}/>}
  </div>
}

export function OrderWorkToggle({work}: {work:WorkControl}) {
  const { expanded,state,toggle,id,disabled } = work
  const verify = !state.ready && !state.pending && state.missing
  const tone = expanded ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
    : verify ? 'text-amber-900 bg-amber-50 hover:bg-amber-100'
    : 'text-emerald-800 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-50 hover:text-emerald-950'
  return <button type="button" data-order-work-toggle={id} aria-expanded={expanded}
    aria-controls={expanded ? 'order-work-'+id : undefined} disabled={disabled}
    onClick={e=>{e.stopPropagation();toggle()}}
    className={'inline-flex min-h-11 max-w-full items-center justify-end gap-1 rounded-lg px-2.5 py-1 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-60 md:min-h-9 '+tone}>
    {expanded ? <><span className="max-md:sr-only">Згорнути</span><ChevronUp size={17} aria-hidden/></>
      : verify ? 'Звірити отримання' : 'Видати товар'}
  </button>
}
