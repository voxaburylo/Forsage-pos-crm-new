import { orderDayLabel, ordersCountLabel } from './orderListDays'

/**
 * Заголовок дня в списку замовлень (12.12.2026, слово власника: «раздели заказы по дням, чтоб видно было»):
 * «Сьогодні · 12.12.2026 — 5 замовлень». Кількість — на цій сторінці списку.
 */
export function OrderDayHeader({ day, count }: { day: string; count: number }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 bg-slate-100 px-4 py-2 text-sm text-slate-600" data-order-day-header={day}>
      <span className="font-semibold">{orderDayLabel(day)}</span>
      <span>{ordersCountLabel(count)}</span>
    </div>
  )
}
