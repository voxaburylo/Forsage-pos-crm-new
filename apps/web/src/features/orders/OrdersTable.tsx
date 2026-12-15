import { useMemo, useState } from 'react'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { PageNumberInput } from '@/components/ui/PageNumberInput'
import { toast } from '@/components/ui/Toast'
import { orderApi } from './orderApi'
import { startRepeatOrder } from './orderActions'
import { OrderStatusTabs, type OrderStatusTab } from './OrderStatusTabs'
import { orderStageOr } from './orderStage'
import { LoadingCards } from './OrderLoadingCards'
import { OrdersDesktopList } from './OrdersDesktopList'
import { OrderPhoneCard } from './OrderPhoneCard'
import { OrderSearchScopeHint, usePageTop } from './OrderListScope'
import { itemsToMarkArrived, itemsToMarkOrdered, markOrdered } from './orderBulkOrdered'
import { STATUS_CONFIG, type BadgeColor, type CustomerOrder } from './ordersPageModel'
import { OrderListDayBar } from './OrderListDayBar'
import { OrderDayHeader } from './OrderDayHeader'
import { groupOrdersByDay, sortGroupsByDay, type OrderListSort } from './orderListDays'
import type { OrderStageAction } from './OrderStageMenu'
import { applyStatusToItems } from './orderStatusItems'

/**
 * Список замовлень (таблиця на ПК і картки на телефоні) з пошуком, вкладками й масовими діями.
 * Винесено з OrdersPage.tsx 12.12.2026 — правило власника про великі файли: правка «замовлення по днях» зачепила
 * саме цей шматок.
 */
type Tab = OrderStatusTab | 'bots'

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

export interface OrdersTableProps {
  orders: CustomerOrder[]
  loading: boolean
  search: string
  setSearch: (s: string) => void
  offset: number
  onPrevPage: () => void
  onNextPage: () => void
  onPage: (page: number) => void
  hasMore: boolean
  onQuickView: (o: CustomerOrder) => void
  onQuickOrder: (o: CustomerOrder) => void
  onDelete: (o: CustomerOrder) => void
  canDelete: boolean
  statusTab: Tab
  onStatusTab: (t: Tab) => void
  /** Після масової дії — перечитати список. */
  onReload: () => Promise<void> | void
  /** 12.12.2026: порядок і день списку (orderListDays.ts, OrderListDayBar.tsx). */
  sort: OrderListSort
  day: string
  onSort: (sort: OrderListSort) => void
  onDay: (day: string) => void
}

