import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Plus, Search, X } from 'lucide-react'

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

export function OrderProductSearch({ search, onSearch, inputRef, onKeyDown, replaceIndex, onCancelReplace, loading, error, tools, manual, children, autoFocus }: {
  autoFocus?:boolean
  tools?: ReactNode
  manual?: () => void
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
        {replaceIndex !== null && <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-gray-50 p-2 text-sm text-gray-800">
          <span>Заміна позиції {replaceIndex + 1}. Кількість і ціна продажу залишаться вашими.</span>
          <button type="button" className="min-h-11 underline lg:min-h-9" onClick={onCancelReplace}>Скасувати заміну</button>
        </div>}
        <div className="flex items-center gap-2.5">
        <div className="relative min-w-0 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          <input
            ref={inputRef}
            aria-label="Пошук товару"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Артикул, OEM, назва…"
            title="Артикул, OEM, назва або штрихкод"
            autoFocus={autoFocus}
            className="h-11 w-full rounded-lg border border-gray-300 bg-white pl-10 pr-11 text-base placeholder:text-gray-500 focus:border-gray-400 focus:!outline-none focus:ring-1 focus:ring-gray-400 lg:h-9"
          />
          {search && <button type="button" aria-label="Очистити пошук товару" onClick={() => { onSearch(''); inputRef.current?.focus() }}
            className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-lg hover:bg-gray-100 lg:size-9"><X size={18} /></button>}
        </div>
        {tools}
        {manual && replaceIndex === null && <button type="button" className="hidden min-h-11 items-center gap-1.5 rounded-lg bg-gray-100 px-3 text-sm font-medium hover:bg-gray-200 lg:flex lg:min-h-9"
          onClick={manual}><Plus size={18} />Ручна позиція</button>}
        </div>
        {loading && <p className="mt-3 text-sm text-gray-600">Шукаю у власній базі…</p>}
        {!loading && error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
        {children}
    </div>
  )
}
