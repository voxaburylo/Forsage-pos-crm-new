import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, MoreHorizontal, Pencil, Search, X } from 'lucide-react'
import { CopyValue } from '@/components/CopyValue'
import { useSearchParams } from 'react-router-dom'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useAuthStore } from '@/stores/authStore'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { PageNumberInput } from '@/components/ui/PageNumberInput'
import { toast } from '@/components/ui/Toast'
import { formatDateTime, formatMoney } from '@/lib/utils'
import { orderApi } from './orderApi'
import { orderItemPreview } from './orderConvenience'
import { OrderListExtraCars } from './OrderListCars'
import { isDraftOrder } from './orderQueues'
import { canDeleteDraftOrder } from './orderStatus'
import { formatOrderNo } from './orderActions'
import { LoadingCards } from './OrderLoadingCards'
import { draftAge, draftConvertPath, draftSourceLabel, isQuickDraft, readDraftContact } from './draftAge'
import { customerName } from './customerLabel'
import { OrderStatusTabs, type OrderStatusTab } from './OrderStatusTabs'
import { usePageTop } from './OrderListScope'
import { quickDraftList } from './quickDraft'
import { QuickDraftCard } from './QuickDraftCard'
import { OrderLanBadge } from './OrderLanNotice'

export interface DraftOrderCard {
  id: string
  updated_at?:string
  order_number?: number | null
  kp_number?: string | null
  status: string
  source?: string | null
  comment: string | null
  created_at: string
  total_amount: number
  prepayment?: number
  total_paid?: number
  sale_id?: string | null
  lan_sync?: { state: 'pending' | 'blocked' | 'cached'; message: string }
  customer_id?: string | null
  customer: { phone: string; full_name: string | null } | null
  vehicle_info: { make?: string; model?: string; year?: number; vin?: string; draft_note?: { name?: string; phone?: string } } | null
  items: Array<{ id: string; name: string; qty: number; sku?: string | null; item_status?: string; is_draft_note?: boolean }>
}

interface DraftsGridProps {
  orders: DraftOrderCard[]
  loading: boolean
  search: string
  setSearch: (query: string) => void
  onLoad: () => void
  offset: number
  onPrevPage: () => void
  onNextPage: () => void
  onPage: (page: number) => void
  hasMore: boolean
  writeTimeoutMs: number
  statusTab: string
  onStatusTab: (tab: OrderStatusTab) => void
}

const action = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 md:min-h-9 md:min-w-9'

async function copyVin(vin: string) {
  try {
    await navigator.clipboard.writeText(vin)
    toast.success('VIN скопійовано')
  } catch { toast.error('Не вдалося скопіювати VIN') }
}

function DraftMenu({ number, disabled, onDelete }: { number: string; disabled: boolean; onDelete: () => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return <div className="relative" ref={box}
    onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() } }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <button ref={trigger} type="button" className={action} disabled={disabled} aria-label={'Дії чернетки ' + number}
      aria-expanded={open} onClick={() => setOpen(!open)}><MoreHorizontal size={18} /></button>
    {open && <button type="button" disabled={disabled} className="absolute bottom-full left-0 z-10 min-h-11 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-red-800 shadow-sm hover:bg-slate-50"
      onClick={() => { setOpen(false); trigger.current?.focus(); onDelete() }}>Видалити чернетку</button>}
  </div>
}

