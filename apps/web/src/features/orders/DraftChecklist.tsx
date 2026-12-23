import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { CopyValue } from '@/components/CopyValue'
import type { CustomerOrder } from './orderApi'
import { orderContact, quickDraftChecked, quickDraftList } from './quickDraft'

type Props = {
  draft:CustomerOrder
  onChange:(draft:CustomerOrder)=>void
  onAdd:(item:CustomerOrder['items'][number])=>void
}

/** Підказка в шапці не змінює розмір бланка й не забирає місце в пошуку. */
export function DraftChecklist({draft,onChange,onAdd}:Props) {
  const [open,setOpen]=useState(false)
  const id=useId()
  const box=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const panel=useRef<HTMLElement>(null)
  const lastScroll=useRef(0)
  const lines=quickDraftList(draft)
  const labels=lines ?? draft.items.map(item=>item.name)
  const checked=quickDraftChecked(draft)
  const {name,phone}=orderContact(draft)
  const vin=draft.vehicle_info?.vin
  const [legacyChecked,checkLegacy]=useState<number[]>([])
  const marked=lines ? checked : legacyChecked
  const close=()=>{setOpen(false);trigger.current?.focus({preventScroll:true})}

  useLayoutEffect(()=>{
    if (!open || !panel.current) return
    panel.current.scrollTop=lastScroll.current
  },[open])

  useEffect(()=>{
    if (!open) return
    const outside=(e:Event)=>{if (!box.current?.contains(e.target as Node)) setOpen(false)}
    const escape=(e:KeyboardEvent)=>{
      if (e.key!=='Escape') return
      e.stopPropagation()
      e.preventDefault()
      close()
    }
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    document.addEventListener('keydown',escape,true)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      document.removeEventListener('keydown',escape,true)
    }
  },[open])
  function toggle(i:number) {
    const next=marked.includes(i) ? marked.filter(n=>n!==i) : [...marked,i]
    if (lines) onChange({...draft,vehicle_info:{...draft.vehicle_info,draft_checked:next}})
    else checkLegacy(next)
  }

  return <div ref={box} className="relative text-sm font-normal text-slate-900">
    <button type="button" data-draft-collapse aria-expanded={open} aria-controls={open?id:undefined}
      onClick={()=>setOpen(value=>!value)}
      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 font-semibold text-amber-950 hover:bg-amber-100">
      Чернетка{labels.length>0 && <span className="font-medium tabular-nums">{marked.length}/{labels.length}</span>}
      <ChevronDown size={16} aria-hidden className={open?'rotate-180':''}/>
    </button>
    {open && <aside id={id} data-draft-checklist aria-label="Чернетка" ref={panel}
      onScroll={e=>{lastScroll.current=e.currentTarget.scrollTop}}
      className="absolute right-0 top-full z-50 mt-1 max-h-[min(48dvh,22rem)] w-80 max-w-[calc(100vw-5rem)] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white text-left shadow-lg">
      <div className="sticky top-0 flex min-h-10 items-center justify-between gap-2 border-b border-slate-100 bg-white pl-3 pr-1">
        <div className="min-w-0 py-1.5">
          <p className="flex flex-wrap gap-x-2">
            {name && <span className="truncate font-semibold">{name}</span>}
            {phone && <CopyValue value={phone} label="Телефон" className="break-all tabular-nums" />}
            {!name && !phone && !vin && <span className="font-semibold">Запчастини</span>}
          </p>
          {vin && <CopyValue value={vin} label="VIN" className="break-all font-mono text-slate-600" />}
        </div>
        <button type="button" aria-label="Згорнути чернетку" className="grid size-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"
          onClick={close}><X size={17}/></button>
      </div>
      {labels.length>0 ? <ol className="divide-y divide-slate-100">
        {labels.map((label,i)=><li key={i} className="flex items-center gap-1 px-3">
          <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5">
            <input type="checkbox" data-draft-check checked={marked.includes(i)} onChange={()=>toggle(i)}
              className="size-4 shrink-0 accent-emerald-700"/>
            <span className={'min-w-0 [overflow-wrap:anywhere] '+(marked.includes(i)?'text-slate-500 line-through':'')}>
              <span className="text-slate-500">{i+1}. </span>{label}
            </span>
          </label>
          {!lines && <button type="button" className="min-h-10 shrink-0 font-semibold text-blue-700"
            onClick={()=>{onAdd(draft.items[i]);setOpen(false)}}>Додати</button>}
        </li>)}
      </ol> : <p className="p-3 text-slate-600">Список порожній</p>}
      {draft.comment && <p className="whitespace-pre-wrap border-t border-slate-100 p-3 text-slate-700 [overflow-wrap:anywhere]">{draft.comment}</p>}
    </aside>}
  </div>
}
