import { isDesktopAccessLocked } from '@/lib/desktopAccessState'
import { WEB_VIA_MAIN_PC_ROUTES, navigationAllowed } from '@/lib/navigationAccess'
import { useStaffRights, type StaffRight } from '@/lib/staffRights'
import { useWebWorkAccess } from '@/lib/webWorkAccess'
import { useState, useEffect, useRef } from 'react'
import { toast } from '@/components/ui/Toast'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import {
  Package, ShoppingCart,
  Truck, BarChart2, Settings, Zap, LogOut, ClipboardList,
  ChevronDown, UserCog, Users,
  X, PackagePlus, Sparkles, Globe,
  Wallet,
} from 'lucide-react'
import { useSiteUnseenCount } from '@/features/site/siteGateway'
import { useSiteSection } from '@/features/site/siteAccess'
import { signOut } from '@/lib/auth'
import { useAuthStore } from '@/stores/authStore'
import { api } from '@/lib/api'
import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'
import { PICKING_STATUSES, inPickingQueue } from '@/features/inventory/pickingApi'
import { createReadPoller } from '@/lib/readPoller'
import { AI_ASSISTANT_ROLES } from '@/features/ai/aiAccess'
import { debtRoles } from '@/features/customers/debtModel'
import { confirmUnsavedDeparture } from '@/hooks/useUnsavedChanges'
import { BrandLogo } from '@/components/BrandLogo'
import { BuildBadge } from '@/components/BuildBadge'

interface NavItem {
  to: string
  icon: React.ReactNode
  label: string
  roles?: string[]
  /** 24.11.2026: право з картки працівника показує пункт і тому, кому роль його не дає. */
  right?: StaffRight
  /** Лише у веб-версії: на касі для цього є повний робочий екран. */
  webOnly?: boolean
  /** 24.11.2026: пункт видно ще й тому, кому власник дав доступ поіменно (розділ «Сайт»). */
  grant?: 'site'
}

interface NavGroup {
  title?: string
  items: NavItem[]
  roles?: string[]
  collapsible?: boolean
}

