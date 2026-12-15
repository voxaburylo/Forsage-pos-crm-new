import { useState, type ReactNode } from 'react'
import { Car, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatDate, formatDateTime, formatMoney } from '@/lib/utils'
import { formatOrderNo } from './orderActions'
import { isQuickDraft, readDraftContact } from './draftAge'
import { customerName } from './customerLabel'
import { orderItemPreview } from './orderConvenience'
import { orderBalanceLabel, orderHasDebt } from './orderListDebt'
import { orderDue, orderPaidAmount, orderPayable } from './orderMoney'
import { isDraftOrder } from './orderQueues'
import { canDeleteDraftOrder } from './orderStatus'
import { OrderLanBadge } from './OrderLanNotice'
import { OrderListExtraCars } from './OrderListCars'
import { OrderDayHeader } from './OrderDayHeader'
import { OrderStageMenu, stageActions, type OrderStageAction } from './OrderStageMenu'
import { groupOrdersByDay } from './orderListDays'
import { OrderArrivalAction, OrderWorkToggle } from './OrderWorkToggle'
import type { WorkControl } from './orderWorkState'

/** Рядок списку і розгорнута збірка мають залишатися разом при оновленні. */
type StageColor = 'green' | 'orange' | 'red' | 'blue' | 'gray' | 'yellow'
export interface ListOrder {
  lan_sync?: { state: 'pending' | 'blocked' | 'cached'; message: string }
  id: string; order_number: number | null; kp_number: string | null; status: string; source: string
  prepayment: number; total_amount: number; total_paid: number; discount_amount?: number | null; comment: string | null; created_at: string
  vehicle_info: { make?: string; model?: string; year?: number; vin?: string } | null
  customer: { id: string; phone: string; full_name: string | null } | null
  items: Array<{ id: string; name: string; sku: string | null; qty: number; item_status: string; is_draft_note?: boolean }>
}

/** 11.12.2026 (скарга власника «багато дрібних деталей», «Так, усі 9»): «Магазин», «Мобільний», «Телефон» більше не
 * показуємо — це звичайні замовлення; позначка лишилась лише там, де вона щось каже: замовлення прийшло ззовні. */
const SOURCE_BADGE: Record<string, string> = { site: 'Сайт', telegram_bot: 'Telegram' }
const STAGE_BADGE: Record<StageColor, string> = {
  green: 'bg-green-50 text-green-700', red: 'bg-red-50 text-red-700', yellow: 'bg-yellow-50 text-yellow-800',
  orange: 'bg-orange-50 text-orange-700', blue: 'bg-blue-50 text-slate-700', gray: 'bg-gray-100 text-gray-700',
}
/** Одна сітка для шапки й рядків: галочка · замовлення · клієнт і авто · запчастини (уся вільна ширина) · сума · стан і дії. */
// Остання колонка — сталої ширини, а не «за вмістом»: кожна картка — своя сітка, і з «auto» колонки не збігались би між рядками.
// 07.12.2026 (перевірка власника, ноутбук ~1024): шість колонок не вміщались — стан і «Відкрити» йшли за правий край,
// назви різались до «Комплект зч…». Тепер шість колонок — лише на широкому екрані (xl); вужче картка в три колонки:
// зліва галочка, посередині номер → клієнт і авто → запчастини, справа сума, стан і кнопки.
const WIDE = 'xl:grid-cols-[1.75rem_7.5rem_minmax(9rem,1fr)_minmax(11rem,2fr)_10.5rem_15.5rem] xl:gap-x-4 xl:gap-y-0'
const GRID = 'grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 ' + WIDE
const AT = {
  order: 'col-start-2 row-start-1 xl:col-start-auto xl:row-start-auto',
  client: 'col-start-2 row-start-2 xl:col-start-auto xl:row-start-auto',
  parts: 'col-start-2 row-start-3 xl:col-start-auto xl:row-start-auto',
  sum: 'col-start-3 row-start-1 text-right xl:col-start-auto xl:row-start-auto',
  actions: 'col-start-3 row-start-2 row-span-2 xl:col-start-auto xl:row-start-auto xl:row-span-1',
}

