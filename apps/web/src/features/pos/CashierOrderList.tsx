import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ReceiptText, Search, X } from 'lucide-react'
import { canIssueOrderFromPos, missingIssueProducts } from '@/features/orders/orderWorkflow'
import { formatMoney } from '@/lib/utils'
import { cashierMoney, checkoutMatches, type Payer, type SearchOrder } from './cashierSearch'

const statusText: Record<string,string> = {
  ready: 'Готове', called: 'Подзвонили', no_answer: 'Не відповів', new: 'Нове', ordered: 'Замовлено',
  arrived: 'Надійшло', in_progress: 'В роботі', quoted: 'Пропозиція', lead: 'Чернетка',
}

type Props<T extends SearchOrder> = {
  orders: T[]
  debtors: Payer[]
  search: string
  scannedId?: string | null
  changeSearch: (text: string) => void
  close?: () => void
  openDebt: (id: string) => void
  details: (order: T) => ReactNode
  locked: boolean
  loading: boolean
  error: string
  mobile: boolean
}

export function CashierOrderList<T extends SearchOrder>({ orders, debtors, search, scannedId, changeSearch, close, openDebt, details, locked, loading, error, mobile }: Props<T>) {
  const [selected, select] = useState('')
  const [limit, setLimit] = useState(40)
  const scroll = useRef<HTMLDivElement>(null)
  const { found, balances } = useMemo(() => checkoutMatches(orders, debtors, search, scannedId), [orders, debtors, search, scannedId])
  useEffect(() => {
    select('')
    setLimit(40)
    if (scroll.current) scroll.current.scrollTop = 0
  }, [search, scannedId])
  const total = found.length + balances.length
  // П. 17: набрали саме номер («168», «#168», «№ 168», ORD-168) — це замовлення одразу розкрите.
  const wanted = /^(?:ORD-?|[#№]\s*)?(\d+)$/i.exec(search.trim())?.[1]
  const exactId = wanted ? found.find(row => String(row.order.order_number ?? '') === wanted)?.order.id : undefined
  return <section data-cashier-orders role={mobile ? undefined : 'dialog'} aria-modal={mobile ? undefined : true} aria-label="Замовлення / передоплата"
    className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-gray-700 bg-[#191a1d] text-white shadow-xl">
    <header className="shrink-0 border-b border-gray-700 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-3 text-lg font-bold"><ReceiptText size={20}/> Замовлення</h2>
        {close && <button type="button" disabled={locked} aria-label="Закрити видачу" className="rounded p-2 text-gray-300 hover:bg-gray-700" onClick={close}><X size={18}/></button>}
      </div>
      <label className="flex items-center gap-2 rounded-lg border border-gray-600 bg-[#101113] px-3 focus-within:border-yellow-400">
        <Search size={17} className="shrink-0 text-gray-400"/>
        <input type="search" data-scanner-ignore="true" autoFocus={!mobile} autoComplete="off" disabled={locked} value={search}
          onChange={e => changeSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
          aria-label="Пошук замовлення" placeholder={mobile ? 'Сума, ім’я, телефон, картка…' : 'Сума, ім’я, телефон, картка клієнта, № або деталь'}
          className="min-w-0 flex-1 !bg-transparent !text-white py-2.5 text-base placeholder-gray-400 focus:!outline-none"/>
      </label>
      <div className={error ? 'mt-2 text-sm text-amber-200' : 'sr-only'} role="status">
        {error || (loading && !total ? 'Завантаження…' : 'Замовлень: ' + found.length + (balances.length ? ' · Окремо боржників: ' + balances.length : ''))}
      </div>
      {loading && !total && !error && <p className="py-1 text-sm text-gray-300">Завантаження…</p>}
    </header>
    <div className="min-h-0 flex-1 divide-y divide-gray-700 overflow-y-auto overscroll-contain" ref={scroll}
      onScroll={e => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 450 && limit < total) setLimit(n => n + 40) }}>
      {!loading && !error && total === 0 && <p className="p-6 text-center text-sm text-gray-400">{search ? 'Нічого не знайдено' : 'Немає відкритих замовлень або боргів'}</p>}
      {found.slice(0, limit).map(({order, items, total: amount, due, debt}) => {
        const expanded = selected === order.id || (exactId === order.id && !selected)
        const c = order.customer
        const ready = canIssueOrderFromPos(order)
        const missing = missingIssueProducts(order)
        const arrived = items.filter(i => i.item_status === 'arrived').length
        const partial = !ready && arrived > 0 && arrived < items.length
        const state = missing ? 'Без картки товару · ' + missing + ' поз.'
          : partial ? 'Надійшло ' + arrived + ' з ' + items.length
          : items.some(i => i.source_type === 'warehouse' && i.item_status === 'pending') ? 'Взяти зі складу'
          : statusText[order.status] || order.status
        return <article key={order.id} data-checkout-order={order.order_number} className={expanded ? 'bg-[#1d2129]' : ''}>
          <button type="button" aria-expanded={expanded} disabled={locked}
            onClick={() => select(expanded ? '-' : order.id)}
            className="w-full px-4 py-3 text-left hover:bg-white/5 focus-visible:outline-yellow-400">
            <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="min-w-0 flex-1 break-words font-semibold">#{order.order_number ?? order.id.slice(0,8)} · {c?.full_name?.trim() || 'Без імені'}</span>
              {expanded
                ? <span className={missing ? 'font-medium text-amber-200' : ready ? 'font-semibold text-emerald-300' : 'text-sky-300'}>{state}</span>
                : <span className={'font-bold tabular-nums ' + (due ? 'text-yellow-300' : 'text-emerald-300')}>
                    {due ? <><span className="sr-only">До сплати </span>{cashierMoney(due)}</> : amount ? 'Сплачено' : 'Без ціни'}
                  </span>}
            </span>
            <span className="mt-1 flex flex-wrap justify-between gap-x-2 text-sm text-gray-300">
              <span className="min-w-0 flex-1 break-words">
                {c?.phone || 'Без телефону'}
                {!expanded && items.length > 0 && <> · {items.slice(0,3).map(i => i.name + (i.qty !== 1 ? ' ×' + i.qty : '')).join(' · ')}
                  {items.length > 3 && <span className="text-gray-400"> +{items.length - 3}</span>}
                </>}
              </span>
              {expanded && order.pickup_cell && <span className="break-all">Комірка {order.pickup_cell}</span>}
              {!expanded && due < amount && <span>{due ? 'із ' : ''}{cashierMoney(amount)}</span>}
            </span>
            {!expanded && (!ready || state === 'Взяти зі складу') && <span className={missing ? 'text-sm text-amber-200' : 'text-sm text-sky-300'}>{state}</span>}
          </button>
          {c && debt > 0 && <button type="button" disabled={locked} onClick={() => openDebt(c.id)}
            className="mb-2 ml-4 rounded bg-red-950 px-2 py-1.5 text-sm font-medium text-red-200 hover:underline">Загальний борг клієнта {formatMoney(debt)}</button>}
          {expanded && <div className="space-y-2 px-4 pb-4">
            {partial && due > 0 && <p className="text-sm text-amber-200">Сума за все замовлення, включно з товарами в дорозі.</p>}
            {details(order)}
          </div>}
        </article>
      })}
      {balances.slice(0, Math.max(0,limit - found.length)).map(c =>
        <button type="button" key={c.id} data-checkout-debtor disabled={locked} onClick={() => openDebt(c.id)}
          className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-white/5">
          <span className="min-w-0"><span className="block font-semibold">{c.full_name || 'Без імені'}</span><span className="text-sm text-gray-300">{c.phone}</span></span>
          <span className="font-semibold text-red-300">Борг клієнта {formatMoney(c.debt_balance || 0)}</span>
        </button>)}
    </div>
  </section>
}
