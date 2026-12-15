import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { supplierApi } from '@/features/suppliers/supplierApi'

/**
 * 29.11.2026 (план замовлень, пакет 4, п. 15): у рядку замовлення кнопки «Етикетка / Замовлено постачальнику /
 * Скасувати» були однакові й великі. Тепер — одна головна дія за станом («Замовлено постачальнику» → «Приїхало»),
 * а етикетка й скасування — у меню «⋯» (скасування — червоним, окремо від головної кнопки).
 */
export interface ItemAction { status: string; label: string }

export function OrderItemActions({ actions, onAction, onLabel }: { actions: readonly ItemAction[]; onAction: (status: string) => void; onLabel: () => void }) {
  const main = actions.find(action => action.status !== 'canceled')
  const cancel = actions.find(action => action.status === 'canceled')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div className="contents md:flex md:items-center md:justify-end md:gap-1.5" data-order-item-actions>
      {main && (
        <button type="button" onClick={() => onAction(main.status)} data-order-item-main={main.status}
          className="col-span-2 row-start-2 min-h-11 min-w-0 justify-self-end rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm font-medium text-slate-800 hover:bg-gray-50 md:min-h-9">
          {main.label}
        </button>
      )}
      <div className="relative shrink-0" ref={box} onKeyDown={event => {
        if (open && event.key === 'Escape') {
          event.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      }}>
        <button type="button" ref={trigger} aria-label="Інші дії з позицією" aria-expanded={open} onClick={() => setOpen(value => !value)}
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 md:h-9 md:w-9" data-order-item-more>
          <MoreHorizontal size={16} />
        </button>
        {open && (
          <div role="menu" className="absolute right-0 z-20 mt-1 w-56 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-lg">
            <button type="button" role="menuitem" onClick={() => { setOpen(false); onLabel() }} className="block min-h-11 w-full px-3 py-2 text-left hover:bg-gray-50 md:min-h-9">Друк етикетки</button>
            {cancel && <button type="button" role="menuitem" onClick={() => { setOpen(false); onAction(cancel.status) }} className="block min-h-11 w-full px-3 py-2 text-left text-red-800 hover:bg-gray-50 md:min-h-9">Скасувати позицію</button>}
          </div>
        )}
      </div>
    </div>
  )
}

/** Назви постачальників для рядків замовлення (у позиції зберігається лише id). */
export function useSupplierNames(): ReadonlyMap<string, string> {
  const [names, setNames] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    let alive = true
    void supplierApi.list({ per_page: 500 }).then(result => { if (alive) setNames(new Map(result.data.map(row => [row.id, row.name]))) }, () => undefined)
    return () => { alive = false }
  }, [])
  return names
}
