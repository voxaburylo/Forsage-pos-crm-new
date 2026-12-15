import { ArrowDownWideNarrow, CalendarDays, X } from 'lucide-react'
import { OptionSelect } from '@/components/OptionSelect'
import { ORDER_LIST_SORTS, orderDayLabel, type OrderListSort } from './orderListDays'

export function OrderListDayBar({ sort, day, onSort, onDay, searching }: {
  sort: OrderListSort; day: string
  searching?: boolean
  onSort: (sort: OrderListSort) => void; onDay: (day: string) => void
}) {
  const standard = sort==='created_desc'
  return <div className="flex flex-wrap items-center gap-1 text-sm text-slate-700" data-order-day-bar>
    <label className="relative flex min-h-11 min-w-11 justify-center md:min-h-9 items-center gap-1 rounded-lg px-2 focus-within:ring-2 focus-within:ring-slate-400">
      <ArrowDownWideNarrow size={19} aria-hidden />
      <span aria-hidden className={standard?'hidden md:inline':'hidden font-medium text-slate-800 min-[430px]:inline'}>{ORDER_LIST_SORTS.find(o=>o.id===sort)?.label}</span>
      <OptionSelect value={sort} options={ORDER_LIST_SORTS} onChange={onSort} label="Порядок замовлень" data-order-sort
        className="absolute inset-0 !h-full w-full cursor-pointer opacity-0" />
    </label>
    {!searching && <label className="relative flex min-h-11 md:min-h-9 min-w-11 md:min-w-9 items-center justify-center gap-1 rounded-lg px-2 focus-within:ring-2 focus-within:ring-slate-400">
      <CalendarDays size={19} aria-hidden />
      {!day && <span className="hidden md:inline" aria-hidden>День</span>}
      {day && <span aria-hidden className="font-medium text-slate-800" title={orderDayLabel(day)}>{day.split('-').reverse().join('.')}</span>}
      <input type="date" value={day} onChange={event => onDay(event.target.value)} data-order-day
        className="absolute inset-0 h-full w-full min-w-0 cursor-pointer opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer"
        title="Показати замовлення одного дня" aria-label="Показати замовлення одного дня" />
    </label>}
    {!searching && day && <button type="button" onClick={() => onDay('')} data-order-day-clear
      className="inline-flex size-11 md:size-9 items-center justify-center rounded-full hover:bg-slate-100"
      title="Показати всі дні" aria-label="Показати всі дні"><X size={17} /></button>}
  </div>
}
