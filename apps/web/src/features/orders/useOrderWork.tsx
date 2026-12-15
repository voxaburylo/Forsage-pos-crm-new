import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, X } from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { desktopBridge } from '@/lib/desktopBridge'
import type { CustomerOrder } from './ordersPageModel'
import { itemsToMarkArrived } from './orderBulkOrdered'
import { keepWorkPosition, needsSeparateStage, orderWorkState, type IssueResult, type WorkControl } from './orderWorkState'

export const WorkPanel = lazy(()=>import('./OrderWorkPanel'))
export function IssuedNotice({result, close}: {result:IssueResult;close:()=>void}) {
  return <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-950 shadow-sm"
    role="status" data-work-receipt>
    <CheckCircle2 size={18} aria-hidden/>
    <strong className="min-w-0 flex-1 break-words">{result.message}</strong>
    {result.rest && <Link className="font-semibold underline underline-offset-2" to={'/orders/'+encodeURIComponent(result.rest.id)}>Залишок · №{result.rest.number}</Link>}
    <button className="rounded-lg p-2 hover:bg-emerald-100" type="button" aria-label="Закрити повідомлення" onClick={close}><X size={17}/></button>
  </div>
}

export function useOrderWork(orders:CustomerOrder[], scroller:RefObject<HTMLDivElement|null>, view:string, marking:boolean, reload:()=>void, onArrival:(order:CustomerOrder)=>void) {
  const user=useAuthStore(s=>s.session?.user)
  const scope=JSON.stringify([user?.app_metadata?.tenant_id,user?.id,user?.app_metadata?.role,view])
  const connected=useWritesToMainPc()
  const [selection,select]=useState<{id:string;index:number;scope:string;verified?:CustomerOrder}|null>(null)
  const [busy,setBusy]=useState(false)
  const [result,setResult]=useState<IssueResult>()
  const current=selection?.scope===scope ? selection : null
  const found=current && orders.find(o=>o.id===current.id)
  // After an edit a row can move from page 2 to page 1 or leave the active status filter.
  // Hold only the order already verified by this till, until issue, collapse or a view change.
  const row=found || current?.verified
  const visible=row && !found ? [...orders,row] : orders
  const selectedId=row?.id
  const showed=useRef<string>()
  const allowed=connected && !!desktopBridge()?.orders?.get && !!user?.id
  useEffect(()=>{
    if (!row && selection) { select(null);setBusy(false) }
  },[row,selection])
  useEffect(()=>{setResult(undefined)},[user?.id,user?.app_metadata?.tenant_id,user?.app_metadata?.role])
  useLayoutEffect(()=>{
    const list=scroller.current
    if(!list || !selectedId){showed.current=undefined;return}
    if (showed.current===selectedId)return
    showed.current=selectedId
    const item=Array.from(list.querySelectorAll<HTMLElement>('[data-work-row]')).find(el=>el.dataset.workRow===selectedId)
    if(!item)return
    // Only move when opening. Scans, payments and background reads keep the user's position.
    const rect=item.getBoundingClientRect(), viewport=list.getBoundingClientRect()
    const phone = window.matchMedia('(max-width: 767px)').matches
    if (phone || rect.top < viewport.top || viewport.bottom - rect.top < Math.min(520,viewport.height-12))
      list.scrollBy(0,rect.top-viewport.top-(phone?0:8))
  },[scroller,selectedId])

  const control=(order:CustomerOrder):WorkControl|undefined=>{
    const state=orderWorkState(order)
    const expanded=order.id===selectedId
    if(!expanded && (!allowed || !state))return
    return {
      id:order.id, expanded, verified:expanded ? current?.verified : undefined,
      keepStage:needsSeparateStage(order), outsidePage:expanded && !found,
      waiting:expanded ? 0 : itemsToMarkArrived([order]).length, arrive:()=>onArrival(order),
      state:state ?? {label:'Згорнути',ready:0,pending:0,count:0},disabled:busy || marking,
      toggle:()=>{
        if(busy || marking)return
        setResult(undefined)
        select(expanded? null : {id:order.id,index:orders.indexOf(order),scope})
      },
    }
  }
  const panel=(order:CustomerOrder)=>order.id===selectedId ?
    <Suspense fallback={<div role="status" className="bg-white p-3">Відкриваємо збірку…</div>}>
      <WorkPanel inList key={order.id} id={order.id} version={found ? found.updated_at : 'outside-page'} onBusy={setBusy} disabled={marking}
        onVerified={verified=>select(previous=>previous?.id===verified.id && previous.scope===scope
          ? {...previous,verified} : previous)}
        onReload={reload}
        onIssued={receipt=>{
          setResult(receipt)
          select(null)
          setBusy(false)
          reload()
        }}/>
    </Suspense> : null

  return {rows:keepWorkPosition(visible,row?current:null),control,panel,busy,
    notice:result && <IssuedNotice result={result} close={()=>setResult(undefined)}/>}
}
