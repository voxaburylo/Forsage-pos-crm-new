import type { CustomerOrder } from '@/features/orders/orderApi'
import { orderPaidAmount, orderDue, orderPayable } from '@/features/orders/orderMoney'
import { formatOrderNo } from '@/features/orders/orderActions'
import { orderStage } from '@/features/orders/orderStage'
import { ACTIVE_ORDER_STATUSES } from '@/features/orders/orderStatus'
import { formatMoney } from '@/lib/utils'
import { Copy } from 'lucide-react'
import { lazy, Suspense } from 'react'

const OrderPayment = lazy(() => import('@/features/orders/ManagerOrderPayment').then(m => ({default: m.ManagerOrderPayment})))

const active = new Set(ACTIVE_ORDER_STATUSES.split(','))
export function activePreview(orders: CustomerOrder[]) {
  return orders.filter(order => active.has(order.status)).slice(0, 3)
}

const labels: Record<string, string> = {
  lead: 'Чернетка', quoted: 'Пропозиція', new: 'Нове', in_progress: 'У роботі', ordered: 'Замовлено', arrived: 'Надійшло',
  called: 'Повідомлено', no_answer: 'Не відповідає', archived: 'Архів', ready: 'До видачі', completed: 'Видано', canceled: 'Скасовано',
}
export function customerOrderStatus(order: CustomerOrder) {
  return orderStage(order)?.label ?? labels[order.status] ?? order.status
}

export function CustomerActiveOrders({ orders, open, repeat, busy, payment }: {
  orders: CustomerOrder[]; open: (to: string) => void; repeat?: (order: CustomerOrder) => void; busy?: boolean
  payment?: { customerId: string; refresh: (id:string) => void }
}) {
  const preview = activePreview(orders)
  if (!preview.length) return null
  return <div className="mt-2 divide-y divide-slate-200 border-t border-slate-200 text-sm" aria-label="Активні замовлення">
    {preview.map(order => {
      const car = [order.vehicle_info?.make, order.vehicle_info?.model].filter(Boolean).join(' ')
      const stage = customerOrderStatus(order)
      const paid = orderPaidAmount(order)
      return <div key={order.id} className="flex flex-wrap items-center gap-2 py-1">
        <button type="button" onClick={() => open('/orders/' + order.id)}
        className="flex min-w-0 flex-1 basis-52 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left hover:bg-yellow-50">
        <span className="font-semibold text-blue-800">Замовлення <span>{formatOrderNo(order)}</span></span>
        <span className="text-slate-600">{new Date(order.created_at).toLocaleDateString('uk-UA')}</span>
        {car && <span className="break-words text-slate-700">{car}</span>}
        <span className="text-slate-700">{stage}</span>
        <span className="ml-auto flex flex-wrap gap-x-3 tabular-nums">
          {paid > 0 && <span className="text-emerald-800">Внесено {formatMoney(paid)}</span>}
          <strong>{!order.total_amount ? 'Ціну не вказано' : !orderPayable(order) ? 'До сплати 0 ₴' : orderDue(order) ? 'До сплати ' + formatMoney(orderDue(order)) : 'Сплачено'}</strong>
        </span>
        </button>
        {payment && !busy && order.customer_id === payment.customerId && order.items?.length > 0 &&
          <Suspense fallback={null}><OrderPayment compact order={order} onChanged={()=>payment.refresh(order.id)}/></Suspense>}
        {repeat && order.items?.length > 0 && !order.items.some(item => item.is_draft_note) &&
          <button type="button" disabled={busy} title="Повторити замовлення" aria-label="Повторити замовлення" onClick={() => repeat(order)}
            className="rounded p-2 text-slate-600 hover:bg-yellow-50"><Copy size={16}/></button>}
      </div>
    })}
  </div>
}