interface SidebarProps {
  isOpen?: boolean
  onClose?: () => void
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Головна',
    collapsible: false,
    items: [
      { to: '/pos',                 icon: <Zap size={18} />,             label: 'Каса (POS)', roles: ['owner','admin','manager','cashier'] },
      { to: '/sales',               icon: <ShoppingCart size={18} />,    label: 'Чеки та касові операції', roles: ['owner','admin','manager','cashier'] },
      // 23.11.2026 (власник): касир видає зарплату наприкінці дня. Лише на касі (адреси немає серед веб-маршрутів).
      { to: '/salary-payout',       icon: <Wallet size={18} />,          label: 'Видати зарплату',      roles: ['owner','admin','manager','cashier'] },
    ],
  },
  // 21.11.2026 (план зручності, «меню»): було 10 пунктів уперемішку в «Основне». Тепер за роботою:
  // каса — продаж, товари — усе про склад, клієнти — замовлення. Адреси сторінок не змінено.
  {
    title: 'Товари і склад',
    collapsible: false,
    items: [
      { to: '/products',            icon: <Package size={18} />,         label: 'Товари' },
      { to: '/suppliers/invoices',  icon: <PackagePlus size={18} />,     label: 'Поступлення товарів',  roles: ['owner','admin','manager','cashier','storekeeper'] },
      // 05.12.2026 (власник: «прибери, у нас і так є Поступлення товарів — це одне й те саме»): пункт «Накладна з телефона» прибрано з меню.
      { to: '/inventory',           icon: <Package size={18} />,         label: 'Інвентаризація',       roles: ['owner','admin','manager','storekeeper','cashier','sto_viewer'] },
      { to: '/suppliers',           icon: <Truck size={18} />,           label: 'Постачальники',        roles: ['owner','admin','manager','cashier','storekeeper'] },
      // 05.12.2026 (власник: «роби всі рекомендації» щодо меню): «Друк етикеток» і «Дублі товарів» — вкладки «Товарів»
      // (PRODUCTS_TABS у SubNavTabs.tsx), права ті самі.
      // 21.11.2026 (план «порядок»): раніше відкривались лише за адресою.
      // 24.11.2026 (слово власника: «що це за порожня вкладка, я не просив»): «Автозакупівля» — рідкісні правила «коли товару
      // мало — підготувати накладну постачальнику». Пункт прибрано з меню; сторінка — вкладка всередині «Постачальники».
      // 24.11.2026 (слово власника: «навіщо її постійно під рукою тримати»): «Внутрішнє споживання» — рідкісна дія, тепер це
      // вкладка «Для потреб магазину» всередині «Інвентаризація» (components/SubNavTabs.tsx), а не окремий пункт меню.
    ],
  },
  {
    title: 'Клієнти і замовлення',
    collapsible: false,
    items: [
      { to: '/customers',           icon: <Users size={18} />,           label: 'Клієнти' },
      { to: '/customers?has_debt=true', icon: <Wallet size={18} />,       label: 'Боржники', roles: debtRoles },
      { to: '/orders',              icon: <ClipboardList size={18} />,   label: 'Замовлення',           roles: ['owner','admin','manager'], right: 'orders' },
      // Касир і комірник можуть працювати зі складською чергою без доступу до карток замовлень.
      { to: '/inventory/picking',   icon: <ClipboardList size={18} />,   label: 'Збірка замовлень',     roles: ['cashier','storekeeper'] },
      // 28.11.2026 (план замовлень, пакет 6): «Очікування товару» прибрано з меню — активних записів 0, а «чекаємо товар»
      // ведеться позиціями замовлення. Сторінка лишилась (/waitlist, картка «Лист очікування» на «Потребує уваги»).
    ],
  },
  // 05.12.2026 (те саме слово): дві групи по одному пункту («ШІ-помічник», «Аналітика») — одна група «Робота».
  {
    title: 'Робота',
    collapsible: false,
    items: [
      { to: '/ai-assistant',        icon: <Sparkles size={18} />,        label: 'ШІ-помічник',          roles: AI_ASSISTANT_ROLES },
      { to: '/analytics',           icon: <BarChart2 size={18} />,       label: 'Аналітика', roles: ['owner','admin','manager','cashier'] },
    ],
  },
  {
    title: 'Адміністрування',
    roles: ['owner', 'admin'],
    items: [
      { to: '/staff',               icon: <UserCog size={18} />,         label: 'Працівники',          roles: ['owner','admin'] },
      { to: '/settings',            icon: <Settings size={18} />,        label: 'Налаштування',         roles: ['owner','admin'] },
      { to: '/site',                icon: <Globe size={18} />,           label: 'Сайт',                 roles: ['owner'], grant: 'site' },
      // 05.12.2026: «Стан системи» (лише у вебі) — вкладка «Налаштувань» (SETTINGS_TABS у SubNavTabs.tsx).
    ],
  },
]

// ── SidebarLink ───────────────────────────────────────────────────────────────

function SidebarLink({ item, badge, onClose }: { item: NavItem; badge?: number; onClose: () => void }) {
  const location = useLocation()

  const isActive = (() => {
    if (item.to.includes('?')) {
      const [path, search] = item.to.split('?')
      const searchParams = new URLSearchParams(search)
      const currentParams = new URLSearchParams(location.search)

      const pathMatches = location.pathname === path
      const paramsMatch = Array.from(searchParams.entries()).every(
        ([key, val]) => currentParams.get(key) === val
      )
      return pathMatches && paramsMatch
    }

    // «Боржники» — окремий пункт меню, але використовує перевірений екран клієнтів з боргом.
    if (item.to === '/customers' && location.pathname === '/customers' && new URLSearchParams(location.search).get('has_debt') === 'true') return false

    if (item.to === '/inventory') {
      // «Для потреб магазину» (/internal) — вкладка «Інвентаризації»: пункт меню лишається виділеним і там.
      return location.pathname === '/inventory' || location.pathname === '/internal'
        || (location.pathname.startsWith('/inventory/') && !/^\/inventory\/picking(?:\/|$)/.test(location.pathname))
    }

    // 05.12.2026: «Дублі товарів» і «Друк етикеток» — вкладки «Товарів»; «Стан системи» — вкладка «Налаштувань».
    if (item.to === '/products') {
      return location.pathname === '/products' || location.pathname.startsWith('/products/')
        || location.pathname === '/labels' || location.pathname === '/admin/catalog-cleanup'
    }
    // 26.12.2026 (п. 30): вкладки цього пункту мають свої адреси — без цього меню нічого не виділяло.
    if (item.to === '/sales') return ['/sales', '/returns', '/cashflow', '/shifts'].includes(location.pathname)
    if (item.to === '/settings') return location.pathname === '/settings' || location.pathname === '/system'

    if (item.to === '/suppliers') {
      return location.pathname === '/suppliers' || location.pathname === '/supplier-order' || location.pathname === '/auto-purchase'
        || (location.pathname.startsWith('/suppliers/')
          && !location.pathname.startsWith('/suppliers/invoices'))
    }

    return location.pathname === item.to || (item.to !== '/' && location.pathname.startsWith(item.to + '/'))
  })()

  return (
    <Link
      to={item.to}
      aria-current={isActive ? 'page' : undefined}
      onClick={onClose}
      className={
        `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
          isActive
            ? 'bg-yellow-50 text-yellow-700 font-medium'
            : 'text-gray-600 hover:bg-gray-50 hover:text-gray-700'
        }`
      }
    >
      {item.icon}
      <span className="flex-1">{item.label}</span>
      {!!badge && badge > 0 && (
        // 17.12.2026: у касі на кнопці замовлень — усі активні, тут — ті, що треба зібрати; підпис, щоб не плутати.
        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-green-500 text-white font-bold leading-none"
          title={`Треба зібрати: ${badge}`} aria-label={`Треба зібрати: ${badge}`}>
          {badge}
        </span>
      )}
    </Link>
  )
}

