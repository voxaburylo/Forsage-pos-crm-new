import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Search, X } from 'lucide-react'
import { canIssueOrderFromPos } from '@/features/orders/orderWorkflow'
import { formatMoney } from '@/lib/utils'
import { checkoutMatches, type Payer, type SearchOrder } from './cashierSearch'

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
  const exact = /^ORD-?\d+$/i.test(search.trim()) && found.length === 1
  return <section data-cashier-orders role={mobile ? undefined : 'dialog'} aria-modal={mobile ? undefined : true} aria-label="Замовлення / передоплата"
    className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-gray-700 bg-[#191a1d] text-white shadow-xl">
    <header className="shrink-0 border-b border-gray-700 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Замовлення / передоплата</h2>
        {close && <button type="button" disabled={locked} aria-label="Закрити видачу" className="rounded p-2 text-gray-300 hover:bg-gray-700" onClick={close}><X size={18}/></button>}
      </div>
      <label className="flex items-center gap-2 rounded-lg border border-gray-600 bg-[#101113] px-3 focus-within:border-yellow-400">
        <Search size={17} className="shrink-0 text-gray-400"/>
        <input type="search" data-scanner-ignore="true" autoFocus={!mobile} autoComplete="off" disabled={locked} value={search}
          onChange={e => changeSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
          aria-label="Пошук замовлення" placeholder={mobile ? 'Сума, ім’я, телефон, картка…' : 'Сума, ім’я, телефон, картка клієнта, № або деталь'}
          className="min-w-0 flex-1 !bg-transparent !text-white py-2.5 text-base placeholder-gray-400 outline-none"/>
      </label>
      <div className="mt-2 text-xs text-gray-300" role="status">
        {error || (loading && !total ? 'Завантаження…' : 'Замовлень: ' + found.length + (balances.length ? ' · Окремо боржників: ' + balances.length : ''))}
      </div>
    </header>
    <div className="min-h-0 flex-1 divide-y divide-gray-700 overflow-y-auto overscroll-contain" ref={scroll}
      onScroll={e => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 450 && limit < total) setLimit(n => n + 40) }}>
      {!loading && !error && total === 0 && <p className="p-6 text-center text-sm text-gray-400">{search ? 'Нічого не знайдено' : 'Немає відкритих замовлень або боргів'}</p>}
      {found.slice(0, limit).map(({order, items, total: amount, due, debt}) => {
        const expanded = selected === order.id || (exact && !selected)
        const c = order.customer
        const ready = canIssueOrderFromPos(order)
        const arrived = items.filter(i => i.item_status === 'arrived').length
        const partial = !ready && arrived > 0 && arrived < items.length
        const state = partial ? 'Надійшло ' + arrived + ' з ' + items.length
          : items.some(i => i.source_type === 'warehouse' && i.item_status === 'pending') ? 'Взяти зі складу'
          : statusText[order.status] || order.status
        return <article key={order.id} data-checkout-order={order.order_number} className={expanded ? 'bg-[#26282d]' : ''}>
          <button type="button" aria-expanded={expanded} disabled={locked}
            onClick={() => select(expanded ? '-' : order.id)}
            className="w-full px-4 py-3 text-left hover:bg-white/5 focus-visible:outline-yellow-400">
            <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold">{c?.full_name?.trim() || 'Без імені'}</span>
                <span className="break-all text-sm text-gray-300">{c?.phone || 'Без телефону'}</span>
              </span>
              <span className="text-right tabular-nums">
                <span className={'block font-bold ' + (due ? 'text-yellow-300' : 'text-emerald-300')}>{due ? (ready ? 'До сплати ' : 'Залишок ') + formatMoney(due) : amount ? 'Сплачено' : 'Без ціни'}</span>
                <span className="block text-sm text-gray-300">Сума {formatMoney(amount)}</span>
              </span>
            </span>
            <span className="my-1 flex flex-wrap items-center gap-x-2 text-sm text-gray-300">
              <span>№{order.order_number ?? order.id.slice(0,8)}</span>
              <span className={order.status === 'ready' ? 'text-emerald-300' : 'text-sky-300'}>{state}</span>
              {order.pickup_cell && <span>Комірка {order.pickup_cell}</span>}
              <ChevronDown size={16} className={'ml-auto ' + (expanded ? 'rotate-180' : '')}/>
            </span>
            <span className="flex items-center gap-1 text-sm text-gray-200">
              <span className="line-clamp-2 min-w-0">{items.slice(0,3).map(i => i.name + (i.qty !== 1 ? ' ×' + i.qty : '')).join(' · ')}</span>
              {items.length > 3 && <span className="shrink-0 text-gray-400">+{items.length - 3}</span>}
            </span>
          </button>
          {c && debt > 0 && <button type="button" disabled={locked} onClick={() => openDebt(c.id)}
            className="mb-2 ml-4 rounded bg-red-950 px-2 py-1.5 text-sm font-medium text-red-200 hover:underline">Загальний борг клієнта {formatMoney(debt)}</button>}
          {expanded && <div className="space-y-2 px-4 pb-4">
            {partial && due>0 && <p className="text-sm text-amber-200">«Лише оплата» охоплює все замовлення, включно з товарами в дорозі.</p>}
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
