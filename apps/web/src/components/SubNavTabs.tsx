import { Link, useLocation } from 'react-router-dom'
import { useStaffRights, type StaffRight } from '@/lib/staffRights'
import { useAuthStore } from '@/stores/authStore'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { navigationAllowed } from '@/lib/navigationAccess'

interface TabItem {
  label: string
  to: string
  roles?: string[]
  /** Право з картки працівника відкриває вкладку понад роль. */
  right?: StaffRight
  serverOnly?: boolean
  /** Лише у вебі (на касі для цього є свій екран). */
  webOnly?: boolean
}

interface SubNavTabsProps {
  tabs: TabItem[]
  currentRole?: string
}

export function SubNavTabs({ tabs, currentRole }: SubNavTabsProps) {
  const location = useLocation()
  const offlineMode = useAuthStore((state) => state.offlineMode)
  const rights = useStaffRights()

  const visibleTabs = tabs.filter(
    (tab) => !(location.pathname === '/orders' && tab.to === '/inventory/picking')
      && navigationAllowed(tab.to.split('?')[0], isDesktopRuntime())
      && (!tab.serverOnly || !offlineMode) && (!tab.webOnly || !isDesktopRuntime()) && (!tab.roles || !currentRole || tab.roles.includes(currentRole) || Boolean(tab.right && rights[tab.right]))
  )

  if (visibleTabs.length <= 1) return null

  // Чи активна якась під-вкладка з query на поточному pathname — тоді базову (без query)
  // вкладку того ж pathname не підсвічуємо, щоб не світилися дві одразу.
  const queryTabActive = visibleTabs.some((t) => {
    if (!t.to.includes('?')) return false
    const [path, search] = t.to.split('?')
    if (location.pathname !== path) return false
    const sp = new URLSearchParams(search)
    const cur = new URLSearchParams(location.search)
    return Array.from(sp.entries()).every(([k, v]) => cur.get(k) === v)
  })

  return (
    // max-w-none (29.11.2026): смуга вкладок на всю ширину — загальне правило .app-main > * (max-width: 100%) разом із
    // від'ємними відступами обрізало її на 48 px до правого краю.
    // 07.12.2026 (фото власника «верхні кнопки обрізані»): від'ємні відступи — лише в робочій області сторінки
    // (index.css, .app-main > [data-sub-nav-tabs]). У «Замовленнях» смуга стоїть одразу під власною шапкою, і -mt-6
    // насували її на 24 px поверх шапки — низ кнопок «Фото VIN / техпаспорта» й «Нове замовлення» ховався під нею.
    <div className="flex border-b border-gray-100 px-4 md:px-6 max-w-none bg-white shrink-0" data-sub-nav-tabs>
      <div className="flex flex-wrap gap-x-5 gap-y-0">
        {visibleTabs.map((tab) => {
          const isActive = (() => {
            if (tab.to.includes('?')) {
              const [path, search] = tab.to.split('?')
              const searchParams = new URLSearchParams(search)
              const currentParams = new URLSearchParams(location.search)

              const pathMatches = location.pathname === path
              const paramsMatch = Array.from(searchParams.entries()).every(
                ([key, val]) => currentParams.get(key) === val
              )
              return pathMatches && paramsMatch
            }
            // Базова вкладка без query не активна, якщо активна під-вкладка того ж pathname
            if (queryTabActive && location.pathname === tab.to) return false
            if (tab.to === '/customers' || tab.to === '/suppliers' || tab.to === '/products' || tab.to === '/sales' || tab.to === '/inventory' || tab.to === '/reports' || tab.to === '/staff' || tab.to === '/settings') {
              return location.pathname === tab.to
            }
            return location.pathname === tab.to || (tab.to !== '/' && location.pathname.startsWith(tab.to + '/'))
          })()

          return (
            <Link
              key={tab.to}
              to={tab.to}
              className={`py-2.5 px-1 border-b-2 font-medium text-sm whitespace-nowrap transition-all duration-200 ${
                isActive
                  ? 'border-[#FFD000] text-gray-900 font-semibold'
                  : 'border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-200'
              }`}
            >
              {location.pathname==='/orders' && tab.to==='/orders' ? 'Клієнтам'
                : location.pathname==='/orders' && tab.to==='/supplier-order' ? 'Постачальникам' : tab.label}
            </Link>
          )
        })}
      </div>
    </div>
  )
}

export const CUSTOMERS_TABS = [
  { to: '/customers', label: 'Клієнти' },
  { to: '/customers?has_debt=true', label: 'Боржники', roles: ['owner', 'admin', 'manager', 'cashier'] },
]

