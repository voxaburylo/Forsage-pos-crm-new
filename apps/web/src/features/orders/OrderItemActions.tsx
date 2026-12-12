import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { supplierApi } from '@/features/suppliers/supplierApi'

/**
 * 29.11.2026 (план замовлень, пакет 4, п. 15): у рядку замовлення кнопки «Етикетка / Замовлено постачальнику /
 * Скасувати» були однакові й великі. Тепер — одна головна дія за станом («Замовлено постачальнику» → «Приїхало»),
 * а етикетка й скасування — у меню «⋯» (скасування — червоним, окремо від головної кнопки).
 */
export interface ItemAction { status: string; label: string; icon: string }

export function OrderItemActions({ actions, onAction, onLabel }: { actions: readonly ItemAction[]; onAction: (status: string) => void; onLabel: () => void }) {
  const main = actions.find(action => action.status !== 'canceled')
  const cancel = actions.find(action => action.status === 'canceled')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div className="flex items-center gap-1.5" data-order-item-actions>
      {main && (
        <button type="button" onClick={() => onAction(main.status)} data-order-item-main={main.status}
          className="min-h-10 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium shadow-sm transition-colors hover:bg-gray-50 active:bg-gray-100">
          {main.icon} {main.label}
        </button>
      )}
      <div className="relative" ref={box}>
        <button type="button" aria-label="Інші дії з позицією" aria-expanded={open} onClick={() => setOpen(value => !value)}
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 shadow-sm hover:bg-gray-50" data-order-item-more>
          <MoreHorizontal size={16} />
        </button>
        {open && (
          <div role="menu" className="absolute right-0 z-20 mt-1 w-56 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-lg">
            <button type="button" role="menuitem" onClick={() => { setOpen(false); onLabel() }} className="block w-full px-3 py-2 text-left hover:bg-gray-50">🏷️ Друк етикетки</button>
            {cancel && <button type="button" role="menuitem" onClick={() => { setOpen(false); onAction(cancel.status) }} className="block w-full px-3 py-2 text-left text-red-700 hover:bg-red-50">❌ Скасувати позицію</button>}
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
