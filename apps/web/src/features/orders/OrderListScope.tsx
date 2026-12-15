/**
 * Дрібниці списку замовлень (11.12.2026, перевірка вкладки «Замовлення», незручності 9 і 11; власник: «так»).
 * Новий код — окремим файлом (OrdersPage.tsx понад 1 500 рядків).
 */
import { useLayoutEffect, useRef } from 'react'
import { useAuthStore } from '@/stores/authStore'
import { ORDER_STATUS_TABS } from './OrderStatusTabs'
import { orderDayLabel } from './orderListDays'

/** The tab is remembered, not applied to search results. */
export function searchScopeLabel(search: string, tab: string): string | null {
  if (!search.trim() || tab === 'drafts') return null
  return ORDER_STATUS_TABS.find(item => item.id === tab)?.label ?? null
}

export function OrderSearchScopeHint({ search, tab, day }: { search: string; tab: string; day: string }) {
  const label = searchScopeLabel(search, tab)
  if (!label) return null
  return (
    <p className="text-sm text-slate-600" role="status" data-order-search-scope>
      <strong className="text-slate-900">Пошук за всі дні</strong> · Активні, виконані, архівні й скасовані замовлення.
      <span className="block sm:ml-2 sm:inline">Після очищення — «{label}»{day && ' · ' + orderDayLabel(day)}.</span>
    </p>
  )
}

const orderPositions = new Map<string, { view: string; top: number }>()

/** The order list owns a scroller outside Layout. Restore once on return, after rows arrive. */
export function usePageTop<T extends HTMLElement>(offset: number, loading: boolean, view: string) {
  const ref = useRef<T>(null)
  const scope = useAuthStore(s => JSON.stringify([s.session?.user?.app_metadata?.tenant_id, s.session?.user?.id, s.session?.user?.app_metadata?.role]))
  const pending = useRef(false)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const key = offset + ':' + view
    const previous = orderPositions.get(scope)
    pending.current = previous?.view === key && previous.top > 0
    if (!pending.current) node.scrollTop = 0
    const stop = () => { pending.current = false }
    node.addEventListener('wheel', stop)
    node.addEventListener('pointerdown', stop)
    return () => {
      if (!pending.current) orderPositions.set(scope, { view: key, top: node.scrollTop })
      node.removeEventListener('wheel', stop)
      node.removeEventListener('pointerdown', stop)
    }
  }, [scope, offset, view])
  useLayoutEffect(() => {
    if (loading || !pending.current || !ref.current) return
    pending.current = false
    ref.current.scrollTop = orderPositions.get(scope)?.top ?? 0
  }, [scope, loading, offset, view])
  return ref
}
