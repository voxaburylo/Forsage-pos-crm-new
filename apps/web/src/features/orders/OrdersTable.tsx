import { useMemo, useRef, useState } from 'react'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { desktopBridge } from '@/lib/desktopBridge'
import { canRecordOrderContact, type ContactOutcome } from './OrderContactAction'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Search, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { PageNumberInput } from '@/components/ui/PageNumberInput'
import { toast } from '@/components/ui/Toast'
import { orderApi } from './orderApi'
import { startRepeatOrder } from './orderActions'
import { OrderStatusTabs, type OrderStatusTab } from './OrderStatusTabs'
import { orderStageOr } from './orderStage'
import { useOrderWork } from './useOrderWork'
import { arriveAll } from './orderArrival'
import { OrdersDesktopList } from './OrdersDesktopList'
import { OrderPhoneCard } from './OrderPhoneCard'
import { OrderSearchScopeHint, usePageTop } from './OrderListScope'
import { itemsToMarkArrived, itemsToMarkOrdered, markOrdered } from './orderBulkOrdered'
import { STATUS_CONFIG, type BadgeColor, type CustomerOrder } from './ordersPageModel'
import { OrderListDayBar } from './OrderListDayBar'
import { sortGroupsByDay, type OrderListSort } from './orderListDays'
import { stageActions, type OrderStageAction } from './OrderStageMenu'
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
  verifiedSearch?: string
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
  onContactStatus?: (orderId: string, status: ContactOutcome) => Promise<void>
  /** 12.12.2026: порядок і день списку (orderListDays.ts, OrderListDayBar.tsx). */
  sort: OrderListSort
  day: string
  onSort: (sort: OrderListSort) => void
  onDay: (day: string) => void
}

