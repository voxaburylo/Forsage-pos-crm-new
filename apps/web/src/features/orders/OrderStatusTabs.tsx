/**
 * Вкладки списку замовлень (винесено з OrdersPage.tsx 30.11.2026, план замовлень, пакет А).
 *
 * Було: вкладки малювала лише таблиця замовлень. На екрані «Чернетки» їх не було, а програма запам'ятовувала
 * вибрану вкладку — після «Чернеток» список замовлень не можна було відкрити ні вкладкою, ні пунктом меню.
 * Тепер ті самі вкладки стоять і над таблицею, і над чернетками.
 */
import { OptionSelect } from '@/components/OptionSelect'

export type OrderStatusTab = 'all' | 'open' | 'drafts' | 'active' | 'ready' | 'completed' | 'canceled'

export const ORDER_STATUS_TABS: ReadonlyArray<{ id: OrderStatusTab; label: string; accent?: boolean }> = [
  { id: 'all',       label: 'Усі замовлення' },
  { id: 'open',      label: 'Усі активні' },
  { id: 'drafts',    label: 'Чернетки' },
  { id: 'active',    label: 'В роботі' },
  { id: 'ready',     label: 'До видачі', accent: true },
  { id: 'completed', label: 'Видані' },
  { id: 'canceled',  label: 'Скасовані' },
]

/** Пункт «Замовлення» без параметра відкриває активні: видані й скасовані щодня не потрібні (23.12.2026). */
export function orderTabFromUrl(raw: string | null): OrderStatusTab {
  // 28.11.2026: «Ліди» об'єднано з «Чернетками» — старі посилання ?tab=leads ведуть у чернетки.
  const value = raw === 'leads' ? 'drafts' : raw
  return ORDER_STATUS_TABS.some(tab => tab.id === value) ? value as OrderStatusTab : 'open'
}

/** 05.12.2026 (власник: «вибір — випадаючим меню»): шість кнопок, що переносились у другий ряд, — один список. */
export function OrderStatusTabs({ value, onChange, className = '' }: { value: string; onChange: (tab: OrderStatusTab) => void; className?: string }) {
  return (
    <div className={className}>
      <OptionSelect value={orderTabFromUrl(value)} options={ORDER_STATUS_TABS} onChange={onChange} label="Які замовлення показати" data-order-status-tabs />
    </div>
  )
}
