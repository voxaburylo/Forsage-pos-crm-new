/**
 * Дрібниці списку замовлень (11.12.2026, перевірка вкладки «Замовлення», незручності 9 і 11; власник: «так»).
 * Новий код — окремим файлом (OrdersPage.tsx понад 1 500 рядків).
 */
import { useEffect, useRef } from 'react'
import { ORDER_STATUS_TABS } from './OrderStatusTabs'

/** Підпис під полем пошуку: пошук діє лише в поточній вкладці — і як шукати в усіх активних. `null` — підказка не потрібна. */
export function searchScopeLabel(search: string, tab: string): string | null {
  if (!search.trim() || tab === 'all') return null
  return ORDER_STATUS_TABS.find(item => item.id === tab)?.label ?? null
}

export function OrderSearchScopeHint({ search, tab, onAll }: { search: string; tab: string; onAll: () => void }) {
  const label = searchScopeLabel(search, tab)
  if (!label) return null
  return (
    <p className="text-xs text-gray-500" data-order-search-scope>
      Пошук — лише у вкладці «{label}».{' '}
      <button type="button" onClick={onAll} className="font-semibold text-blue-600 hover:underline">Шукати в усіх активних</button>
    </p>
  )
}

/**
 * Після «Наступна / Попередня сторінка» список відкривається згори: раніше екран лишався внизу нової сторінки.
 * Перше відкриття не чіпаємо — місце після повернення з картки відновлює useViewScroll.
 */
export function usePageTop<T extends HTMLElement>(offset: number) {
  const ref = useRef<T>(null)
  const shown = useRef(offset)
  useEffect(() => {
    if (shown.current === offset) return
    shown.current = offset
    ref.current?.scrollTo({ top: 0 })
  }, [offset])
  return ref
}