// ── NavSection ────────────────────────────────────────────────────────────────

function NavSection({
  group, role, badgeMap, onClose,
}: {
  group: NavGroup
  role: string
  badgeMap: Record<string, number>
  onClose: () => void
}) {
  const location = useLocation()
  const viaWeb = useWebWorkAccess()
  const rights = useStaffRights()
  const siteAllowed = useSiteSection().allowed === true

  const visibleItems = group.items.filter(
    (item) => navigationAllowed(item.to, isDesktopRuntime()) && !(item.webOnly && isDesktopRuntime()) && (!item.roles || item.roles.includes(role) || Boolean(item.right && rights[item.right]) || (item.grant === 'site' && siteAllowed))
      // 22.11.2026: через головний ПК із вебу працюють власник, адміністратор і менеджер; 23.11 — і касир із дозволом.
      && (isDesktopRuntime() || !WEB_VIA_MAIN_PC_ROUTES.has(item.to) || viaWeb),
  )

  const isGroupActive = visibleItems.some((item) => location.pathname.startsWith(item.to))
  const [open, setOpen] = useState(isGroupActive || !group.title)

  if (visibleItems.length === 0) return null
  if (group.roles && !group.roles.includes(role)) return null

  if (!group.title) {
    return (
      <div className="space-y-0.5">
        {visibleItems.map((item) => (
          <SidebarLink key={item.to} item={item} badge={badgeMap[item.to]} onClose={onClose} />
        ))}
      </div>
    )
  }

  // A section with one destination does not need a second, identically named click.
  if (visibleItems.length === 1 && group.title === visibleItems[0].label) {
    return <SidebarLink item={visibleItems[0]} badge={badgeMap[visibleItems[0].to]} onClose={onClose} />
  }

  const isCollapsible = group.collapsible !== false

  return (
    <div>
      {isCollapsible ? (
        <button
          onClick={() => setOpen(!open)}
          className="flex items-center justify-between w-full px-3 py-1.5 text-xs font-semibold text-gray-400 uppercase tracking-wider hover:text-gray-600 transition-colors"
        >
          {group.title}
          <ChevronDown
            size={14}
            className={`transition-transform duration-200 ${open ? 'rotate-0' : '-rotate-90'}`}
          />
        </button>
      ) : (
        <div className="px-3 py-1.5 text-xs font-semibold text-gray-400 uppercase tracking-wider select-none">
          {group.title}
        </div>
      )}
      {(open || !isCollapsible) && (
        <div className="space-y-0.5 mt-0.5">
          {visibleItems.map((item) => (
            <SidebarLink key={item.to} item={item} badge={badgeMap[item.to]} onClose={onClose} />
          ))}
        </div>
      )}
    </div>
  )
}

// ── Sidebar ───────────────────────────────────────────────────────────────────

