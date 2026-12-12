import { orderDayLabel, ordersCountLabel } from './orderListDays'

/**
 * Заголовок дня в списку замовлень (12.12.2026, слово власника: «раздели заказы по дням, чтоб видно было»):
 * «Сьогодні · 12.12.2026 — 5 замовлень». Кількість — на цій сторінці списку.
 */
export function OrderDayHeader({ day, count }: { day: string; count: number }) {
  return (
    <div className="flex items-baseline gap-2 border-b border-gray-200 px-1 pb-1 pt-2" data-order-day-header={day}>
      <span className="text-sm font-bold text-gray-900">{orderDayLabel(day)}</span>
      <span className="text-xs text-gray-500">{ordersCountLabel(count)}</span>
    </div>
  )
}
