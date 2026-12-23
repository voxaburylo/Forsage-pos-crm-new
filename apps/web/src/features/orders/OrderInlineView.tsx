// Вбудований перегляд замовлення в «Замовленнях» (ліди поруч із чатами). Винесено з OrdersPage.tsx 10.12.2026 без змін,
// крім рядка наступних авто: тепер лише авто з позиціями (правило власника 26.11 про великі файли).
import { CopyValue } from '@/components/CopyValue'
import { AlertCircle, Copy, ExternalLink, FilePen, MessageSquare } from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import { Card, Badge, Button } from '@/components/ui'
import { desktopBridge } from '@/lib/desktopBridge'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { SupplierArrivalToggle } from '@/features/inventory/SupplierArrivalToggle'
import { hasArrivalSwitch, useOrderArrival } from './orderArrival'
import { formatMoney, formatDate } from '@/lib/utils'
import { canUseOrderCash } from './orderUx'
import { OrderLanBadge } from './OrderLanNotice'
import { isTerminalOrderStatus } from './orderStatus'
import { formatOrderNo } from './orderActions'
import { HandOverOrderButton } from './HandOverOrderButton'
import { ManagerOrderPayment } from './ManagerOrderPayment'
import { canRecordOrderContact, OrderContactAction } from './OrderContactAction'
import { isDraftOrder as isDraft } from './orderQueues'
import { allItemsReadyToIssue } from './orderWorkflow'
import { useLineCancellation } from './OrderLineCancellation'
import { OrderListExtraCars } from './OrderListCars'
import { orderDue, orderPaidAmount, orderPayable } from './orderMoney'
import { ITEM_STATUS_ACTIONS, ITEM_STATUS_CONFIG, SOURCE_CONFIG, STATUS_CONFIG, type BadgeColor, type CustomerOrder } from './ordersPageModel'

