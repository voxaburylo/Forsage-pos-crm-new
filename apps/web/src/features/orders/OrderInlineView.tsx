// Вбудований перегляд замовлення в «Замовленнях» (ліди поруч із чатами). Винесено з OrdersPage.tsx 10.12.2026 без змін,
// крім рядка наступних авто: тепер лише авто з позиціями (правило власника 26.11 про великі файли).
import { AlertCircle, Copy, ExternalLink, FilePen, MessageSquare } from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import { Card, Badge, Button } from '@/components/ui'
import { desktopBridge } from '@/lib/desktopBridge'
import { SupplierArrivalToggle } from '@/features/inventory/SupplierArrivalToggle'
import { hasArrivalSwitch, useOrderArrival } from './orderArrival'
import { formatMoney, formatDate } from '@/lib/utils'
import { canUseOrderCash } from './orderUx'
import { OrderLanBadge } from './OrderLanNotice'
import { isTerminalOrderStatus } from './orderStatus'
import { formatOrderNo } from './orderActions'
import { HandOverOrderButton } from './HandOverOrderButton'
import { ManagerOrderPayment } from './ManagerOrderPayment'
import { isDraftOrder as isDraft } from './orderQueues'
import { allItemsReadyToIssue } from './orderWorkflow'
import { OrderListExtraCars } from './OrderListCars'
import { orderDue, orderPaidAmount, orderPayable } from './orderMoney'
import { ITEM_STATUS_ACTIONS, ITEM_STATUS_CONFIG, SOURCE_CONFIG, STATUS_CONFIG, type BadgeColor, type CustomerOrder } from './ordersPageModel'

