import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, MoreHorizontal, RefreshCw, Search, X } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { useListViewState, useViewNavigation } from '@/hooks/useViewNavigation'
import { desktopBridge } from '@/lib/desktopBridge'
import { formatMoney } from '@/lib/utils'
import { customerApi } from './customerApi'
import { DebtEditor } from './DebtEditor'
import { DebtStatement } from './DebtStatement'
import { findDebtors, debtorPages, type Debtor, type DebtSelection } from './debtModel'
import { useDebtAccess } from './useDebtAccess'
import { useDebtorPosition } from './useDebtorPosition'

const rowAction = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-slate-500 md:min-h-9'

// Inline disclosure keeps the adjustment reachable even at the bottom of a scrollable list.
function AdjustmentMenu({ name, onAdjust }: { name: string; onAdjust: () => void }) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const action = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    action.current?.focus()
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus({preventScroll:true})
  }

  return <div className="contents" ref={menu}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}
    onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); close() } }}>
    <button type="button" ref={trigger} aria-expanded={open} aria-controls={open ? id : undefined}
      aria-label={'Дії з боргом · ' + name} onClick={() => setOpen(!open)}
      className="inline-flex size-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 aria-expanded:bg-slate-100 md:size-9">
      <MoreHorizontal size={19} aria-hidden />
    </button>
    {open && <button type="button" id={id} ref={action} className={rowAction + ' col-span-full mt-1 justify-self-end'}
      onClick={() => { close(); onAdjust() }}>Скоригувати борг</button>}
  </div>
}