export function OrderInlineView({
  order, now, onOpenFull, onEditDraft, onOpenChat,
  onChangeStatus, contactDisabled = false, onItemStatus, onPay, onHandedOver, onCancel, onRepeat,
}: {
  order: CustomerOrder
  now: Date
  onOpenFull: () => void
  onEditDraft: () => void
  onOpenChat: (chatId: string) => void
  onChangeStatus: (status: string) => void
  contactDisabled?: boolean
  onItemStatus: (itemId: string, status: string) => void
  onPay: () => void
  onHandedOver: () => void
  onCancel: () => void
  onRepeat: () => void
}) {
  const conf = STATUS_CONFIG[order.status] ?? { label: order.status, color: 'gray' as BadgeColor }
  const srcConf = SOURCE_CONFIG[order.source] ?? { label: order.source, icon: <AlertCircle size={10} /> }
  const draft = isDraft(order)
  const arrival = useOrderArrival()
  const cancellation=useLineCancellation(order,onHandedOver)
  const canRecordContact = useWritesToMainPc() && !!desktopBridge()?.orders?.updateStatus && canRecordOrderContact(order)
  // 07.12.2026: зі знижкою, одне правило з касою (orderMoney.ts).
  const totalPaid = orderPaidAmount(order)
  const remaining = orderDue(order)
  // 30.11.2026 (пакет А): товар зі складу з бронню готовий до видачі так само, як прибулий.
  const allArrived = allItemsReadyToIssue(order)
  const allHanded = order.items.every((i) => ['handed', 'canceled', 'returned'].includes(i.item_status))
  const terminal = isTerminalOrderStatus(order.status)
  const canUseCash = useAuthStore((state) => canUseOrderCash(state.session?.user.app_metadata?.role)) && !!desktopBridge()?.orders && !desktopBridge()?.orders?.addPayment
  const canComplete = !order.lan_sync && allArrived && !allHanded && !terminal && !draft
  const canCancel = !order.lan_sync && !terminal
  const overdue = order.pickup_deadline_at && new Date(order.pickup_deadline_at) < now
  const coreDepositTotal = order.items
    .filter((i) => i.item_status !== 'canceled')
    .reduce((s, i) => s + (i.core_deposit_amount ?? 0) * i.qty, 0)
  const allItemsCanceled = order.items.length > 0 && order.items.every((i) => i.item_status === 'canceled')

  return (
    <div className="flex-1 overflow-y-auto p-3 md:p-6 pb-safe">
      {cancellation.dialog}
      <div className="max-w-3xl mx-auto space-y-4">

        {/* шапка */}
        <Card>
          <OrderLanBadge order={order} />
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-sm font-bold text-gray-800">{formatOrderNo(order)}</span>
                {canRecordContact ? <OrderContactAction order={order} onChange={onChangeStatus}
                  disabled={contactDisabled || arrival.busy} pendingLabel={conf.label + ' · Дзвінок'} />
                  : <Badge color={conf.color}>{conf.label}</Badge>}
                <span className="inline-flex items-center gap-1 text-xs text-gray-600">
                  {srcConf.icon}&nbsp;{srcConf.label}
                </span>
                {overdue && (
                  <span className="text-sm font-medium text-red-800">Прострочено</span>
                )}
                <span className="text-xs text-gray-400">{formatDate(order.created_at)}</span>
              </div>
              <div className="text-sm text-gray-700">
                {order.customer ? (
                  <span className="font-medium">{order.customer.full_name ?? order.customer.phone}</span>
                ) : (
                  <span className="text-gray-400">Клієнт не вказаний</span>
                )}
              </div>
              {order.vehicle_info && (
                <p className="text-sm text-gray-600">
                  {[order.vehicle_info.make, order.vehicle_info.model, order.vehicle_info.year].filter(Boolean).join(' ')}
                  {order.vehicle_info.vin && <span className="ml-1 break-all font-mono text-gray-600">{order.vehicle_info.vin}</span>}
                </p>
              )}
              <OrderListExtraCars info={order.vehicle_info} items={order.items} />
              {order.comment && <p className="break-words text-sm text-gray-600">{order.comment}</p>}
            </div>
            <div className="space-y-1 border-t border-gray-100 pt-3 text-right tabular-nums sm:max-w-[48%] sm:shrink-0 sm:border-0 sm:pt-0">
              <div className="text-base font-semibold text-gray-900">{formatMoney(orderPayable(order))}</div>
              {orderPayable(order) < order.total_amount && <div className="text-xs text-gray-500">знижка −{formatMoney(order.total_amount - orderPayable(order))}</div>}
              {coreDepositTotal > 0 && (
                <div className="text-sm text-slate-600">у т.ч. застава: {formatMoney(coreDepositTotal)}</div>
              )}
              {totalPaid > 0 && <div className="text-sm font-medium text-emerald-800">Сплачено: {formatMoney(totalPaid)}</div>}
              {remaining > 0 && totalPaid > 0 && !terminal && !allHanded && <div className="text-base font-semibold text-slate-900">Залишок: {formatMoney(remaining)}</div>}
            </div>
          </div>
          {allItemsCanceled && canCancel && (
            <div className="mt-3 border-t border-slate-200 pt-3 text-sm text-slate-700 flex flex-wrap items-center justify-between gap-2">
              <span>Усі позиції скасовані. Скасуйте замовлення або додайте нові позиції.</span>
              <Button onClick={onCancel} className="min-h-11 border border-slate-200 bg-white text-red-800 hover:bg-slate-50 md:min-h-9 md:py-1.5">
                Скасувати замовлення
              </Button>
            </div>
          )}
          <ManagerOrderPayment order={order} onChanged={onHandedOver}>
            {!order.lan_sync && !draft && !terminal && <HandOverOrderButton order={order} onDone={onHandedOver} secondary={canUseCash && canComplete} />}
          </ManagerOrderPayment>
        </Card>

        {/* кнопки дій */}
        <div className="flex gap-2 flex-wrap [&>button]:min-h-11 [&>button]:text-sm md:[&>button]:min-h-9 md:[&>button]:py-1.5">
          {draft ? (
            <Button variant="secondary" icon={<FilePen size={14} />} onClick={onEditDraft}>Редагувати чернетку</Button>
          ) : canUseCash && canComplete && (
            <Button onClick={onPay}>{remaining > 0 ? 'Оплата / видача в касі' : 'Видати товар'}</Button>
          )}
          {order.chat_id && (
            <Button size="sm" variant="secondary" icon={<MessageSquare size={14} />} onClick={() => onOpenChat(order.chat_id!)}>
              Чат
            </Button>
          )}
          <Button size="sm" variant="secondary" icon={<ExternalLink size={14} />} onClick={onOpenFull}>
            Відкрити повністю
          </Button>
          {!draft && order.items.length > 0 && (
            <Button size="sm" variant="secondary" icon={<Copy size={14} />} onClick={onRepeat}>
              Повторити
            </Button>
          )}
          {canCancel && !allItemsCanceled && (
            <Button size="sm" variant="secondary" onClick={onCancel} className="text-red-800 hover:text-red-900">
              Скасувати
            </Button>
          )}
        </div>

        {/* позиції */}
        <Card>
          <h3 className="font-semibold text-gray-800 mb-3 text-sm">Позиції замовлення</h3>
          {order.items.length === 0 ? (
            <p className="text-sm text-gray-400">Позиції відсутні</p>
          ) : (
            <div className="space-y-1.5">
              {order.items.map((item) => {
                const toggleArrival = !!desktopBridge()?.orders?.get && hasArrivalSwitch(order,item)
                const actions = draft || terminal || order.lan_sync || item.item_status === 'arrived' ? [] :
                  (ITEM_STATUS_ACTIONS[item.item_status] ?? []).filter(action =>
                    action.status==='canceled' || (!item.partial_received_qty && !toggleArrival && item.source_type==='supplier' && item.item_type!=='service'))
                const itemConf = ITEM_STATUS_CONFIG[item.item_status]
                return (
                  <div key={item.id} className="flex flex-col sm:flex-row sm:items-center justify-between bg-gray-50 rounded-lg px-3 py-2 text-sm gap-1.5">
                    <div className="flex-1 min-w-0">
                      <span className="break-words font-medium text-gray-800">{item.name}</span>
                      {item.sku && !item.name.includes(item.sku) && <CopyValue value={item.sku} label="Артикул" className="-my-2 ml-1.5 break-all font-mono text-gray-600" />}
                      {item.partial_received_qty ? <span>Приїхало {item.partial_received_qty} з {item.qty} шт.</span> : toggleArrival ? <SupplierArrivalToggle item={item} disabled={arrival.busy}
                        onChange={status=>void arrival.change(order,item,status,onHandedOver)} /> :
                      <span className={`ml-2 text-xs px-1.5 py-0.5 rounded-full font-medium ${itemConf?.cls ?? 'bg-gray-100 text-gray-600'}`}>
                        {itemConf?.label ?? item.item_status}
                      </span>}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5 sm:max-w-[55%]">
                      <span className="w-full text-right text-base font-semibold tabular-nums text-gray-900">
                        {item.qty} × {formatMoney(item.sell_price)}
                        {(item.core_deposit_amount ?? 0) > 0 && item.item_status !== 'canceled' && (
                          <span className="text-sm font-normal text-gray-600"> +{formatMoney((item.core_deposit_amount ?? 0) * item.qty)} застава</span>
                        )}
                      </span>
                      {actions?.map((a) => (
                        <button key={a.status} onClick={() => a.status==='canceled'?cancellation.ask(item.id):onItemStatus(item.id, a.status)}
                          className="min-h-11 rounded-lg bg-white px-2 py-1.5 text-sm font-medium text-slate-700 border border-gray-200 hover:bg-gray-100 md:min-h-9">
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