export function OrderInlineView({
  order, now, onOpenFull, onEditDraft, onOpenChat,
  onChangeStatus, onItemStatus, onPay, onHandedOver, onCancel, onRepeat,
}: {
  order: CustomerOrder
  now: Date
  onOpenFull: () => void
  onEditDraft: () => void
  onOpenChat: (chatId: string) => void
  onChangeStatus: (status: string) => void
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
  // 07.12.2026: зі знижкою, одне правило з касою (orderMoney.ts).
  const totalPaid = orderPaidAmount(order)
  const remaining = orderDue(order)
  // 30.11.2026 (пакет А): товар зі складу з бронню готовий до видачі так само, як прибулий.
  const allArrived = allItemsReadyToIssue(order)
  const allHanded = order.items.every((i) => ['handed', 'canceled', 'returned'].includes(i.item_status))
  const terminal = isTerminalOrderStatus(order.status)
  const canUseCash = useAuthStore((state) => canUseOrderCash(state.session?.user.app_metadata?.role)) && !!desktopBridge()?.orders && !desktopBridge()?.orders?.addPayment
  const canComplete = !order.lan_sync && allArrived && !allHanded && !terminal
  const canCancel = !terminal
  const overdue = order.pickup_deadline_at && new Date(order.pickup_deadline_at) < now
  const coreDepositTotal = order.items
    .filter((i) => i.item_status !== 'canceled')
    .reduce((s, i) => s + (i.core_deposit_amount ?? 0) * i.qty, 0)
  const allItemsCanceled = order.items.length > 0 && order.items.every((i) => i.item_status === 'canceled')

  return (
    <div className="flex-1 overflow-y-auto p-3 md:p-6 pb-safe">
      <div className="max-w-3xl mx-auto space-y-4">

        {/* шапка */}
        <Card>
          <OrderLanBadge order={order} />
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-sm font-bold text-gray-800">{formatOrderNo(order)}</span>
                <Badge color={conf.color}>{conf.label}</Badge>
                <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-500">
                  {srcConf.icon}&nbsp;{srcConf.label}
                </span>
                {overdue && (
                  <span className="text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded-full font-bold">
                    ⚠️ Прострочено
                  </span>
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
                <p className="text-xs text-gray-500">
                  🚗 {[order.vehicle_info.make, order.vehicle_info.model, order.vehicle_info.year].filter(Boolean).join(' ')}
                  {order.vehicle_info.vin && <span className="ml-1 font-mono text-gray-400">{order.vehicle_info.vin}</span>}
                </p>
              )}
              <OrderListExtraCars info={order.vehicle_info} items={order.items} />
              {order.comment && <p className="text-xs text-gray-500 italic">{order.comment}</p>}
            </div>
            <div className="text-right shrink-0 space-y-1">
              <div className="text-2xl font-bold text-gray-900">{formatMoney(orderPayable(order))}</div>
              {orderPayable(order) < order.total_amount && <div className="text-xs text-gray-500">знижка −{formatMoney(order.total_amount - orderPayable(order))}</div>}
              {coreDepositTotal > 0 && (
                <div className="text-xs text-yellow-600 font-medium">у т.ч. застава: {formatMoney(coreDepositTotal)}</div>
              )}
              {totalPaid > 0 && <div className="text-sm font-medium text-green-700">Сплачено: {formatMoney(totalPaid)}</div>}
              {remaining > 0 && !terminal && !allHanded && <div className="text-base font-semibold text-orange-700">Залишок: {formatMoney(remaining)}</div>}
            </div>
          </div>
          {allItemsCanceled && canCancel && (
            <div className="mt-3 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 text-sm text-red-700 font-medium flex flex-wrap items-center justify-between gap-2">
              <span>⚠️ Всі позиції скасовані — скасуйте замовлення або додайте нові позиції через редагування.</span>
              <Button size="sm" onClick={onCancel} className="bg-red-600 hover:bg-red-700 text-white shrink-0">
                ❌ Скасувати замовлення
              </Button>
            </div>
          )}
          <ManagerOrderPayment order={order} onChanged={onHandedOver}>
            {!order.lan_sync && !draft && !terminal && <HandOverOrderButton order={order} onDone={onHandedOver} secondary={canUseCash && canComplete} />}
          </ManagerOrderPayment>
        </Card>

        {/* кнопки дій */}
        <div className="flex gap-2 flex-wrap">
          {draft ? (
            <Button icon={<FilePen size={14} />} onClick={onEditDraft}>Редагувати чернетку</Button>
          ) : canUseCash && canComplete && (
            <Button onClick={onPay} className="bg-green-600 hover:bg-green-700 text-white">{remaining > 0 ? '💰 Оплата / видача в касі' : '📦 Видати товар'}</Button>
          )}
          {order.status === 'arrived' && (
            <>
              <Button size="sm" variant="secondary" onClick={() => onChangeStatus('called')}>📞 Подзвонив</Button>
              <Button size="sm" variant="secondary" onClick={() => onChangeStatus('no_answer')}>❌ Не відповів</Button>
            </>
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
          {canCancel && (
            <Button size="sm" variant="secondary" onClick={onCancel} className="text-red-500 hover:text-red-600">
              ❌ Скасувати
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
                    action.status==='canceled' || (!toggleArrival && item.source_type==='supplier' && item.item_type!=='service'))
                const itemConf = ITEM_STATUS_CONFIG[item.item_status]
                return (
                  <div key={item.id} className="flex flex-col sm:flex-row sm:items-center justify-between bg-gray-50 rounded-lg px-3 py-2 text-sm gap-1.5">
                    <div className="flex-1 min-w-0">
                      <span className="font-medium text-gray-800">{item.name}</span>
                      {item.sku && <span className="text-gray-400 text-xs ml-1.5 font-mono">{item.sku}</span>}
                      {toggleArrival ? <SupplierArrivalToggle item={item} disabled={arrival.busy}
                        onChange={status=>void arrival.change(order,item,status,onHandedOver)} /> :
                      <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${itemConf?.cls ?? 'bg-gray-100 text-gray-600'}`}>
                        {itemConf?.label ?? item.item_status}
                      </span>}
                    </div>
                    <div className="flex items-center gap-1.5 md:gap-2 shrink-0 ml-0 sm:ml-2 flex-wrap">
                      <span className="text-gray-600 text-xs whitespace-nowrap">
                        {item.qty} × {formatMoney(item.sell_price)}
                        {(item.core_deposit_amount ?? 0) > 0 && item.item_status !== 'canceled' && (
                          <span className="text-yellow-600"> +{formatMoney((item.core_deposit_amount ?? 0) * item.qty)} застава</span>
                        )}
                      </span>
                      {actions?.map((a) => (
                        <button key={a.status} onClick={() => onItemStatus(item.id, a.status)}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-gray-200 hover:bg-gray-100 transition-colors">
                          {a.icon} <span className="hidden sm:inline">{a.label}</span>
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
