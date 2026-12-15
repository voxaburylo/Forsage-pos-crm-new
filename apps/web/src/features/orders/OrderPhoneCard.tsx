/**
 * Замовлення у списку на телефоні (11.12.2026, перевірка вкладки «Замовлення», незручність 12; власник: «так»).
 *
 * Було: одне замовлення займало майже екран (44 замовлення — 21 екран): номер, клієнт, телефон, дата, сума, «сплачено»
 * й «борг» стояли кожне окремим рядком. Тепер те саме в щільнішій картці: дата — поруч із номером, телефон — поруч з
 * іменем, гроші — одним рядком. Нічого не прибрано. Винесено з OrdersPage.tsx (понад 1 500 рядків).
 */
import { Copy, Trash2 } from 'lucide-react'
import { Badge, Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatDateTime, formatMoney } from '@/lib/utils'
import { customerName } from './customerLabel'
import { formatOrderNo } from './orderActions'
import { orderItemPreview } from './orderConvenience'
import { OrderLanBadge } from './OrderLanNotice'
import { OrderCardCars } from './OrderListCars'
import { orderBalanceLabel, orderHasDebt } from './orderListDebt'
import { orderDue, orderPaidAmount, orderPayable } from './orderMoney'
import { orderStageOr } from './orderStage'
import { canDeleteDraftOrder } from './orderStatus'
import { STATUS_CONFIG, type BadgeColor, type CustomerOrder } from './ordersPageModel'
import { OrderArrivalAction, OrderWorkToggle } from './OrderWorkToggle'
import type { WorkControl } from './orderWorkState'

export function OrderPhoneCard({ order: o, search, picked, onPick, onOpen, onQuickOrder, onRepeat, onDelete, canDelete, work }: {
  work?: WorkControl
  order: CustomerOrder; search: string; picked: boolean; onPick: (on: boolean) => void; onOpen: () => void
  onQuickOrder: () => void; onRepeat: () => void; onDelete: () => void; canDelete: boolean
}) {
  const paid = orderPaidAmount(o)
  const preview = orderItemPreview(o.items, search)
  const hasDebt = orderHasDebt(o, paid)
  // 30.11.2026 (пакет А): підпис стану — з позицій («Замовлено 1 з 2», «Прибуло — подзвонити»).
  const conf = orderStageOr(o, STATUS_CONFIG[o.status] ?? { label: o.status, color: 'gray' as BadgeColor })
  return (
    <div onClick={onOpen} data-order-phone-card
      className={'bg-white border shadow-sm p-3 space-y-1.5 cursor-pointer active:bg-gray-50 '+(work?.expanded?'rounded-t-xl border-amber-300':'rounded-2xl border-gray-100')}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <label className="-m-2 flex min-w-0 cursor-pointer items-center gap-2 p-2" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" className="h-[18px] w-[18px] shrink-0" disabled={work?.outsidePage} aria-label={'Вибрати замовлення ' + formatOrderNo(o)} checked={picked}
            onChange={(e) => onPick(e.target.checked)} />
          <span className="font-bold text-gray-900 text-sm">{formatOrderNo(o)}</span>
          <span className="whitespace-nowrap text-[13px] font-normal text-gray-600">{formatDateTime(o.created_at)}</span>
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          {o.status === 'completed' && hasDebt && <Badge color="red">Є борг</Badge>}
          {work && <OrderArrivalAction work={work}/>}
          {(!work || (!work.expanded && (work.keepStage || conf.label==='Прибуло — подзвонити'))) && <Badge color={conf.color}>{conf.label}</Badge>}
          <OrderLanBadge order={o} />
        </div>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <p className="font-semibold text-gray-900 text-sm">{o.customer ? customerName(o.customer) : '—'}</p>
        {o.customer?.phone && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              navigator.clipboard.writeText(o.customer?.phone ?? '')
              toast.success('Телефон скопійовано')
            }}
            className="inline-flex items-center gap-1 font-mono text-sm text-gray-600"
          >
            {o.customer.phone} <Copy size={11} />
          </button>
        )}
      </div>
      {/* Перше авто й наступні авто замовлення (OrderListCars.tsx, 10.12.2026). */}
      <OrderCardCars info={o.vehicle_info} items={o.items} />
      {!work?.expanded && <div className="space-y-0.5">
        {preview.items.map((item) => (
          <p key={item.id} className="line-clamp-2 break-words text-sm text-gray-700">
            {item.name}{item.sku ? ` · ${item.sku}` : ''} × {item.qty}{item.item_status === 'canceled' ? ' · Скасовано' : ''}
          </p>
        ))}
        <p className="text-sm text-gray-600">Позицій: {preview.total}{preview.remaining > 0 ? ` · ще ${preview.remaining}` : ''}</p>
      </div>}
      {o.comment && <p className="line-clamp-1 text-sm italic text-amber-700">📝 {o.comment}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-gray-50">
        <div className="flex min-w-0 flex-1 basis-28 flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-bold text-gray-900 text-sm">{formatMoney(orderPayable(o))}</span>
          {!work?.expanded && paid > 0 && <span className="text-blue-600">сплачено {formatMoney(paid)}</span>}
          {!work?.expanded && hasDebt && <span className="text-amber-900 font-semibold">{orderBalanceLabel(o.status)} {formatMoney(orderDue(o))}</span>}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {work && <OrderWorkToggle work={work}/>}
          {['lead', 'quoted'].includes(o.status) && !o.items.some((item) => item.is_draft_note) && (
            <Button size="sm" title="Оформити замовлення клієнта" onClick={onQuickOrder}>Оформити</Button>
          )}
          {!work?.expanded && <Button variant="secondary" size="sm" icon={<Copy size={13} />} title="Повторити" onClick={onRepeat} />}
          {!work?.expanded && canDelete && canDeleteDraftOrder(o) && (
            <Button variant="danger-outline" size="sm" icon={<Trash2 size={13} />} title="Видалити замовлення" onClick={onDelete} />
          )}
        </div>
      </div>
    </div>
  )
}
