import type { CustomerOrderStatus } from './orderApi'
import { itemReadyToHandOver } from './orderReadiness'
import { canManuallyChangeOrderStatus } from './orderWorkflow'

export type ContactOutcome = 'called' | 'no_answer'

export function canRecordOrderContact(order: { status: string; lan_sync?: unknown; items?: readonly {item_status:string;source_type?:string|null}[] }): boolean {
  if (order.items) {
    const open = order.items.filter(i=>!['handed','canceled','returned'].includes(i.item_status))
    if (!open.length || !open.every(i=>itemReadyToHandOver(i,order.status))) return false
  }
  return !order.lan_sync && ['arrived', 'ready', 'called', 'no_answer'].includes(order.status)
}

/** Результат зберігається наявним статусом замовлення, а не лише відміткою в браузері. */
export function contactOutcomeLabel(status: ContactOutcome): string {
  return status === 'called' ? 'Дозвін — клієнта повідомлено' : 'Недозвін — потрібно передзвонити'
}

export function OrderContactAction({ order, disabled = false, pendingLabel = 'Дзвінок клієнту', onChange }: {
  order: { status: string; lan_sync?: unknown; items?: readonly {item_status:string;source_type?:string|null}[] }
  disabled?: boolean
  pendingLabel?: string
  onChange: (status: ContactOutcome) => void
}) {
  if (!canRecordOrderContact(order)) return null
  const value = order.status === 'called' || order.status === 'no_answer' ? order.status : ''
  const tone = value === 'called' ? 'text-emerald-800' : value === 'no_answer' ? 'text-amber-800' : 'text-slate-700'

  return <select aria-label="Результат дзвінка клієнту про прибуття" data-order-contact
    title={value ? contactOutcomeLabel(value) : 'Позначте результат дзвінка клієнту про прибуття'}
    className={'min-h-11 md:min-h-9 max-w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-slate-400 disabled:opacity-60 ' + tone}
    value={value} disabled={disabled}
    onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
    onChange={event => {
      event.stopPropagation()
      const next = event.target.value
      if (!disabled && (next === 'called' || next === 'no_answer') && next !== value &&
          canManuallyChangeOrderStatus(order.status as CustomerOrderStatus, next)) onChange(next)
    }}>
    <option value="" disabled hidden>{pendingLabel}</option>
    <option value="called">Дозвін</option>
    <option value="no_answer">Недозвін</option>
  </select>
}
