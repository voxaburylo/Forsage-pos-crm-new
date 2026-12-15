import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pencil, RefreshCw, Search, X } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { Button } from '@/components/ui'
import { useListViewState, useViewNavigation } from '@/hooks/useViewNavigation'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { customerApi } from './customerApi'
import { DebtEditor } from './DebtEditor'
import { findDebtors, debtorPages, type Debtor, type DebtSelection } from './debtModel'
import { useDebtAccess } from './useDebtAccess'

export function DebtorsPage() {
  const access = useDebtAccess()
  const { open } = useViewNavigation('/customers')
  const [search,setSearch] = useListViewState('debtors:search','')
  const [customers,setCustomers] = useState<Debtor[]>([])
  const [selection,setSelection] = useState<DebtSelection>()
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')
  const ticket = useRef(0)
  const local = Boolean(desktopBridge()?.pos?.listCustomers)
  const load = useCallback(async () => {
    const token = ++ticket.current
    const current = () => token === ticket.current
    setLoading(true)
    try {
      const rows = await debtorPages(page => customerApi.list({has_debt:'true',sort:'debt',per_page:100,page}),current)
      if (current()) { setCustomers(rows); setError('') }
    } catch(e) {
      if (current()) setError(e instanceof Error ? e.message : 'Не вдалося завантажити борги.')
    } finally { if (current()) setLoading(false) }
  }, [])
  useEffect(() => {
    void load()
    const refresh = () => { void load() }
    window.addEventListener('focus',refresh)
    window.addEventListener('forsage:lan-orders-changed',refresh)
    return () => {
      ticket.current++
      window.removeEventListener('focus',refresh)
      window.removeEventListener('forsage:lan-orders-changed',refresh)
    }
  }, [load,local])
  const visible = useMemo(()=>findDebtors(customers,search),[customers,search])
  const total = visible.reduce((sum,row)=>sum+row.customer.debt_balance,0)

  function close() {
    setSelection(undefined)
    void load()
  }
  function saved(id:string, balance:number) {
    setCustomers(rows => rows.map(c=>c.id===id?{...c,debt_balance:balance}:c)
      .filter(c=>c.debt_balance>0).sort((a,b)=>b.debt_balance-a.debt_balance))
    close()
  }
  return <Layout title="Клієнти" contentClassName="bg-white">
    <div data-debtors className="mx-auto w-full max-w-6xl bg-white text-gray-900">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-xl font-bold">Боржники</h2>
        {!error && (!loading || customers.length>0) && <span className="text-sm text-slate-600">
          {search.trim() ? 'Знайдено '+visible.length+' з '+customers.length : 'Клієнтів '+customers.length}</span>}
        {!error && (!loading || customers.length>0) && <div className="ml-auto flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm text-slate-600">{search.trim()?'За пошуком':'Загальний борг'}</span>
          <strong className="text-xl tabular-nums text-red-700">{formatMoney(total)}</strong>
        </div>}
      </div>
      <div className="my-4 flex min-w-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={18} className="absolute left-3 top-3.5 text-slate-400"/>
          <input type="text" autoComplete="off" value={search} onChange={e=>setSearch(e.target.value)}
            className="w-full rounded-xl border border-gray-300 py-2.5 pl-10 pr-9 text-base outline-none placeholder:text-sm focus:border-amber-500"
            aria-label="Пошук боржника" placeholder="Ім’я, тел., картка, сума"/>
          {search && <button type="button" onClick={()=>setSearch('')} className="absolute right-0 top-0 p-3" aria-label="Очистити пошук"><X size={18}/></button>}
        </div>
        <Button variant="secondary" onClick={()=>void load()} disabled={loading} aria-label="Оновити борги" title="Оновити борги"
          className="min-h-11" icon={<RefreshCw size={17} className={loading?'animate-spin':''}/>}/>
      </div>
      {!local && <p className="mb-3 text-sm text-slate-600">Показано останні дані сервера. Для оплати потрібен зв’язок з головним ПК.</p>}
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-red-800">{error} <button className="underline" disabled={loading} onClick={()=>void load()}>Повторити</button></p>}
      {!error && visible.length===0 && <p className="py-8 text-center text-slate-600" role="status">
        {loading ? 'Звіряємо борги…' : customers.length ? 'За цим запитом боржників немає.' : 'Боржників немає.'}</p>}
      {!error && visible.length>1 && visible[0].exact &&
        <p role="status" className="mb-2 rounded-lg bg-amber-50 p-2 text-sm font-medium text-amber-950">Кілька точних збігів. Звірте ім’я й телефон перед оплатою.</p>}
      {!error && <ul className="divide-y divide-gray-200" aria-label="Клієнти з боргом">
        {visible.map(({customer:c,match,exact}) => <li key={c.id} data-debtor className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 [content-visibility:auto] [contain-intrinsic-size:auto_76px]">
          <button type="button" className="min-w-0 flex-1 basis-32 text-left hover:text-blue-700" title="Картка клієнта"
            onClick={()=>open('/customers/'+encodeURIComponent(c.id))}>
            <strong className="break-words text-base font-semibold">{c.full_name || c.phone || 'Без імені'}</strong>
            {c.client_status==='sto' && !/^сто\s/i.test(c.full_name || '') && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-700">СТО</span>}
            {c.full_name && c.phone && <div className="text-sm tabular-nums text-slate-600">{c.phone}</div>}
            {match && <div data-debtor-match={exact?'exact':'partial'} className={exact?'text-sm font-semibold text-emerald-800':'text-sm text-slate-600'}>
              {match}{exact && ' · точний збіг'}
            </div>}
          </button>
          <strong className="ml-auto whitespace-nowrap tabular-nums text-red-700">{formatMoney(c.debt_balance)}</strong>
          {local && (access.pay||access.adjust) && <div className="flex w-full gap-2 min-[560px]:w-auto">
            {access.pay && <Button className="min-h-10 flex-1 whitespace-nowrap border border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100" onClick={()=>setSelection({customer:c,action:'pay',match})}>Погасити</Button>}
            {access.adjust && <Button variant="secondary" icon={<Pencil size={15}/>} className="min-h-10" onClick={()=>setSelection({customer:c,action:'adjust',match})}>Редагувати</Button>}
          </div>}
        </li>)}
      </ul>}
      {selection && <DebtEditor {...selection} onClose={close} onSaved={saved}/>}
    </div>
  </Layout>
}
