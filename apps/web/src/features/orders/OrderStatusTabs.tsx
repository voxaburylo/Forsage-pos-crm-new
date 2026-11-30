/**
 * Вкладки списку замовлень (винесено з OrdersPage.tsx 30.11.2026, план замовлень, пакет А).
 *
 * Було: вкладки малювала лише таблиця замовлень. На екрані «Чернетки» їх не було, а програма запам'ятовувала
 * вибрану вкладку — після «Чернеток» список замовлень не можна було відкрити ні вкладкою, ні пунктом меню.
 * Тепер ті самі вкладки стоять і над таблицею, і над чернетками.
 */
export type OrderStatusTab = 'all' | 'drafts' | 'active' | 'ready' | 'completed' | 'canceled'

export const ORDER_STATUS_TABS: ReadonlyArray<{ id: OrderStatusTab; label: string; accent?: boolean }> = [
  { id: 'all',       label: 'Усі активні' },
  { id: 'drafts',    label: 'Чернетки' },
  { id: 'active',    label: 'В роботі' },
  { id: 'ready',     label: 'До видачі', accent: true },
  { id: 'completed', label: 'Виконані' },
  { id: 'canceled',  label: 'Скасовані' },
]

/** Вкладка з адреси. Без параметра — «Усі активні»: пункт меню «Замовлення» завжди відкриває список, а не останню вкладку. */
export function orderTabFromUrl(raw: string | null): OrderStatusTab {
  // 28.11.2026: «Ліди» об'єднано з «Чернетками» — старі посилання ?tab=leads ведуть у чернетки.
  const value = raw === 'leads' ? 'drafts' : raw
  return ORDER_STATUS_TABS.some(tab => tab.id === value) ? value as OrderStatusTab : 'all'
}

export function OrderStatusTabs({ value, onChange, className = '' }: { value: string; onChange: (tab: OrderStatusTab) => void; className?: string }) {
  return (
    <div className={`flex gap-1.5 flex-wrap ${className}`} data-order-status-tabs>
      {ORDER_STATUS_TABS.map((tab) => (
        <button key={tab.id} type="button" onClick={() => onChange(tab.id)} aria-pressed={value === tab.id}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
            value === tab.id
              ? tab.accent ? 'bg-green-500 text-white' : 'bg-yellow-400 text-black'
              : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50'
          }`}>
          {tab.label}
        </button>
      ))}
    </div>
  )
}
