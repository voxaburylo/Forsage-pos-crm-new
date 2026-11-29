import { useState } from 'react'
import { Menu } from 'lucide-react'
import { Sidebar } from './Sidebar'
import { AnalyticsNav } from './AnalyticsNav'
import { isAnalyticsPath } from '@/features/analytics/analyticsNav'
import { DataFreshness } from './DataFreshness'
import { useLocation } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'
import { useViewScroll } from '@/hooks/useViewScroll'
import {
  SubNavTabs,
  PRODUCTS_TABS,
  CUSTOMERS_TABS,
  ORDERS_TABS,
  FINANCE_TABS,
  RECEIVING_TABS,
  SUPPLIERS_TABS,
  INVENTORY_TABS,
  ANALYTICS_TABS,
  STAFF_TABS,
  SETTINGS_TABS
} from './SubNavTabs'

/**
 * Сторінки з власним пунктом бокового меню, що лежать під адресою іншого розділу. «Збірка замовлень» (/inventory/picking)
 * показувала вкладки складу («Ревізія залишків», «Списання»…), де жодна не була вибрана — незрозуміло, де ти (огляд 29.11.2026).
 */
const OWN_MENU_PAGES = new Set(['/inventory/picking'])

interface Props {
  children: React.ReactNode
  title?: string
  actions?: React.ReactNode
  onBack?: () => void
  contentClassName?: string
}

export function Layout({ children, title, actions, onBack, contentClassName = '' }: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const location = useLocation()
  const scrollRef = useViewScroll()
  const session = useAuthStore((s) => s.session)
  const role = (session?.user?.app_metadata?.role as string) ?? 'cashier'

  const allGroups = [
    PRODUCTS_TABS,
    CUSTOMERS_TABS,
    ORDERS_TABS,
    FINANCE_TABS,
    RECEIVING_TABS,
    SUPPLIERS_TABS,
    INVENTORY_TABS,
    ANALYTICS_TABS,
    STAFF_TABS,
    SETTINGS_TABS
  ]

  // The most specific section owns its nested cards (invoices are not suppliers).
  const activeGroup = OWN_MENU_PAGES.has(location.pathname) ? undefined
    : allGroups.flatMap(group => group.map(tab => ({ group, path: tab.to.split('?')[0] })))
      .filter(({ path }) => location.pathname === path || location.pathname.startsWith(path + '/'))
      .sort((a, b) => b.path.length - a.path.length)[0]?.group

  return (
    <div className="app-shell flex overflow-hidden bg-gray-100">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-20 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* 29.11.2026 (власник: «кнопки мають бути на своїх місцях»): на телефоні кнопки шапки не вміщались в один рядок
            із назвою — назва стискалась до нуля, а крайні кнопки (часто головна, «+ Товар») обрізались за краєм екрана.
            Тепер назва тримає щонайменше 8rem, а кнопки, що не вмістились, переносяться під неї рядками, усі видимі. */}
        <header className="app-header shrink-0 bg-white border-b border-gray-100 pb-3 flex flex-wrap items-center gap-x-2 gap-y-2" data-app-header>
          {/* Hamburger — mobile only */}
          <button
            className="md:hidden shrink-0 p-1.5 -ml-1 rounded-lg text-gray-500 hover:bg-gray-100 active:bg-gray-200 transition-colors"
            onClick={() => setSidebarOpen(true)}
            aria-label="Меню"
          >
            <Menu size={22} />
          </button>

          <div className="flex items-center gap-1 md:gap-2 min-w-[8rem] flex-1" data-app-title>
            {onBack && (
              <button
                onClick={onBack}
                className="-ml-2 inline-flex h-10 w-10 md:h-8 md:w-8 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors shrink-0 text-xl leading-none"
                aria-label="Повернутися назад"
                title="Повернутися назад"
              >
                ←
              </button>
            )}
            {title && (
              <h1 className="font-bold text-gray-900 text-base md:text-lg truncate" title={title}>{title}</h1>
            )}
          </div>

          <DataFreshness />
          {actions && (
            <div className="flex flex-wrap items-center justify-end gap-1.5 max-w-full ml-auto overflow-visible relative" data-app-actions>{actions}</div>
          )}
        </header>

        <main ref={scrollRef} id="app-main-scroll" className={`app-main min-h-0 min-w-0 flex-1 p-4 md:p-6 ${contentClassName}`}>
          {isAnalyticsPath(location.pathname)
            ? <AnalyticsNav role={role} />
            : activeGroup && <SubNavTabs tabs={activeGroup} currentRole={role} />}
          {children}
        </main>
      </div>

    </div>
  )
}
