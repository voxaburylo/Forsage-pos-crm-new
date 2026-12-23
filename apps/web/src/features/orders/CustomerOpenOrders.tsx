import { useEffect, useState } from 'react'
import { formatDate, formatMoney } from '@/lib/utils'
import { orderApi, type CustomerOrder } from './orderApi'
import { formatOrderNo } from './orderActions'
import { orderStage } from './orderStage'
import { orderPayable } from './orderMoney'
import { ACTIVE_ORDER_STATUSES } from './orderStatus'

/**
 * «У клієнта вже є відкрите замовлення» (30.11.2026, план замовлень, пакет Б, п. 10).
 *
 * Тестова робота 30.11: клієнту 0966429071 створено № 7, хоча в нього вже було відкрите № 5 від 27.11 — бланк про це
 * мовчав. Тепер, щойно клієнта вибрано, бланк показує його відкриті (оформлені, ще не видані) замовлення й дає
 * відкрити потрібне, щоб дописати позиції туди, а не плодити друге замовлення. Чернетки не рахуються.
 * Лише читання; не вдалося прочитати — бланк працює як раніше, без підказки.
 */
export const OPEN_ORDER_STATUSES = ACTIVE_ORDER_STATUSES
const STATUS_TEXT: Record<string, string> = {
  new: 'нове', in_progress: 'в роботі', ordered: 'замовлено', arrived: 'приїхало', called: 'клієнту повідомлено', no_answer: 'клієнт не відповів', ready: 'до видачі',
}

export interface OpenOrderLine { id: string; number: string; date: string; lines: number; total: number; stage: string }

/** Відкриті замовлення клієнта для показу: без поточного (коли бланк редагує одне з них), найновіші першими, не більше трьох. */
export function openOrderLines(orders: readonly CustomerOrder[], currentOrderId?: string): OpenOrderLine[] {
  const open = new Set(OPEN_ORDER_STATUSES.split(','))
  return orders.filter(order => order.id !== currentOrderId && open.has(order.status))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 3)
    .map(order => ({
      id: order.id, number: formatOrderNo(order), date: formatDate(order.created_at),
      lines: order.items.filter(item => item.item_status !== 'canceled').length, total: orderPayable(order), // 07.12.2026: зі знижкою (orderMoney.ts)
      stage: (orderStage(order)?.label ?? STATUS_TEXT[order.status] ?? order.status).toLocaleLowerCase('uk-UA'),
    }))
}

/** Короткий рядок підказки для телефона. */
export function openOrdersShort(count: number): string {
  return count === 1 ? "У клієнта є відкрите замовлення — дописати туди" : "У клієнта є відкриті замовлення (" + count + ") — дописати туди"
}

export function CustomerOpenOrders({ customerId, currentOrderId, onOpen }: { customerId: string | null; currentOrderId?: string; onOpen: (orderId: string, edit: boolean) => void }) {
  const [orders, setOrders] = useState<OpenOrderLine[]>([])
  // 11.12.2026 (незручність 16): на телефоні підказка займала чверть екрана — згорнута в один рядок, розгортається дотиком.
  const [open, setOpen] = useState(false)
  useEffect(() => {
    setOrders([])
    if (!customerId) return
    let cancelled = false
    // Підказка необов'язкова: будь-яка помилка читання (у т.ч. одразу при виклику) лише ховає її й ніколи не ламає бланк.
    Promise.resolve().then(() => orderApi.list(0, { silent: true }, 20, { customer_id: customerId, status: OPEN_ORDER_STATUSES }))
      .then(result => { if (!cancelled) setOrders(openOrderLines(result.data ?? [], currentOrderId)) })
      .catch(() => { /* без підказки */ })
    return () => { cancelled = true }
  }, [customerId, currentOrderId])
  if (!orders.length) return null
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="note" data-customer-open-orders>
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 text-left font-semibold md:hidden" data-open-orders-toggle>
        <span>{openOrdersShort(orders.length)}</span><span aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      <p className="hidden font-semibold md:block">{orders.length === 1 ? 'У клієнта вже є відкрите замовлення' : 'У клієнта вже є відкриті замовлення'} — можна дописати позиції туди:</p>
      <ul className={"mt-1 space-y-1 md:block" + (open ? "" : " hidden")}>
        {orders.map(order => (
          <li key={order.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span><b>{order.number}</b> від {order.date} · позицій: {order.lines} · {formatMoney(order.total)} · {order.stage}</span>
            <button type="button" onClick={() => onOpen(order.id, true)} className="rounded-lg bg-white px-2 py-0.5 text-xs font-semibold max-md:min-h-10 max-md:px-3 text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100" data-open-order-append>Дописати в {order.number}</button>
            <button type="button" onClick={() => onOpen(order.id, false)} className="text-xs font-medium text-amber-800 underline max-md:min-h-10 max-md:px-2">переглянути</button>
          </li>
        ))}
      </ul>
    </div>
  )
}