export function OrdersTable({ orders, loading, search, verifiedSearch, setSearch, offset, onPrevPage, onNextPage, onPage, hasMore, onQuickView, onQuickOrder, onDelete, canDelete, statusTab, onStatusTab, onReload, onContactStatus, sort, day, onSort, onDay }: OrdersTableProps) {
  const { open } = useViewNavigation('/orders')
  const connected = useWritesToMainPc()
  // 06.12.2026 (власник: «вибираю пʼять і для всіх натискаю “замовлено постачальнику”»). Вибір живе, доки замовлення
  // є у списку: після пошуку, іншої вкладки чи сторінки зайві галочки відпадають самі.
  const [pickedIds, setPicked] = useState<Set<string>>(new Set())
  const [marking, setMarking] = useState(false)
  const changingStage = useRef(false)
  // 11.12.2026: нова сторінка списку відкривається згори (OrderListScope.tsx).
  const pageTop = usePageTop<HTMLDivElement>(offset, loading, JSON.stringify([statusTab, search, day, sort]))
  const work = useOrderWork(orders,pageTop,JSON.stringify([offset,statusTab,search,day,sort]),marking,()=>void onReload())
  const pickedOrders = useMemo(() => orders.filter(order => pickedIds.has(order.id)), [orders, pickedIds])
  const picked = useMemo(() => new Set(pickedOrders.map(order => order.id)), [pickedOrders])
  const toMark = useMemo(() => itemsToMarkOrdered(pickedOrders), [pickedOrders])
  const toArrive = useMemo(() => itemsToMarkArrived(pickedOrders), [pickedOrders])
  // 12.12.2026 (власник: «прям с бланка заказов сделай активную кнопку “замовлено”, “в роботі” і так далі»): стан у
  // рядку — кнопка з тими самими діями, що й масові, але для одного замовлення, без зайвого «Ви впевнені?».
  async function runStageAction(order: CustomerOrder, action: OrderStageAction) {
    if (marking || work.busy || changingStage.current || !stageActions(order).some(item=>item.action===action)) return
    if ((action==='called' || action==='no_answer') && onContactStatus) return runContactAction(order, action)
    changingStage.current=true
    setMarking(true)
    try {
      if (action==='partial_called' || action==='partial_no_answer') {
        const save = desktopBridge()?.orders?.updateStatus
        if (!connected || !save || !order.updated_at) throw Error('Оновіть з’єднання з головною касою.')
        const outcome = action==='partial_called' ? 'called' : 'no_answer'
        const saved = await save(order.id, action, undefined, order.updated_at)
        if (saved?.id!==order.id || saved.partial_contact!==outcome || saved.status!==order.status)
          throw Error('Каса не підтвердила дзвінок. Оновіть замовлення.')
        toast.success(outcome==='called' ? 'Повідомлено про частину замовлення' : 'Недозвін')
        await onReload()
        return
      }
      // Те саме, що й вибір стану в картці замовлення (orderStatusItems.ts).
      const result = await applyStatusToItems(order, action, {
        updateItemStatus: (orderId, itemId, itemStatus) => orderApi.updateItemStatus(orderId, itemId, itemStatus, { silent: true }),
        bulkArrival: itemIds => arriveAll(order,itemIds),
      })
      if (result?.ok) toast.success(result.message)
      else if (result) toast.error(result.message)
      else if (action!=='ordered' && action!=='arrived') {
        await orderApi.updateStatus(order.id,action,undefined,{silent:true})
      }
      await onReload()
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не вдалося змінити стан замовлення'))
      await onReload()
    } finally { changingStage.current=false; setMarking(false) }
  }
  async function runContactAction(order: CustomerOrder, status: ContactOutcome) {
    if (!connected || !desktopBridge()?.orders?.updateStatus || !onContactStatus ||
        !canRecordOrderContact(order) || marking || work.busy || changingStage.current) return
    changingStage.current = true
    setMarking(true)
    try {
      await onContactStatus(order.id, status)
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося позначити дзвінок')) }
    finally { changingStage.current = false; setMarking(false) }
  }
  async function markPickedArrived() {
    if (marking || work.busy || toArrive.length === 0) return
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
    if (marking || work.busy || toMark.length === 0) return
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
    <div ref={pageTop} className="flex-1 overflow-y-auto min-w-0 bg-white" data-order-list-scroll
      onClickCapture={e=>{if(work.busy && !(e.target as Element).closest('[data-order-work]')){e.preventDefault();e.stopPropagation()}}}>
      <div className="max-w-7xl mx-auto pb-4 md:px-5 box-content">
        <div className="flex flex-col gap-1 px-4 pt-3 pb-1 md:flex-row md:flex-wrap md:items-center md:gap-3 md:px-0 md:pb-3">
            <div className="relative min-w-0 md:flex-1 md:basis-64">
              <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Escape') { setSearch(''); return }
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  e.stopPropagation()
                  if (e.repeat || loading || marking || work.busy || offset || hasMore || orders.length!==1 ||
                    !search.trim() || verifiedSearch!==search.trim() || search!==e.currentTarget.value) return
                  const action = work.control(orders[0])
                  if (!action) onQuickView(orders[0])
                  else if (!action.expanded) {
                    e.currentTarget.blur()
                    action.toggle()
                  }
                  else pageTop.current?.querySelector<HTMLInputElement>('[data-picking-scan]')?.focus()
                }}
                data-order-list-search aria-label="Пошук замовлень за всі дні" disabled={work.busy}
                placeholder="Телефон, VIN, авто, клієнт, №…"
                title="Телефон, VIN, авто, клієнт, номер замовлення, товар або артикул, комірка"
                className="h-11 w-full rounded-xl border border-slate-200 bg-slate-100 pl-10 pr-10 text-base text-slate-950 placeholder:text-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
              />
              {search && (
                <button type="button" onClick={() => setSearch('')}
                  className="absolute right-0 top-0 flex size-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200"
                  aria-label="Очистити пошук" title="Очистити пошук (Esc)">
                  <X size={14} />
                </button>
              )}
            </div>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 md:gap-3">
            {!search.trim() && <OrderStatusTabs value={statusTab} onChange={onStatusTab} className="[&_select]:h-11 md:[&_select]:h-9 [&_select]:border-0 [&_select]:pl-0 [&_select]:pr-3 [&_select]:text-sm [&_select]:font-semibold" />}
            <OrderSearchScopeHint search={search} tab={statusTab} day={day} />
            <OrderListDayBar sort={sort} day={day} onSort={onSort} onDay={onDay} searching={!!search.trim()} />
          </div>
        </div>

        {picked.size > 0 && (
          <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm shadow-sm" data-orders-bulk>
            <span className="font-semibold text-gray-900">Вибрано · {picked.size}</span>
            {!toMark.length && !toArrive.length && <span className="text-slate-600">Немає позицій для замовлення чи приймання</span>}
            <span className="flex-1" />
            <Button size="sm" className="min-h-11 md:min-h-9 !text-sm" variant="secondary" loading={marking} disabled={toMark.length === 0} onClick={() => void markPickedOrdered()} data-orders-bulk-ordered>Замовлено постачальнику{toMark.length > 0 ? ` (${toMark.length})` : ''}</Button>
            <Button size="sm" className="min-h-11 md:min-h-9 !text-sm" variant="secondary" loading={marking} disabled={toArrive.length === 0} onClick={() => void markPickedArrived()} data-orders-bulk-arrived>Приїхало{toArrive.length > 0 ? ` (${toArrive.length})` : ''}</Button>
            <Button size="sm" className="min-h-11 md:min-h-9 !text-sm" variant="ghost" disabled={marking} onClick={() => setPicked(new Set())}>Зняти вибір</Button>
          </div>
        )}

        {work.notice}

        {/* Список на ПК — картками, з галочками для масових дій (OrdersDesktopList.tsx, 06.12.2026). */}
        <OrdersDesktopList orders={work.rows} loading={loading} search={search} picked={picked}
          control={work.control} panel={work.panel} busy={marking || work.busy}
          phone={(o,control)=><OrderPhoneCard key={o.id} order={o} search={search} picked={picked.has(o.id)} canDelete={canDelete}
            work={control} grouped={sortGroupsByDay(sort)} selecting={picked.size>0}
            busy={marking || work.busy} onStageAction={action=>void runStageAction(o,action)}
            onPick={on => setPicked(current => { const next = new Set(current); if (on) next.add(o.id); else next.delete(o.id); return next })}
            onOpen={() => onQuickView(o)} onQuickOrder={() => onQuickOrder(o)} onRepeat={() => startRepeatOrder(o, open)} onDelete={() => onDelete(o)} />}
          onPick={(order, on) => setPicked(current => { const next = new Set(current); if (on) next.add(order.id); else next.delete(order.id); return next })}
          onPickAll={on => setPicked(on ? new Set(orders.map(order => order.id)) : new Set())}
          stageOf={order => orderStageOr(order, STATUS_CONFIG[order.status] ?? { label: order.status, color: 'gray' as BadgeColor })}
          onOpen={onQuickView} onQuickOrder={onQuickOrder} onDelete={onDelete} canDelete={canDelete}
          groupByDay={sortGroupsByDay(sort)} onStageAction={runStageAction}
          footer={<>
          {/* Пагінація замовлень — ховаємо, коли все вміщається на одну сторінку */}
          {(offset > 0 || hasMore) && (
            <div className="flex flex-wrap items-center justify-between rounded-xl border border-gray-200 bg-white px-2 py-3 sm:px-4">
              <span className="hidden text-[13px] text-gray-500 md:block">
                Показано {orders.length} замовлень
              </span>
              <PageNumberInput page={offset / 50 + 1} disabled={loading} onPage={onPage} />
              <div className="flex w-full items-center justify-between gap-2 md:w-auto">
                <Button
                  variant="secondary"
                  size="sm" className="min-h-11 md:min-h-9 !text-sm"
                  disabled={offset === 0}
                  onClick={onPrevPage}
                >
                  <span className="hidden md:inline">Попередня сторінка</span><span className="md:hidden">Назад</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm" className="min-h-11 md:min-h-9 !text-sm"
                  disabled={!hasMore}
                  onClick={onNextPage}
                >
                  <span className="hidden md:inline">Наступна сторінка</span><span className="md:hidden">Далі</span>
                </Button>
              </div>
            </div>
          )}
          </>} />
      </div>
    </div>
  )
}