function DraftCard({ order, search, disabled, onOpen, onDelete }: {
  order: DraftOrderCard; search: string; disabled: boolean; onOpen: (path: string) => void; onDelete: (label: string) => void
}) {
  const age = draftAge(order.created_at)
  const number = formatOrderNo(order)
  const quick = isQuickDraft(order)
  const contact = order.customer_id ? null : readDraftContact(order.vehicle_info)
  const name = order.customer ? customerName(order.customer) : contact?.name === contact?.phone ? null : contact?.name
  const phone = order.customer ? order.customer.phone : contact?.phone
  const { make, model, year, vin } = order.vehicle_info ?? {}
  const car = [make, model, year].filter(Boolean).join(' ')
  const comment = order.comment?.replace(/\[терміново\]/gi, '').trim()
  const urgent = order.comment?.toLowerCase().includes('[терміново]') || comment?.toLowerCase() === 'терміново'
  const origin = draftSourceLabel(order)
  const hasSource = !quick && origin !== 'Записка' && origin !== 'Бланк'
  const canDelete = !order.lan_sync && canDeleteDraftOrder(order)
  const [expanded, setExpanded] = useState(false)
  const preview = orderItemPreview(order.items, search, expanded ? Infinity : 3, true)
  return (
    <article data-draft-card className="flex min-w-0 flex-col rounded-lg border border-slate-200 bg-white text-sm text-slate-800">
      <div className="min-w-0 flex-1 space-y-2 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-slate-600">
          <span className="break-all font-medium">{number}{hasSource && ' · ' + origin}</span>
          <time className="tabular-nums" dateTime={order.created_at}>{formatDateTime(order.created_at)}</time>
        </div>
        {(urgent || age?.stale || order.lan_sync) && <div className="flex flex-wrap items-center gap-2 font-medium">
          {urgent && <span className="text-red-800">Терміново</span>}
          {age?.stale && <span data-draft-age className="text-amber-800">{age.label}</span>}
          <OrderLanBadge order={order} />
        </div>}
        <div className="flex flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
          <span className="text-base font-semibold text-slate-900">{name || phone || 'Без клієнта'}</span>
          {phone && <CopyValue value={phone} label="Телефон" className="tabular-nums text-slate-700">{name ? phone : <></>}</CopyValue>}
        </div>
        {car && <p className="[overflow-wrap:anywhere]">{car}</p>}
        {vin && <button type="button" title="Скопіювати VIN" aria-label={'Скопіювати VIN ' + vin}
          className="flex min-h-11 max-w-full items-center gap-2 rounded-lg font-mono text-sm text-slate-700 hover:underline md:min-h-9"
          onClick={() => void copyVin(vin)}><span className="min-w-0 break-all">{vin}</span><Copy size={15} className="shrink-0" /></button>}
        <OrderListExtraCars info={order.vehicle_info} items={order.items} className="text-sm [&_span]:text-sm [&_span]:whitespace-normal [&_span]:break-all" />
        {preview.items.length > 0 && <ol className="list-decimal space-y-1 pl-5 marker:text-slate-500">
          {preview.items.map(item => <li key={item.id}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
              {item.sku && !item.name.includes(item.sku) && <CopyValue value={item.sku} label="Артикул" className="-my-3 shrink-0 font-mono text-slate-700 md:-my-2" />}
              {item.qty !== 1 && <span className="shrink-0 font-medium tabular-nums">× {item.qty}</span>}
            </div>
          </li>)}
        </ol>}
        {preview.total > 3 && <button type="button" className={action + ' px-2'} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Згорнути' : 'Ще ' + preview.remaining + ' із ' + preview.total}
        </button>}
        {comment && comment.toLowerCase() !== 'терміново' && <p className="line-clamp-2 [overflow-wrap:anywhere]">{comment}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 p-2">
        {quick && <button type="button" className={action} disabled={disabled} title="Редагувати записку"
          aria-label={'Редагувати записку ' + number} onClick={() => onOpen('/quotes/' + order.id)}><Pencil size={16} /></button>}
        {canDelete && <DraftMenu number={number} disabled={disabled}
          onDelete={() => onDelete([number, name, phone].filter(Boolean).join(' · '))} />}
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          {!quick && order.total_amount > 0 && <strong className="text-right text-base tabular-nums">{formatMoney(order.total_amount)}</strong>}
          <button type="button" className={action + ' border border-slate-200 px-3'} disabled={disabled}
            onClick={() => onOpen(draftConvertPath(order))}>{quick ? 'Підібрати деталі' : 'Відкрити'}</button>
        </div>
      </div>
    </article>
  )
}

export function DraftsGrid({ orders, loading, search, setSearch, onLoad, offset, onPrevPage, onNextPage, onPage, hasMore, writeTimeoutMs, statusTab, onStatusTab }: DraftsGridProps) {
  const { open } = useViewNavigation('/orders?tab=drafts')
  const drafts = orders.filter(isDraftOrder)
  const [params] = useSearchParams()
  const pageTop = usePageTop<HTMLDivElement>(offset, loading, params.get('newDraft') === '1' ? 'new-draft' : 'drafts:' + search.trim())
  const user = useAuthStore(state => state.session?.user)
  const deletion = useScopedAction(JSON.stringify([user?.app_metadata?.tenant_id, user?.id, user?.app_metadata?.role]))
  const reload = useRef(onLoad)
  useLayoutEffect(() => { reload.current = onLoad }, [onLoad])

  async function handleDelete(order: DraftOrderCard, label: string) {
    if (deletion.isBusy() || order.lan_sync || !canDeleteDraftOrder(order)) return
    if (!window.confirm('Видалити чернетку ' + label + '?')) return
    const attempt = deletion.begin()
    if (!attempt) return
    try {
      await orderApi.delete(order.id, { silent: true, timeoutMs: writeTimeoutMs })
      if (!attempt.isCurrent()) return
      toast.success('Чернетку видалено')
      reload.current()
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося видалити чернетку')
    } finally { attempt.finish() }
  }

  return (
    <div ref={pageTop} className="flex-1 p-4 md:p-6 overflow-y-auto min-w-0 bg-white">
      <div className="mx-auto max-w-7xl space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-64">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input value={search} type="text" autoComplete="off" onChange={event => setSearch(event.target.value)}
              onKeyDown={event => { if (event.key === 'Escape') setSearch('') }}
              aria-label="Пошук чернеток" placeholder="Ім’я, №, телефон, VIN, товар"
              className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-10 pr-11 text-base text-slate-900 placeholder:text-sm focus:border-slate-400 focus-visible:outline-slate-500!" />
            {search && <button type="button" aria-label="Очистити пошук" onClick={() => setSearch('')}
              className="absolute right-0 top-0 flex size-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-50"><X size={17} /></button>}
          </div>
          <OrderStatusTabs value={statusTab} onChange={onStatusTab} className="[&_select]:min-h-11 [&_select]:text-sm [&_select:focus]:ring-slate-300" />
        </div>
        {loading && !drafts.length ? <LoadingCards /> : !drafts.length ? (
          <p role="status" className="py-8 text-center text-sm text-slate-600">{search.trim() ? 'За цим запитом чернеток немає.' : 'Чернеток немає.'}</p>
        ) : (
          <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">
            {drafts.map(order => {
              const lines=quickDraftList(order)
              if (lines!==null) return <QuickDraftCard key={order.id} draft={order} lines={lines} search={search} busy={loading || deletion.busy} canDelete={canDeleteDraftOrder(order)}
                onOpen={()=>open("/orders/"+order.id+"/edit")} onEdit={()=>open("/quotes/"+order.id)}
                onDelete={()=>void handleDelete(order, formatOrderNo(order))}/>
              return <DraftCard key={order.id} order={order} search={search} disabled={loading || deletion.busy} onOpen={open}
              onDelete={label => void handleDelete(order, label)} />})}
          </div>
        )}
        {(offset > 0 || hasMore) && <div className="flex flex-wrap items-center justify-between gap-2 [&_input]:min-h-11 md:[&_input]:min-h-9 [&_input]:text-base [&_label]:text-sm">
          <button type="button" className={action + ' border border-slate-200 md:px-3'} disabled={loading || !offset} onClick={onPrevPage}
            aria-label="Попередня сторінка"><ChevronLeft size={18} className="md:hidden" /><span className="hidden md:inline">Назад</span></button>
          <PageNumberInput page={offset / 50 + 1} disabled={loading} onPage={onPage} />
          <button type="button" className={action + ' border border-slate-200 md:px-3'} disabled={loading || !hasMore} onClick={onNextPage}
            aria-label="Наступна сторінка"><span className="hidden md:inline">Далі</span><ChevronRight size={18} className="md:hidden" /></button>
        </div>}
      </div>
    </div>
  )
}
