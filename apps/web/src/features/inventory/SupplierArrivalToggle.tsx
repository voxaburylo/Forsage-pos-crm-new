import { useId } from 'react'
import { LockKeyhole } from 'lucide-react'

export type SupplierArrivalProps = {
  item: {
    id: string
    name: string
    qty: number
    source_type?: string
    item_type?: string
    item_status: string
    can_undo_arrival?: boolean
  }
  disabled?: boolean
  onChange: (status: 'ordered' | 'arrived') => void
}

export const arrivalLocked = 'Надходження за накладною або без підтвердження ручної відмітки. Звірте прихід.'

/** Переходимо від «Чекаємо» до «Приїхало» лише вручну. Зворотна дія потребує підтвердження каси. */
export function SupplierArrivalToggle({ item, disabled = false, onChange }: SupplierArrivalProps) {
  const reason = useId()
  if (item.source_type !== 'supplier' || item.item_type === 'service' || !['ordered', 'arrived'].includes(item.item_status)) return null
  const arrived = item.item_status === 'arrived'
  const locked = arrived && item.can_undo_arrival !== true
  if (locked) return <span className="group/arrival inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2">
    <button type="button" data-picking-arrival-locked={item.id} aria-describedby={reason}
      className="inline-flex min-h-9 items-center gap-1 rounded-md text-sm font-semibold text-emerald-700 focus-visible:outline-2 focus-visible:outline-amber-500"
      onClick={event => { event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }) }}>
      Приїхало <LockKeyhole size={14} aria-hidden="true" />
    </button>
    <span id={reason} role="tooltip" className="hidden min-w-0 basis-full pb-1 text-sm leading-snug text-slate-600 group-focus-within/arrival:inline">
      {arrivalLocked}
    </span>
  </span>
  return <button type="button" role="switch" aria-checked={arrived} data-picking-arrival={item.id}
      aria-label={'Приїхало · ' + item.name + ' · ' + item.qty + ' шт.'}
      disabled={disabled}
      className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-lg text-sm font-medium focus-visible:outline-2 focus-visible:outline-amber-500 disabled:cursor-default"
      onClick={event => {
        event.stopPropagation()
        if (!disabled) onChange(arrived ? 'ordered' : 'arrived')
      }}>
      <span className={arrived ? 'text-slate-500' : 'font-semibold text-amber-800'}>Чекаємо</span>
      <span aria-hidden="true" className={'flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 ' +
        (arrived ? 'justify-end bg-emerald-700' : 'justify-start bg-amber-600')}>
        <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
      </span>
      <span className={arrived ? 'font-semibold text-emerald-700' : 'text-slate-500'}>Приїхало</span>
    </button>
}