export function OrdersTable({ orders, loading, search, setSearch, offset, onPrevPage, onNextPage, onPage, hasMore, onQuickView, onQuickOrder, onDelete, canDelete, statusTab, onStatusTab, onReload, sort, day, onSort, onDay }: OrdersTableProps) {
  const { open } = useViewNavigation('/orders')
  // 06.12.2026 (власник: «вибираю пʼять і для всіх натискаю “замовлено постачальнику”»). Вибір живе, доки замовлення
  // є у списку: після пошуку, іншої вкладки чи сторінки зайві галочки відпадають самі.
  const [pickedIds, setPicked] = useState<Set<string>>(new Set())
  const [marking, setMarking] = useState(false)
  // 11.12.2026: нова сторінка списку відкривається згори (OrderListScope.tsx).
  const pageTop = usePageTop<HTMLDivElement>(offset, loading, JSON.stringify([statusTab, search, day, sort]))
  const pickedOrders = useMemo(() => orders.filter(order => pickedIds.has(order.id)), [orders, pickedIds])
  const picked = useMemo(() => new Set(pickedOrders.map(order => order.id)), [pickedOrders])
  const toMark = useMemo(() => itemsToMarkOrdered(pickedOrders), [pickedOrders])
  const toArrive = useMemo(() => itemsToMarkArrived(pickedOrders), [pickedOrders])
  // 12.12.2026 (власник: «прям с бланка заказов сделай активную кнопку “замовлено”, “в роботі” і так далі»): стан у
  // рядку — кнопка з тими самими діями, що й масові, але для одного замовлення, без зайвого «Ви впевнені?».
  async function runStageAction(order: CustomerOrder, action: OrderStageAction) {
    if (marking) return
    setMarking(true)
    try {
      // Те саме, що й вибір стану в картці замовлення (orderStatusItems.ts).
      const result = await applyStatusToItems(order, action, {
        updateItemStatus: (orderId, itemId, itemStatus) => orderApi.updateItemStatus(orderId, itemId, itemStatus, { silent: true }),
        bulkArrival: itemIds => orderApi.bulkArrival(itemIds, { silent: true }),
      })
      if (result?.ok) toast.success(result.message)
      else if (result) toast.error(result.message)
      await onReload()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося змінити стан замовлення')) } finally { setMarking(false) }
  }
  async function markPickedArrived() {
    if (marking || toArrive.length === 0) return
    const ordersCount = new Set(toArrive.map(target => target.orderId)).size
    if (!window.confirm(`Відмітити «приїхало» ${toArrive.length} поз. у ${ordersCount} замовл.?`)) return
    setMarking(true)
    try {
      await orderApi.bulkArrival(toArrive.map(target => target.itemId), { silent: true })
      toast.success(`Приїхало: ${toArrive.length} поз. у ${ordersCount} замовл.`)
      setPicked(new Set())
      await onReload()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося відмітити «приїхало»')) } finally { setMarking(false) }
  }
  async function markPickedOrdered() {
    if (marking || toMark.length === 0) return
    const ordersCount = new Set(toMark.map(target => target.orderId)).size
    if (!window.confirm(`Відмітити «замовлено постачальнику» ${toMark.length} поз. у ${ordersCount} замовл.?`)) return
    setMarking(true)
    try {
      const result = await markOrdered(toMark, (orderId, itemId) => orderApi.updateItemStatus(orderId, itemId, 'ordered', { silent: true }))
      if (result.failed) toast.error(`Відмічено ${result.updated}, не вдалося ${result.failed} — спробуйте ще раз`)
      else toast.success(`Замовлено постачальнику: ${result.updated} поз. у ${ordersCount} замовл.`)
      setPicked(new Set())
      await onReload()
    } finally { setMarking(false) }
  }

  return (
    <div ref={pageTop} className="flex-1 p-4 md:p-6 overflow-y-auto bg-gray-50/50" data-order-list-scroll>
      <div className="max-w-7xl mx-auto space-y-4">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <h2 className="text-lg md:text-xl font-bold text-gray-900">База замовлень</h2>
          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="relative flex-1 md:w-85">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setSearch('') }}
                placeholder="Пошук: № замовлення, клієнт, телефон, авто…"
                className={`w-full bg-white border border-gray-200 rounded-lg pl-9 ${search ? 'pr-9' : 'pr-4'} py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400`}
              />
              {search && (
                <button type="button" onClick={() => setSearch('')}
                  className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                  aria-label="Очистити пошук" title="Очистити пошук (Esc)">
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Фільтр за статусом — доступний прямо у списку (раніше був лише в інбоксі чатів) */}
        {/* 12.12.2026: поруч — порядок («Нові зверху»…) і день (OrderListDayBar.tsx). */}
        <div className="-mt-2 flex flex-wrap items-center gap-2">
          <OrderStatusTabs value={statusTab} onChange={onStatusTab} />
          <OrderListDayBar sort={sort} day={day} onSort={onSort} onDay={onDay} />
        </div>
        {/* 11.12.2026: пошук діє лише в поточній вкладці — кажемо про це й даємо шукати в усіх активних. */}
        <OrderSearchScopeHint search={search} tab={statusTab} onAll={() => onStatusTab('all')} />

        {picked.size > 0 && (
          <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-yellow-300 bg-yellow-50 px-3 py-2 text-sm shadow-md" data-orders-bulk>
            <span className="font-semibold text-gray-900">Вибрано замовлень: {picked.size}</span>
            <span className="text-gray-600">{toMark.length || toArrive.length ? '· ' + [toMark.length ? `замовити: ${toMark.length} поз.` : '', toArrive.length ? `чекаємо: ${toArrive.length} поз.` : ''].filter(Boolean).join(' · ') : '· у вибраних нічого замовляти чи приймати'}</span>
            <span className="flex-1" />
            <Button size="sm" loading={marking} disabled={toMark.length === 0} onClick={() => void markPickedOrdered()} data-orders-bulk-ordered>Замовлено постачальнику{toMark.length > 0 ? ` (${toMark.length})` : ''}</Button>
            <Button size="sm" variant="secondary" loading={marking} disabled={toArrive.length === 0} onClick={() => void markPickedArrived()} data-orders-bulk-arrived>Приїхало{toArrive.length > 0 ? ` (${toArrive.length})` : ''}</Button>
            <Button size="sm" variant="ghost" disabled={marking} onClick={() => setPicked(new Set())}>Зняти вибір</Button>
          </div>
        )}

        {/* Mobile card layout (ORD-12) */}
        <div className="md:hidden space-y-3">
          {loading && orders.length === 0 ? (
            <LoadingCards count={2} />
          ) : orders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-8 text-center">
              <p className="text-gray-500 text-sm font-medium">{search ? 'Нічого не знайдено' : 'Тут поки порожньо'}</p>
              <p className="text-gray-400 text-xs mt-1">{search ? 'Спробуйте інший запит — №, ім’я, телефон чи авто' : 'Створіть перше замовлення, щоб воно з’явилося тут'}</p>
            </div>
          ) : (sortGroupsByDay(sort) ? groupOrdersByDay(orders) : [{ day: '', orders }]).map(group => (
            // 12.12.2026: на телефоні теж заголовок дня над його замовленнями (коли список іде за днем створення).
            <div key={group.day || 'all'} className="space-y-3">
              {group.day && <OrderDayHeader day={group.day} count={group.orders.length} />}
              {group.orders.map((o: CustomerOrder) => (
                // 11.12.2026: картка замовлення на телефоні — окремим файлом і щільніша (OrderPhoneCard.tsx).
                <OrderPhoneCard key={o.id} order={o} search={search} picked={picked.has(o.id)} canDelete={canDelete}
                  onPick={on => setPicked(current => { const next = new Set(current); if (on) next.add(o.id); else next.delete(o.id); return next })}
                  onOpen={() => onQuickView(o)} onQuickOrder={() => onQuickOrder(o)} onRepeat={() => startRepeatOrder(o, open)} onDelete={() => onDelete(o)} />
              ))}
            </div>
          ))}
          {(offset > 0 || hasMore) && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button variant="secondary" size="sm" disabled={offset === 0} onClick={onPrevPage} className="flex-1">← Назад</Button>
              <PageNumberInput page={offset / 50 + 1} disabled={loading} onPage={onPage} />
              <Button variant="secondary" size="sm" disabled={!hasMore} onClick={onNextPage} className="flex-1">Далі →</Button>
            </div>
          )}
        </div>

        {/* Список на ПК — картками, з галочками для масових дій (OrdersDesktopList.tsx, 06.12.2026). */}
        <OrdersDesktopList orders={orders} loading={loading} search={search} picked={picked}
          onPick={(order, on) => setPicked(current => { const next = new Set(current); if (on) next.add(order.id); else next.delete(order.id); return next })}
          onPickAll={on => setPicked(on ? new Set(orders.map(order => order.id)) : new Set())}
          stageOf={order => orderStageOr(order, STATUS_CONFIG[order.status] ?? { label: order.status, color: 'gray' as BadgeColor })}
          onOpen={onQuickView} onQuickOrder={onQuickOrder} onDelete={onDelete} canDelete={canDelete}
          groupByDay={sortGroupsByDay(sort)} onStageAction={runStageAction}
          footer={<>
          {/* Пагінація замовлень — ховаємо, коли все вміщається на одну сторінку */}
          {(offset > 0 || hasMore) && (
            <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3">
              <span className="text-xs text-gray-500">
                Показано {orders.length} замовлень
              </span>
              <PageNumberInput page={offset / 50 + 1} disabled={loading} onPage={onPage} />
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={offset === 0}
                  onClick={onPrevPage}
                >
                  Попередня сторінка
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!hasMore}
                  onClick={onNextPage}
                >
                  Наступна сторінка
                </Button>
              </div>
            </div>
          )}
          </>} />
      </div>
    </div>
  )
}
