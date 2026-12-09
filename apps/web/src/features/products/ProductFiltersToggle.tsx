import { useState, type ReactNode } from 'react'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'

/** Скільки відборів «Товарів» увімкнено — число на кнопці «Відбори» телефона. */
export function activeProductFilterCount(input: { brandFilter: string; lowStock: boolean; stockFilter: string }): number {
  return Number(Boolean(input.brandFilter)) + Number(input.lowStock) + Number(Boolean(input.stockFilter))
}

/**
 * 09.12.2026 (власник про «Товари» на телефоні: «тут теж перевантажено»; «Так, спрощуй»).
 * На телефоні бренд і чотири відбори («Мало на складі», «В наявності», «Мінуси», «Без ціни») займали три рядки над
 * списком — тепер вони під однією кнопкою «Відбори», а увімкнені видно числом на ній. На ПК (md і ширше) обгортка
 * зникає (display: contents) і відбори стоять у рядку з пошуком, як і були.
 */
export function ProductFiltersToggle({ active, children }: { active: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} data-products-filters-toggle
        className={`col-span-2 flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-medium md:hidden ${
          active > 0 ? 'border-yellow-300 bg-yellow-50 text-yellow-800' : 'border-gray-200 bg-white text-gray-600'
        }`}>
        <SlidersHorizontal size={14} aria-hidden="true" />
        {active > 0 ? `Відбори · ${active}` : 'Відбори'}
        <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <div className={`${open ? 'grid' : 'hidden'} col-span-2 grid-cols-2 gap-2 md:contents`} data-products-filters-panel>
        {children}
      </div>
    </>
  )
}
