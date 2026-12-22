import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { useLocation } from 'react-router-dom'
import { Card, Button } from '@/components/ui'
import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { businessDateRangeUtc } from '@/lib/businessDate'
import { formatDateTime, formatMoney } from '@/lib/utils'
import { customerMoneyLabel } from './customerUi'
import { SaleDetailModal } from '@/features/sales/SaleDetailModal'
import { useListViewState, useViewNavigation } from '@/hooks/useViewNavigation'
import { useAuthStore } from '@/stores/authStore'

export type ShowCustomerHistory = (kind: 'debt' | 'deposit' | 'bonus') => void

const BONUS_LABEL: Record<string, string> = { earn: 'Нараховано за покупку', spend: 'Оплачено бонусами', refund: 'Повернення', manual: 'Виправлення вручну' }

export function CustomerHistory({ customerId, revision = 0, showRef }: { customerId: string; revision?: number; showRef?: Ref<ShowCustomerHistory> }) {
  const userScope = useAuthStore(state => `${state.session?.user?.id ?? ''}:${state.session?.user?.app_metadata?.role ?? ''}`)
  const { open } = useViewNavigation(`/customers/${encodeURIComponent(customerId)}`)
  const [view, setView] = useListViewState(`customer:history:${customerId}`, { kind: 'sales' as 'sales'|'deposit'|'debt'|'bonus', from: '', to: '' })
  const { from, to } = view
  const hasLocalHistory = Boolean(desktopBridge()?.pos.customerHistory)
  const kind = (view.kind === 'debt' || view.kind === 'bonus') && !hasLocalHistory ? 'sales' : view.kind
  const historySelect = useRef<HTMLSelectElement>(null)
  const location = useLocation()
  const shown = useRef('')
  useEffect(() => {
    if (!hasLocalHistory || new URLSearchParams(location.search).get('history') !== 'debt' || shown.current === location.key) return
    shown.current = location.key
    setView({kind:'debt',from:'',to:''})
    historySelect.current?.scrollIntoView({block:'center'})
  }, [location, hasLocalHistory, setView])
  useImperativeHandle(showRef, () => next => {
    setView({kind: next, from: '', to: ''})
    historySelect.current?.focus({ preventScroll: true })
    historySelect.current?.scrollIntoView({ block: 'center' })
  }, [setView])
  const [selected, setSelected] = useState<{ customerId: string; saleId: string } | null>(null)
  const [rows,setRows]=useState<any[]>([]),[more,setMore]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  const generation=useRef(0), busy=useRef(false)
  const asOf=useRef(new Date().toISOString())
  const historyKey=JSON.stringify([customerId,userScope,kind,from,to,retry,revision])
  const [loadedKey,setLoadedKey]=useState('')
  const visibleRows=loadedKey===historyKey?rows:[]
  async function load(offset: number, token: number) {
    busy.current=true;setLoading(true);setError('')
    try {
      if(from && to && from>to) throw new Error('Дата початку має бути не пізніше дати завершення')
      const options={offset,limit:50,
        ...(from?{from:businessDateRangeUtc(from,from).from}:{}),
        to:to?businessDateRangeUtc(to,to).to:asOf.current}
      const local=desktopBridge()?.pos.customerHistory
      if ((kind === 'debt' || kind === 'bonus') && !local) throw Error('Немає зв’язку з головною касою.')
      const result=local ? await local(customerId,kind,options) :
        await api.get<{data:any[];has_more:boolean}>(`/api/v1/customers/${customerId}/history/${kind}?${new URLSearchParams(Object.entries(options).map(([k,v])=>[k,String(v)]))}`)
      if(token!==generation.current)return
      setLoadedKey(historyKey)
      setRows(previous=>offset?Array.from(new Map([...previous,...result.data].map(row=>[row.id,row])).values()):result.data)
      setMore(result.has_more)
    }catch(e){if(token===generation.current)setError(e instanceof Error?e.message:'Не вдалося завантажити історію')}
    finally{if(token===generation.current){busy.current=false;setLoading(false)}}
  }
  useEffect(()=>{
    const token=++generation.current
    asOf.current=new Date().toISOString()
    setRows([]);setMore(false);void load(0,token)
    return()=>{generation.current++}
  },[customerId,userScope,kind,from,to,retry,revision])
  return <Card>
    <h3 className="mb-3 font-semibold">Історія клієнта</h3>
    <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end sm:gap-3">
      <select ref={historySelect} aria-label="Вид історії" value={kind} onChange={e=>setView(previous=>({...previous,kind:e.target.value as typeof kind}))} className="col-span-2 min-w-0 max-w-full rounded border p-2">
        <option value="sales">Чеки</option>{hasLocalHistory && <option value="debt">Рух боргу</option>}<option value="deposit">Рух коштів рахунку</option>{hasLocalHistory && <option value="bonus">Рух бонусів</option>}
      </select>
      <label className="min-w-0 text-sm">З <input aria-label="Історія від" type="date" value={from} onChange={e=>setView(previous=>({...previous,from:e.target.value}))} className="block w-full min-w-0 max-w-full rounded border p-1.5 sm:w-auto"/></label>
      <label className="min-w-0 text-sm">До <input aria-label="Історія до" type="date" value={to} onChange={e=>setView(previous=>({...previous,to:e.target.value}))} className="block w-full min-w-0 max-w-full rounded border p-1.5 sm:w-auto"/></label>
    </div>
    {kind === 'debt' && <p className="mb-2 text-sm text-gray-600">За записами каси. Погашення без номера чека зменшує загальний борг клієнта.</p>}
    {error && <div role="alert" className="mb-3 text-sm text-red-700">{error} <button onClick={()=>setRetry(v=>v+1)} className="underline">Повторити</button></div>}
    {!loading&&!error&&loadedKey===historyKey&&visibleRows.length===0&&<p className="text-sm text-gray-500">За цей період операцій немає</p>}
    <div className="divide-y">{visibleRows.map(row=>kind === 'debt' ? <div key={row.id} className="space-y-1 py-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 font-semibold">
        <p>{row.event === 'issue' ? 'Видано в борг' : row.event === 'return' ? 'Повернення в рахунок боргу'
          : row.event === 'adjustment' ? (row.amount > 0 ? 'Борг збільшено' : 'Коригування боргу') : row.sale_id ? 'Погашення за чеком' : 'Погашення загального боргу'}</p>
        <strong className={'ml-auto whitespace-nowrap tabular-nums ' + (row.amount > 0 ? 'text-red-700' : 'text-emerald-700')}>{row.amount > 0 ? '+' : '−'}{formatMoney(Math.abs(row.amount))}</strong>
      </div>
      {row.products && <p className="break-words text-slate-700">{row.products}</p>}
      {row.staff && <p className="text-slate-600">{row.staff}</p>}
      {row.allocations?.map((part: {id:string;number:string;amount:number}) =>
        <button key={part.id} type="button" className="block min-h-9 text-left text-slate-700 underline"
          onClick={()=>setSelected({customerId,saleId:part.id})}>Чек №{part.number} · {formatMoney(part.amount)}</button>)}
      {(row.event === 'adjustment' || (row.event === 'payment' && row.reason)) && <p className="break-words text-slate-700">{row.reason}</p>}
      {row.sale_id && <button type="button" className="flex max-w-full flex-wrap gap-x-2 text-left text-yellow-800 hover:underline"
        onClick={()=>setSelected({customerId,saleId:row.sale_id})}>
        {row.order_number != null && <span>Замовлення №{row.order_number}</span>}
        <span className="break-words">Чек №{row.sale_number}</span>
      </button>}
      <div className="flex flex-wrap justify-between gap-x-2 text-gray-600">
        <span>{formatDateTime(row.created_at)}{row.method && ' · ' + customerMoneyLabel(row.method)}</span>
        {row.balance_after != null && <span>{row.event === 'adjustment' ? 'Після коригування' : 'Після оплати'} {formatMoney(row.balance_after)}</span>}
      </div>
    </div> : kind === 'bonus' ? <div key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm" data-bonus-row>
      <div className="min-w-0 break-words">
        <p className="font-medium">{BONUS_LABEL[row.transaction_type] ?? 'Операція з бонусами'}</p>
        {row.description && <p className="text-slate-700">{row.description}</p>}
        {row.sale_id && row.sale_number && <button type="button" className="text-left text-yellow-800 hover:underline" onClick={()=>setSelected({customerId,saleId:row.sale_id})}>Чек №{row.sale_number}</button>}
        <p className="text-xs text-gray-500">{formatDateTime(row.created_at)}</p>
      </div>
      <strong className={'whitespace-nowrap tabular-nums ' + (row.amount < 0 ? 'text-red-700' : 'text-emerald-700')}>{row.amount < 0 ? '−' : '+'}{formatMoney(Math.abs(row.amount))}</strong>
    </div> : <div key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
      <div className="min-w-0 break-words">
        {kind==='sales' ? <button type="button" className="text-left font-medium text-yellow-800 hover:underline" onClick={()=>setSelected({customerId,saleId:row.id})}>{'Чек №'+row.sale_number}</button> : <p>{row.notes||'Операція рахунку'}</p>}
        <p className="text-xs text-gray-500">{formatDateTime(row.completed_at??row.created_at)} · {customerMoneyLabel(row.payment_method??row.method)}</p>
      </div>
      <div><strong>{formatMoney(kind==='sales'?row.total:row.amount)}</strong>
        {kind==='deposit'&&<p className="text-xs text-gray-500">Залишок: {formatMoney(row.balance_after)}</p>}
      </div>
    </div>)}</div>
    {loading&&<p role="status" className="py-3">Завантаження…</p>}
    {more&&loadedKey===historyKey&&<Button variant="secondary" loading={loading} onClick={()=>{if(!busy.current)void load(rows.length,generation.current)}}>Показати ще</Button>}
    <SaleDetailModal saleId={selected?.customerId===customerId?selected.saleId:null} onClose={()=>setSelected(null)} onReturn={sale=>open(`/returns?sale=${encodeURIComponent(sale.sale_number)}`)}/>
  </Card>
}
