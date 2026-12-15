import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { itemsToMarkArrived, itemsToMarkOrdered } from './orderBulkOrdered'

/**
 * Стан замовлення в рядку списку — кнопка (12.12.2026, слово власника до знімка «База замовлень»: «прям с бланка
 * заказов сделай активную кнопку “замовлено”, “в роботі” и так далее»).
 *
 * Натиск на стан («Замовити постачальнику», «Замовлено 7 з 9»…) відкриває дії саме для цього замовлення — ті самі,
 * що й масові дії над вибраними замовленнями (orderBulkOrdered.ts):
 * - «Замовлено постачальнику · N поз.» — позиції під замовлення, які ще не замовили;
 * - «Приїхало · N поз.» — замовлені позиції.
 * Коли робити нічого (чернетка, до видачі, виконане), стан лишається простою позначкою.
 */
export type OrderStageAction = 'ordered' | 'arrived'

type StageOrder = Parameters<typeof itemsToMarkOrdered>[0][number]

export function stageActions(order: StageOrder): Array<{ action: OrderStageAction; label: string }> {
  const toOrder = itemsToMarkOrdered([order]).length
  const toArrive = itemsToMarkArrived([order]).length
  const actions: Array<{ action: OrderStageAction; label: string }> = []
  if (toOrder) actions.push({ action: 'ordered', label: `Замовлено постачальнику · ${toOrder} поз.` })
  if (toArrive) actions.push({ action: 'arrived', label: `Приїхало · ${toArrive} поз.` })
  return actions
}

export function OrderStageMenu({ order, label, hint, className, onAction }: {
  order: StageOrder; label: string; hint?: string; className: string
  onAction: (action: OrderStageAction) => void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const actions = stageActions(order)
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  if (!actions.length) {
    return <span title={hint} data-order-stage className={`rounded-lg px-2.5 py-1 text-sm font-medium ${hint ? 'cursor-help' : ''} ${className}`}>{label}</span>
  }
  return (
    <div ref={box} className="relative max-w-full" onClick={event => event.stopPropagation()}
      onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
          box.current?.querySelector<HTMLButtonElement>('[data-order-stage-button]')?.focus()
        }
      }}>
      <button type="button" title={hint ? hint + ' — натисніть, щоб змінити' : 'Змінити стан'} data-order-stage data-order-stage-button
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}
        className={`inline-flex items-center gap-1 min-h-11 md:min-h-9 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50`}>
        {label} <ChevronDown size={12} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 min-w-56 rounded-lg border border-gray-200 bg-white py-1 shadow-lg" data-order-stage-menu>
          {actions.map(item => (
            <button key={item.action} type="button" role="menuitem" data-order-stage-action={item.action}
              className="block w-full px-3 py-2 text-left text-sm text-gray-800 hover:bg-slate-50"
              onClick={() => { setOpen(false); onAction(item.action) }}>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
