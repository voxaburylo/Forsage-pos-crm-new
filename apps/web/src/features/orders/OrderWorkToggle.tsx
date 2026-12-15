import { ChevronDown } from 'lucide-react'
import type { WorkControl } from './orderWorkState'

export function OrderArrivalAction({work}:{work:WorkControl}) {
  if (!work.waiting || work.expanded) return null
  return <button type="button" disabled={work.disabled} data-order-arrival={work.id}
    title="Позначити всі замовлені позиції постачальника. Для окремих деталей розгорніть замовлення."
    onClick={e=>{e.stopPropagation();work.arrive()}}
    className="inline-flex min-h-10 items-center rounded-lg px-1 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60">
    Прийняти {work.waiting} поз.
  </button>
}

export function OrderWorkToggle({ work }: { work: WorkControl }) {
  const { expanded, state, toggle, id, disabled } = work
  const tone = expanded ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
    : state.pending || !state.ready ? 'bg-amber-100 text-amber-950 hover:bg-amber-200'
    : 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
  return <button type="button" data-order-work-toggle={id} aria-expanded={expanded}
    aria-controls={expanded ? 'order-work-'+id : undefined} disabled={disabled}
    onClick={e=>{e.stopPropagation();toggle()}}
    className={'inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-60 '+tone}>
    {expanded ? <span className="max-md:sr-only">Згорнути</span> : state.label}
    {!expanded && state.count>1 && state.ready<state.count && state.label!=='Без картки' && state.label!=='Чекаємо' && <span className="font-normal tabular-nums">{state.ready}/{state.count}</span>}
    <ChevronDown size={16} aria-hidden className={expanded?'rotate-180':''}/>
  </button>
}
