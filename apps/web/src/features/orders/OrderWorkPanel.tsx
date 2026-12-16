import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { desktopBridge } from '@/lib/desktopBridge'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { formatMoney } from '@/lib/utils'
import { pickingApi, type EnrichedCustomerOrder } from '@/features/inventory/pickingApi'
import { OrderPickAndSelect } from './OrderPickAndSelect'
import { InlineOrderIssue } from './InlineOrderIssue'
import type { IssueSelection } from './inlineIssueModel'
import type { DisplayRights } from './inlineIssueApi'
import { customerName } from './customerLabel'
import { formatOrderNo } from './orderActions'
import { orderPaidAmount, orderPayable } from './orderMoney'
import { orderWorkState, type IssueResult } from './orderWorkState'
import type { CustomerOrder } from './orderApi'

export type OrderWorkPanelProps = {
  id: string
  inList?: boolean
  version?: string
  disabled?: boolean
  onBusy: (busy:boolean)=>void
  onReload: ()=>void
  onVerified?: (order:CustomerOrder)=>void
  onIssued: (result:IssueResult)=>void
}

export default function OrderWorkPanel({id,version,disabled,onBusy,onReload,onIssued,onVerified,inList}: OrderWorkPanelProps) {
  const online=useWritesToMainPc()
  const [detail,setDetail]=useState<EnrichedCustomerOrder>()
  const [rights,setRights]=useState<DisplayRights>()
  const [selection,setSelection]=useState<IssueSelection>({})
  const [error,setError]=useState('')
  const [checking,setChecking]=useState(false)
  const [picking,setPicking]=useState(false)
  const [localPick,setLocalPick]=useState('')
  const [issuing,setIssuing]=useState(false)
  const callbacks=useRef({onReload,onBusy,onIssued,onVerified})
  useLayoutEffect(()=>{callbacks.current={onReload,onBusy,onIssued,onVerified}},[onReload,onBusy,onIssued,onVerified])
  const work = useRef({ picking:false, issuing:false, issued:false })
  const ticket = useRef(0)
  const lastSeen = useRef<string>()
  const active = useRef(false)
  const pickBusy = useCallback((value:boolean)=>{
    work.current.picking=value
    if (active.current) {setPicking(value);callbacks.current.onBusy(value || work.current.issuing)}
  },[])
  const issueBusy = useCallback((value:boolean)=>{
    work.current.issuing=value
    if (active.current) {setIssuing(value);callbacks.current.onBusy(value || work.current.picking)}
  },[])

  const read=useCallback(async (requested=false) => {
    if (!active.current || work.current.issued) return
    if (!requested && (work.current.picking || work.current.issuing)) return
    const n=++ticket.current
    setChecking(true)
    try {
      const pc=desktopBridge()
      if (!pc?.orders?.get) throw Error('Немає зв’язку з головним ПК.')
      const [answer, rights]=await Promise.all([pickingApi.getOrderDetails(id),pc.staff?.myRights?.()])
      if(n!==ticket.current)return
      const order=answer.data
      if (rights?.order_picking!==true) throw Error('Оновіть програму на головному ПК для роботи з позиціями.')
      if (order.id!==id || order.lan_sync || !order.updated_at) throw Error('Не вдалося звірити замовлення з касою.')
      if (!orderWorkState(order)) throw Error('Стан замовлення змінився. Перевірте його в картці.')
      setRights(rights)
      if (requested && work.current.picking) setLocalPick(order.updated_at)
      setDetail(order)
      callbacks.current.onVerified?.({...order,items:order.items.map(i=>({...i,item_type:i.item_type ?? 'product'}))})
      lastSeen.current=order.updated_at
      setError('')
    } catch(e) {
      if(n!==ticket.current)return
      setError(e instanceof Error ? e.message : 'Не вдалося оновити замовлення.')
      if (requested) throw e
    } finally {
      if(n===ticket.current)setChecking(false)
    }
  },[id])
  useEffect(()=>{
    active.current=true
    const refresh=()=>{ void read() }
    refresh()
    window.addEventListener('focus',refresh)
    window.addEventListener('forsage:lan-orders-changed',refresh)
    return ()=>{
      active.current=false
      ticket.current++
      window.removeEventListener('focus',refresh)
      window.removeEventListener('forsage:lan-orders-changed',refresh)
    }
  },[read,online])
  useEffect(()=>{
    if(version && lastSeen.current && lastSeen.current!==version)void read()
  },[read,version])
  const refreshAfterWrite=useCallback(async()=>{
    if(work.current.issued)return
    try { await read(true) } finally { if(active.current) callbacks.current.onReload() }
  },[read])
  const issued=useCallback((result:IssueResult)=>{
    if(work.current.issued)return
    work.current.issued=true
    ticket.current++
    callbacks.current.onIssued(result)
  },[])
  const locked=Boolean(disabled || !online || error || checking)
  const paid=detail && orderPaidAmount(detail)
  return <section aria-label="Позиції та оплата" id={'order-work-'+id} data-order-work={id}
    className="min-w-0 border-b border-slate-300 bg-white px-4 pb-3 text-left text-slate-900 lg:px-5 lg:pt-3">
    {(error || !online) && <p role="alert" className="mb-2 rounded-lg bg-red-50 p-3 text-sm text-red-800">
      {online?error:'З’єднання втрачено. Звірте замовлення перед продовженням.'}{' '}
      <button type="button" disabled={!online||checking||issuing||picking} className="font-semibold underline" onClick={()=>void read()}>Оновити</button>
    </p>}
    {!detail && !error && online && <p role="status" className="p-3 text-sm text-slate-600">Звіряємо позиції з касою…</p>}
    {detail && <div data-work-context className={'sticky top-0 z-10 -mx-4 items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 text-sm lg:hidden '+(inList?'hidden md:flex':'flex')}>
      <strong>{formatOrderNo(detail)}</strong>
      <span className="min-w-0 flex-1 truncate font-medium">{detail.customer ? customerName(detail.customer) : 'Без клієнта'}</span>
      <span className="shrink-0 tabular-nums">Всього <b>{formatMoney(orderPayable(detail))}</b></span>
    </div>}
    {detail && <div className="grid min-w-0 items-start lg:gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,34%)]">
      <div className="min-w-0">
        <OrderPickAndSelect order={detail} rights={rights} selection={selection} onSelection={setSelection} locked={locked||picking||issuing}
          onRefresh={refreshAfterWrite} onBusy={pickBusy} disabled={issuing || !!disabled || !online || !!error}/>
      </div>
      <div className="min-w-0 pt-3 lg:border-l lg:border-slate-200 lg:pl-4 lg:pt-0">
        <div className="flex flex-wrap justify-between gap-x-2 text-sm tabular-nums text-slate-600">
          {!!paid && <span className="hidden lg:inline">Замовлення <strong className="text-slate-900">{formatMoney(orderPayable(detail))}</strong></span>}
          {!!paid && <span className="flex flex-1 justify-between gap-1 lg:flex-none">Внесено <strong className="text-slate-900">{formatMoney(paid)}</strong></span>}
        </div>
        <InlineOrderIssue order={detail} localPick={localPick===detail.updated_at} displayRights={rights} selection={{value:selection,set:setSelection}}
          onRefresh={refreshAfterWrite} onBusy={issueBusy} disabled={locked||picking} onIssued={issued}/>
      </div>
    </div>}
  </section>
}