export function DebtorsPage() {
  const access = useDebtAccess()
  const { open } = useViewNavigation('/customers')
  const [search,setSearch] = useListViewState('debtors:search','')
  const [customers,setCustomers] = useState<Debtor[]>([])
  const [selection,setSelection] = useState<DebtSelection>()
  const [expanded, setExpanded] = useState<string>()
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')
  const remember=useDebtorPosition(!!selection || loading || !!error)
  const ticket = useRef(0)
  const local = Boolean(desktopBridge()?.pos?.listCustomers)
  const canRead = local && Boolean(desktopBridge()?.pos?.customerHistory)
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
  const pay = local && access.pay
  const adjust = local && access.adjust
  const hasActions = pay || adjust
  const showTotal = !error && (!loading || customers.length > 0)
  const grid = hasActions
    ? (pay && adjust
      ? 'grid-cols-[minmax(0,1fr)_auto_auto] @md:grid-cols-[minmax(0,1fr)_auto_auto_auto]'
      : 'grid-cols-[minmax(0,1fr)_auto] @md:grid-cols-[minmax(0,1fr)_auto_auto]')
    : 'grid-cols-[minmax(0,1fr)_auto]'

  return <Layout title="Боржники" contentClassName="bg-white">
    {/* A double click can land on the confirmation step, backdrop or a different client after a fast till response. */}
    <div data-debtors className="@container mx-auto w-full max-w-6xl bg-white text-sm text-slate-900"
      onClickCapture={event => { if (event.detail > 1) event.stopPropagation() }}>
      {showTotal && <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-slate-600" role="status">
        <span>{search.trim() ? 'Знайдено '+visible.length+' з '+customers.length : 'Клієнтів '+customers.length}</span>
        <span className="ml-auto flex flex-wrap items-baseline justify-end gap-x-2">
          {search.trim()?'За пошуком':'Загальний борг'}
          <strong className="whitespace-nowrap text-base font-semibold tabular-nums text-red-900">{formatMoney(total)}</strong>
        </span>
      </div>}
      <div className="mb-2 flex min-w-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={18} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"/>
          <input type="text" autoComplete="off" value={search} onChange={e=>setSearch(e.target.value)}
            className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-10 pr-11 placeholder-shown:pr-2 text-base outline-none placeholder:text-sm placeholder:text-slate-500 focus:border-slate-500 focus:ring-1 focus:ring-slate-400"
            aria-label="Пошук боржника" placeholder="Ім’я, тел., картка, сума"/>
          {search && <button type="button" onClick={()=>setSearch('')} className="absolute right-0 top-0 inline-flex size-11 items-center justify-center rounded-lg text-slate-600" aria-label="Очистити пошук"><X size={18}/></button>}
        </div>
        <button type="button" onClick={()=>void load()} disabled={loading} aria-label="Оновити борги" title="Оновити борги"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60">
          <RefreshCw size={17} className={loading?'animate-spin':''}/>
        </button>
      </div>
      {!local && <p className="mb-3 text-sm text-slate-600">Показано останні дані сервера. Для оплати потрібен зв’язок з головним ПК.</p>}
      {error && <p role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 p-3 text-red-800">{error} <button className={rowAction} disabled={loading} onClick={()=>void load()}>Повторити</button></p>}
      {!error && visible.length===0 && <p className="py-8 text-center text-slate-600" role="status">
        {loading ? 'Звіряємо борги…' : customers.length ? 'За цим запитом боржників немає.' : 'Боржників немає.'}</p>}
      {!error && visible.length>1 && visible[0].exact &&
        <p role="status" className="mb-2 rounded-lg bg-amber-50 p-2 text-sm font-medium text-amber-950">Кілька точних збігів. Звірте ім’я й телефон перед оплатою.</p>}
      {!error && <ul className="divide-y divide-gray-200" aria-label="Клієнти з боргом">
        {visible.map(({customer:c,match,exact}) => <li key={c.id} data-debtor={c.id}
          className={'grid items-center gap-x-1 gap-y-0.5 py-2 [content-visibility:auto] [contain-intrinsic-size:auto_76px] @md:gap-x-3 ' + grid}>
          <button type="button" className={'min-h-11 min-w-0 pr-1 text-left [overflow-wrap:anywhere] hover:text-blue-800 ' + (hasActions ? 'row-span-2 @md:row-span-1' : '')} title="Картка клієнта"
            onClick={event=>{remember(event.currentTarget,c.id);open('/customers/'+encodeURIComponent(c.id)+'?history=debt')}}>
            <strong className="break-words text-base font-semibold">{c.full_name || c.phone || 'Без імені'}</strong>
            {c.client_status==='sto' && !/^сто\s/i.test(c.full_name || '') && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-bold text-slate-700">СТО</span>}
            {c.full_name && c.phone && <div className="text-sm tabular-nums text-slate-600">{c.phone}</div>}
            {match && <div data-debtor-match={exact?'exact':'partial'} className={exact?'text-sm font-semibold text-emerald-800':'text-sm text-slate-600'}>
              {match}{exact && ' · точний збіг'}
            </div>}
          </button>
          <button type="button" data-debt-balance disabled={!canRead}
            className={'inline-flex min-h-11 items-center justify-self-end gap-1 whitespace-nowrap text-right text-base font-semibold tabular-nums enabled:hover:underline md:min-h-9 ' +
              (pay && adjust ? 'col-span-2 @md:col-span-1' : '')}
            aria-label={'Склад боргу · '+(c.full_name || c.phone || 'Без імені')+' · '+formatMoney(c.debt_balance)}
            aria-expanded={canRead ? expanded === c.id : undefined}
            onClick={()=>setExpanded(id=>id===c.id ? undefined : c.id)}>
            {formatMoney(c.debt_balance)}
            {canRead && <ChevronDown className={expanded===c.id?'rotate-180':''} size={15} aria-hidden/>}
          </button>
          {pay && <button type="button" data-open-repayment className={rowAction + ' justify-self-end'}
            onClick={event=>{remember(event.currentTarget,c.id,true);setSelection({customer:c,action:'pay',match})}}>Погасити</button>}
          {adjust && <AdjustmentMenu name={c.full_name || c.phone || 'Без імені'}
            onAdjust={()=>setSelection({customer:c,action:'adjust',match})}/>}
          {canRead && expanded===c.id && !loading && <DebtStatement key={c.debt_balance} id={c.id} balance={c.debt_balance}/>}
        </li>)}
      </ul>}
      {selection && <DebtEditor {...selection} onClose={close} onSaved={saved}/>}
    </div>
  </Layout>
}
