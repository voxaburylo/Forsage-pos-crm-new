import { X } from 'lucide-react'
import { OptionSelect } from '@/components/OptionSelect'
import { ORDER_LIST_SORTS, orderDayLabel, type OrderListSort } from './orderListDays'

/**
 * Порядок і день над списком замовлень (12.12.2026, слово власника: «добавь сортировку, поиск заказов по дням»).
 * Поруч із вибором «Усі активні»: «Нові зверху / Старі зверху / Останні зміни» і календарик дня з хрестиком.
 * Логіка — orderListDays.ts.
 */
export function OrderListDayBar({ sort, day, onSort, onDay, searching }: {
  sort: OrderListSort; day: string
  searching?: boolean
  onSort: (sort: OrderListSort) => void; onDay: (day: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" data-order-day-bar>
      <OptionSelect value={sort} options={ORDER_LIST_SORTS} onChange={onSort} label="Порядок замовлень" data-order-sort />
      {!searching && <label className="flex items-center gap-1.5 text-sm text-gray-600">
        <span className="whitespace-nowrap">День</span>
        <input type="date" value={day} onChange={event => onDay(event.target.value)} data-order-day
          className="h-8 rounded-lg border border-gray-200 bg-white px-2 text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-yellow-400"
          title="Показати замовлення одного дня" aria-label="Показати замовлення одного дня" />
      </label>}
      {!searching && day && (
        <button type="button" onClick={() => onDay('')} data-order-day-clear
          className="inline-flex items-center gap-1 rounded-lg border border-yellow-300 bg-yellow-50 px-2 py-1.5 text-xs font-semibold text-gray-800 hover:bg-yellow-100"
          title="Показати всі дні">
          {orderDayLabel(day)} <X size={13} />
        </button>
      )}
    </div>
  )
}