// 12.12.2026: «скопійовано» — лише коли буфер справді прийняв текст; заборонений буфер — повідомлення, а не тиша.
const copy = (text: string, done: string) => {
  if (!navigator.clipboard) return toast.error('Буфер обміну недоступний — скопіюйте вручну')
  navigator.clipboard.writeText(text).then(() => toast.success(done), () => toast.error('Не вдалося скопіювати — виділіть і скопіюйте вручну'))
}

export function OrdersDesktopList<T extends ListOrder>({ orders, loading, search, picked, onPick, onPickAll, stageOf, onOpen, onQuickOrder, onDelete, canDelete, footer, groupByDay = false, onStageAction, contact, phone, control, panel }: {
  phone?: (order:T, work?:WorkControl)=>ReactNode
  control?: (order:T)=>WorkControl|undefined
  panel?: (order:T)=>ReactNode
  contact?: (order:T, work?:WorkControl)=>ReactNode
  orders: T[]; loading: boolean; search: string
  picked: ReadonlySet<string>; onPick: (order: T, on: boolean) => void; onPickAll: (on: boolean) => void
  stageOf: (order: T) => { label: string; color: string; hint?: string }
  // 11.12.2026 («Так, усі 9»): у рядку немає «Відкрити» (рядок відкривається кліком будь-де) і «Повторити» (воно в картці → «Дії»).
  onOpen: (order: T) => void; onQuickOrder: (order: T) => void; onDelete: (order: T) => void
  canDelete: boolean; footer?: ReactNode
  /** 12.12.2026: заголовок кожного дня (список іде за днем створення) і стан-кнопка з діями (OrderStageMenu.tsx). */
  groupByDay?: boolean; onStageAction?: (order: T, action: OrderStageAction) => void
}) {
  const [moreItems,setMoreItems] = useState('')
  const allPicked = orders.length > 0 && orders.every(order => picked.has(order.id))
  return (
    <div className={phone ? 'min-w-0' : 'hidden overflow-x-auto md:block'} data-orders-list>
      <div className="min-w-0">
        <div className={`${GRID} hidden px-3 py-2 text-sm font-medium text-slate-600 xl:grid`}>
          <label className="-m-1 flex cursor-pointer items-center p-1"><input type="checkbox" className="h-4 w-4" aria-label="Вибрати всі замовлення на сторінці" checked={allPicked} onChange={event => onPickAll(event.target.checked)} /></label>
          <span>№</span><span>Клієнт і авто</span><span>Запчастини</span><span className="text-right">Розрахунок</span><span className="text-right">Стан</span>
        </div>
        {loading && orders.length === 0 && (
          <div className="animate-pulse space-y-2" aria-label="Завантаження замовлень">
            {Array.from({ length: 4 }, (_, i) => <div key={i} className="h-16 rounded-xl bg-gray-100" />)}
          </div>
        )}
        {!loading && orders.length === 0 && (
          <div className="rounded-xl border border-gray-200 bg-white px-5 py-12 text-center">
            <p className="text-sm font-medium text-gray-600">{search ? 'Нічого не знайдено' : 'Тут поки порожньо'}</p>

          </div>
        )}
        {(groupByDay ? groupOrdersByDay(orders) : [{ day: '', orders }]).map(group => (
          <div key={group.day || 'all'} className="min-w-0">
          {group.day && <OrderDayHeader day={group.day} count={group.orders.length} />}
          {group.orders.map(order => {
          const paid = orderPaidAmount(order)
          const more = moreItems===order.id
          const quick = isQuickDraft(order)
          const note = order.customer ? null : readDraftContact(order.vehicle_info)
          const customerLabel = order.customer ? customerName(order.customer) : note?.name || '—'
          const phoneNumber = order.customer?.phone || note?.phone
          const preview = orderItemPreview(order.items,search,more?Infinity:2,quick)
          const hasDebt = orderHasDebt(order, paid)
          const stage = stageOf(order)
          const color = (stage.color in STAGE_BADGE ? stage.color : 'gray') as StageColor
          const car = [order.vehicle_info?.make, order.vehicle_info?.model, order.vehicle_info?.year ? `(${order.vehicle_info.year})` : ''].filter(Boolean).join(' ')
          const vin = order.vehicle_info?.vin
          const isPicked = picked.has(order.id)
          const work = control?.(order)
          const expanded = work?.expanded
          const contactAction = !expanded ? contact?.(order, work) : null
          const stageInAction = work && (expanded || (!work.keepStage && stage.label!=='Прибуло — подзвонити'))
          return (
            <div key={order.id} data-work-row={order.id}>
            {phone && <div className={expanded?'sticky top-0 z-10 md:hidden':'md:hidden'}>{phone(order,work)}</div>}
            <div className="hidden md:block">
            <div key={order.id} onClick={() => onOpen(order)} data-order-card={order.id}
              className={`${GRID} cursor-pointer border-b px-3 py-3 text-sm transition-colors ${expanded ? 'border-slate-300 bg-slate-50' : isPicked ? 'border-slate-300 bg-slate-100' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
              <label className="-m-1 flex cursor-pointer items-center p-1" onClick={event => event.stopPropagation()}>
                <input type="checkbox" className="h-4 w-4" disabled={work?.outsidePage} aria-label={'Вибрати замовлення ' + formatOrderNo(order)} checked={isPicked} onChange={event => onPick(order, event.target.checked)} />
              </label>

              <div className={'min-w-0 ' + AT.order}>
                <div className="flex flex-wrap items-center gap-x-1.5">
                  <span title={formatDateTime(order.created_at)} className="text-base font-semibold leading-tight text-slate-900">{formatOrderNo(order)}</span>
                  {/* 11.12.2026 («Так, усі 9»): позначка лише для замовлень, що прийшли не з магазину й не з ПК, — «Сайт», «Telegram». */}
                  {SOURCE_BADGE[order.source] && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[13px] font-medium text-gray-600">{SOURCE_BADGE[order.source]}</span>}
                  {!group.day && <span className="text-sm text-slate-600 xl:hidden">{formatDate(order.created_at)}</span>}
                </div>
                {!group.day && <div className="mt-0.5 text-sm text-slate-600 max-xl:hidden" title={formatDateTime(order.created_at)}>{formatDate(order.created_at)}</div>}
              </div>

              <div className={'min-w-0 ' + AT.client}>
                <div className="line-clamp-2 break-words text-base font-semibold text-gray-900" title={customerLabel}>{customerLabel}</div>
                {/* 11.12.2026 («Так, усі 9»): без значків копіювання — копіює клік по самому номеру (підказка при наведенні). */}
                {phoneNumber && (
                  <button type="button" title="Скопіювати телефон" className="inline-flex max-w-full items-center break-all font-mono text-sm text-gray-600 hover:text-gray-900"
                    onClick={event => { event.stopPropagation(); copy(phoneNumber, 'Телефон скопійовано') }}>
                    {phoneNumber}
                  </button>
                )}
                {car && <div className="mt-0.5 flex items-center gap-1 text-sm text-gray-700" title={car}><Car size={12} className="shrink-0 text-gray-400" /><span className="line-clamp-2 break-words">{car}</span></div>}
                {vin && (
                  <button type="button" title="Скопіювати VIN" className="mt-0.5 flex max-w-full items-center gap-1 font-mono text-sm tracking-wide text-gray-600 hover:text-gray-900"
                    onClick={event => { event.stopPropagation(); copy(vin, 'VIN скопійовано') }}>
                    {!car && <Car size={12} className="shrink-0 text-gray-400" />}<span className="truncate">{vin}</span>
                  </button>
                )}
                <OrderListExtraCars info={order.vehicle_info} items={order.items} className="mt-0.5" />
              </div>

              <div className={'min-w-0 space-y-0.5 ' + AT.parts}>
                {expanded ? <p className="font-medium text-slate-700">Збірка й видача</p> : preview.items.map(item => (
                  <div key={item.id} className="flex items-baseline gap-2 text-sm" title={item.name}>
                    <span className={`line-clamp-2 min-w-0 flex-1 break-words ${item.item_status === 'canceled' ? 'text-gray-400 line-through' : 'text-gray-800'}`}>{item.name}</span>
                    {/* 12.12.2026: «Скасовано» — перед номером, щоб номер і кількість стояли рівною колонкою. */}
                    {item.item_status === 'canceled' && <span className="shrink-0 text-[13px] text-gray-600">Скасовано</span>}
                    {/* 12.12.2026 (власник: «каталожные номера немного крупнее и чтоб копировалось по нажатию»). */}
                    {item.sku && (
                      <button type="button" title="Скопіювати номер" data-order-item-sku
                        className="max-w-[42%] shrink-0 rounded px-1 font-mono text-sm font-semibold [overflow-wrap:anywhere] text-gray-700 hover:bg-gray-100 hover:text-gray-900"
                        onClick={event => { event.stopPropagation(); copy(item.sku ?? '', 'Номер скопійовано') }}>
                        {item.sku}
                      </button>
                    )}
                    <span className="w-9 shrink-0 text-right tabular-nums text-gray-600">× {item.qty}</span>
                  </div>
                ))}
                {!expanded && preview.total>2 && <button type="button" data-order-more-items aria-expanded={more}
                  className="rounded py-1 text-sm font-medium text-slate-700 hover:underline"
                  onClick={e=>{e.stopPropagation();setMoreItems(more?'':order.id)}}>
                  {more?'Згорнути позиції':'Ще '+preview.remaining+' із '+preview.total}
                </button>}
                {preview.total === 0 && <p className="text-sm text-gray-400">Без позицій</p>}
                {order.comment && <p className="line-clamp-2 break-words text-sm text-slate-600" title={order.comment}>{order.comment}</p>}
              </div>

              <div className={AT.sum}>
                {!expanded && !quick && <div className="tabular-nums" title={'Сума '+formatMoney(orderPayable(order))}>
                  {hasDebt && <div className="text-sm text-slate-600">{orderBalanceLabel(order.status)}</div>}
                  <b className={'text-base '+(hasDebt && ['completed','archived'].includes(order.status)?'text-red-800':'text-slate-950')}>
                    {formatMoney(hasDebt?orderDue(order):orderPayable(order))}
                  </b>
                  {hasDebt && paid>0 && <div className="text-sm text-slate-600">Внесено {formatMoney(paid)}</div>}
                  {!hasDebt && order.total_amount>0 && orderDue(order)===0 && !isDraftOrder(order) && order.status!=='canceled'
                    && <div className="text-sm font-medium text-emerald-700">Оплачено</div>}
                </div>}
              </div>

              <div className={'flex flex-col items-end gap-1.5 ' + AT.actions}>
                <div className="flex flex-wrap items-center justify-end gap-1 empty:hidden">
                  {work?.waiting && !work.keepStage ? <OrderArrivalAction work={work}/> : stageInAction || (contactAction && !stageActions(order).length) ? null : onStageAction && !expanded
                    ? <OrderStageMenu order={order} label={stage.label} hint={stage.hint} className={STAGE_BADGE[color]} onAction={action => onStageAction(order, action)} />
                    : <span title={stage.hint} data-order-stage className={`whitespace-nowrap rounded-full px-2.5 py-1 text-sm font-semibold ${stage.hint ? 'cursor-help' : ''} ${STAGE_BADGE[color]}`}>{stage.label}</span>}
                  <OrderLanBadge order={order} />
                  {contactAction}
                </div>
                <div className="flex items-center justify-end gap-1.5" onClick={event => event.stopPropagation()}>
                  {work && <OrderWorkToggle work={work}/>}
                  {isDraftOrder(order) && !quick && !order.items.some(item => item.is_draft_note) && <Button size="sm" variant="secondary" className="h-9 !text-sm" title="Оформити замовлення клієнта" onClick={() => onQuickOrder(order)}>Оформити</Button>}
                  {!expanded && canDelete && canDeleteDraftOrder(order) && <Button variant="ghost" className="size-9 !p-0" aria-label="Видалити замовлення" size="sm" icon={<Trash2 size={16} />} title="Видалити замовлення" onClick={() => onDelete(order)} />}
                </div>
              </div>
            </div>
            </div>
            {panel?.(order)}
            </div>
          )
        })}
          </div>
        ))}
        {footer}
      </div>
    </div>
  )
}
