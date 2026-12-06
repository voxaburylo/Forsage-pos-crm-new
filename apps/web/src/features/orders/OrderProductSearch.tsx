import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Search } from 'lucide-react'
import { Card } from '@/components/ui'

/**
 * Пошук товару в бланку замовлення (06.12.2026 винесено з OrderFormPage.tsx — правило власника про великі файли).
 *
 * 06.12.2026, огляд зручності («Виправляй все»): у новому бланку без клієнта пошук стоїть унизу першого екрана, і
 * результати ховались під нижньою панеллю (видно пів рядка, «Додати» закрито). Тепер, щойно почали шукати, поле
 * піднімається вгору екрана — під ним видно список.
 */
export function shouldLiftSearch(inputBottom: number, viewHeight: number): boolean {
  return viewHeight > 0 && inputBottom > viewHeight * 0.45
}

export function OrderProductSearch({ search, onSearch, inputRef, onKeyDown, replaceIndex, onCancelReplace, loading, error, children }: {
  search: string
  onSearch: (value: string) => void
  inputRef: RefObject<HTMLInputElement>
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  replaceIndex: number | null
  onCancelReplace: () => void
  loading: boolean
  error: string | null
  children: ReactNode
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const typing = search.trim().length >= 2
  useEffect(() => {
    if (!typing) return
    const input = inputRef.current, box = boxRef.current
    if (!input || !box) return
    if (shouldLiftSearch(input.getBoundingClientRect().bottom, window.innerHeight)) box.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [typing, inputRef])
  return (
    <div ref={boxRef} className="scroll-mt-3" data-order-product-search>
      <Card>
        <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Пошук товару</label>
        {replaceIndex !== null && <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-blue-50 p-2 text-sm text-blue-800">
          <span>Заміна позиції {replaceIndex + 1}. Кількість і ціна продажу залишаться вашими.</span>
          <button type="button" className="underline" onClick={onCancelReplace}>Скасувати заміну</button>
        </div>}
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          <input
            ref={inputRef}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Артикул, OEM, назва або штрихкод..."
            autoFocus
            className="w-full bg-white border border-gray-200 rounded-lg pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300"
          />
        </div>
        {loading && <p className="mt-3 text-xs text-gray-400">Шукаю у власній базі…</p>}
        {!loading && error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</p>}
        {children}
      </Card>
    </div>
  )
}