// 05.12.2026 (власник: «роби всі рекомендації» щодо меню): «Дублі товарів» і «Друк етикеток» — вкладки «Товарів», не пункти меню.
export const PRODUCTS_TABS = [
  { to: '/products', label: 'Товари' },
  { to: '/admin/catalog-cleanup', label: 'Дублі товарів', roles: ['owner', 'admin', 'manager', 'cashier'] },
  { to: '/labels', label: 'Друк етикеток', roles: ['owner', 'admin'] },
]

// 05.12.2026 (власник: «Замовити постачальнику — роби»): «Замовити постачальникам» — вкладка «Замовлень», а не окремий пункт меню.
// У списку збирають просто під замовленням. Старе посилання й окрема черга складу лишаються доступними.
export const ORDERS_TABS = [
  { to: '/orders', label: 'Замовлення', roles: ['owner', 'admin', 'manager'], right: 'orders' as const },
  { to: '/inventory/picking', label: 'Збірка замовлень', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'] },
  { to: '/supplier-order', label: 'Замовити постачальникам', roles: ['owner', 'admin', 'manager'], right: 'orders' as const },
]

export const FINANCE_TABS = [
  { to: '/sales', label: 'Журнал чеків' },
  { to: '/returns', label: 'Повернення' },
  { to: '/cashflow', label: 'Каса та витрати' },
  { to: '/shifts', label: 'Зміни', roles: ['owner', 'admin'] },
]

export const SUPPLIERS_TABS = [
  { to: '/suppliers', label: 'Постачальники', roles: ['owner', 'admin', 'manager', 'cashier'] },
  { to: '/suppliers/pos', label: 'Замовлення постачальникам', serverOnly: true },
  // 24.11.2026: раніше окремий пункт меню; правила «коли товару мало — підготувати накладну постачальнику».
  // 03.12.2026 (власник): касир і менеджер теж замовляють товар, тож «Автозакупівля» відкрита й їм.
  { to: '/auto-purchase', label: 'Автозакупівля', roles: ['owner', 'admin', 'manager', 'cashier'] },
]

// Поступлення товарів — єдиний дім для приходу, щоб не дублювати
// з керуванням постачальниками.
export const RECEIVING_TABS = [
  { to: '/suppliers/invoices', label: 'Накладні' },
]

export const INVENTORY_TABS = [
  { to: '/inventory', label: 'Ревізія залишків', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper', 'sto_viewer'] },
  { to: '/inventory/movements', label: 'Між комірками', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'] },
  { to: '/inventory/reserves', label: 'Резерви замовлень', roles: ['owner', 'admin', 'manager', 'cashier', 'storekeeper'] },
  { to: '/inventory/writeoffs', label: 'Списання', roles: ['owner', 'admin', 'storekeeper'], right: 'writeoffs' },
  // 24.11.2026: товар, узятий зі складу для потреб самого магазину (раніше — окремий пункт меню «Внутрішнє споживання»).
  { to: '/internal', label: 'Для потреб магазину', roles: ['owner', 'admin', 'manager', 'cashier'] },
]

export const ANALYTICS_TABS = [
  { to: '/analytics/statistics', label: 'Статистика', roles: ['owner', 'admin', 'manager'], right: 'reports' as const },
  { to: '/analytics/sales', label: 'Звіти про продажі', roles: ['owner', 'admin', 'manager', 'cashier'] },
  { to: '/analytics/control', label: 'Контроль', roles: ['owner', 'admin', 'manager'] },
  { to: '/analytics/recount', label: 'Перерахунок', roles: ['owner', 'admin', 'manager'] },
]

// 23.11.2026 (план B5, слово власника: «зарплату теж перенести у вкладку працівників»): ставки й комісії — у картці
// працівника («Команда»), нарахування й виплати — поруч («Зарплата»). В «Аналітиці» лишилось посилання сюди ж.
export const STAFF_TABS = [
  { to: '/staff', label: 'Команда', roles: ['owner', 'admin'] },
  { to: '/analytics/payroll', label: 'Зарплата', roles: ['owner', 'admin'] },
]

// 05.12.2026 (те саме слово): «Стан системи» (лише у вебі) — вкладка «Налаштувань», не пункт меню.
export const SETTINGS_TABS = [
  { to: '/settings', label: 'Налаштування', roles: ['owner', 'admin'] },
  { to: '/system', label: 'Стан системи', roles: ['owner', 'admin'], webOnly: true },
]