export function Sidebar({ isOpen = false, onClose = () => {} }: SidebarProps) {
  const navigate = useNavigate()
  const { session } = useAuthStore()
  const role = (session?.user?.app_metadata?.role as string) ?? 'cashier'

  const [pickingCount, setPickingCount] = useState(0)
  const signingOut = useRef(false)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    const isStorekeeper = role === 'storekeeper'
    const isOffice = ['owner', 'admin', 'manager'].includes(role)
    if (!isOffice && !isStorekeeper) return


    let active = true
    const poller = createReadPoller({
      intervalMs: 120_000,
      canRead: () => !isDesktopAccessLocked() && document.visibilityState !== 'hidden',
      read: async () => {
        const local = desktopBridge()?.orders
        // 30.11.2026: число в меню рахується тим самим правилом, що й список «Збірки» (inPickingQueue): раніше меню рахувало
        // за самим статусом і показувало 5, коли в списку було 1 («нові» замовлення без складських товарів збирати нічого).
        // Каса рахує сама, дешево й тим самим правилом (countOrders з picking: true); стара збірка каси цього не знає і
        // рахує за статусом, як раніше.
        if (local?.count) return local.count({ statuses: PICKING_STATUSES, picking: true })
        if (local?.list) {
          // Compatibility with older desktop bridges: filter before loading, and stop on unmount.
          let count = 0
          for (let offset = 0; active; offset += 500) {
            const rows = await local.list({ status: PICKING_STATUSES.join(','), limit: 500, offset })
            count += (rows ?? []).filter((order: any) => inPickingQueue(order)).length
            if (!rows || rows.length < 500) break
          }
          return count
        }
        const result = await api.get<{ data: any[] }>('/api/v1/picking/orders', { silent: true })
        return (result.data ?? []).length
      },
      onData: setPickingCount,
    })
    poller.wake()
    const events = ['forsage:desktop-access-changed', 'forsage:desktop-sync-completed', 'focus']
    for (const event of events) window.addEventListener(event, poller.wake)
    document.addEventListener('visibilitychange', poller.wake)
    return () => {
      active = false; poller.stop()
      for (const event of events) window.removeEventListener(event, poller.wake)
      document.removeEventListener('visibilitychange', poller.wake)
    }
  }, [role, session?.user?.id])

  // 24.11.2026: нові замовлення сайту — червоний значок на «Сайт» (лише власник; сайт питаємо раз на 45 с).
  const siteUnseen = useSiteUnseenCount(useSiteSection().allowed === true)
  const badgeMap: Record<string, number> = {
    '/inventory/picking': pickingCount,
    // Для менеджера збірка тепер прямо в рядку замовлення.
    ...(role === 'cashier' || role === 'storekeeper' ? {} : { '/orders': pickingCount }),
    '/site': siteUnseen,
  }

  async function handleSignOut() {
    if (signingOut.current) return
    // Decide before revoking auth: route guards cannot restore a signed-out draft.
    if (!confirmUnsavedDeparture()) return
    signingOut.current = true; setLeaving(true)
    try { await signOut(); navigate('/login', { replace: true }) }
    catch { toast.error('Не вдалося завершити вихід. Спробуйте ще раз.') }
    finally { signingOut.current = false; setLeaving(false) }
  }

  return (
    <aside
      className={[
        'fixed inset-y-0 left-0 z-30 w-64 md:w-56 bg-white border-r border-gray-100 flex flex-col',
        'transition-transform duration-200 ease-in-out',
        'md:sticky md:top-0 md:bottom-auto md:h-screen md:self-start md:z-auto md:translate-x-0',
        isOpen ? 'translate-x-0 shadow-xl' : '-translate-x-full',
      ].join(' ')}
    >
      {/* Logo + close button */}
      <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between pt-safe">
        <div className="flex items-center gap-2">
          <BrandLogo size={32} />
          <div>
            <div className="font-bold text-gray-900 text-sm leading-tight">Форсаж</div>
            <BuildBadge />
          </div>
        </div>
        <button
          onClick={onClose}
          className="md:hidden p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
          aria-label="Закрити меню"
        >
          <X size={20} />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2 py-3 space-y-3 overflow-y-auto">
        {NAV_GROUPS.map((group, idx) => (
          <NavSection
            key={group.title ?? idx}
            group={group}
            role={role}
            badgeMap={badgeMap}
            onClose={onClose}
          />
        ))}
      </nav>

      {/* Sign out */}
      <div className="px-2 py-3 border-t border-gray-100 pb-safe">
        <button
          onClick={handleSignOut}
          disabled={leaving}
          className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-gray-500 hover:bg-gray-50 hover:text-gray-700 w-full transition-colors"
        >
          <LogOut size={18} />
          Вийти
        </button>
      </div>
    </aside>
  )
}
