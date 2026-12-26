import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import { createBrowserRouter, createHashRouter, RouterProvider, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import ProtectedRoute from '@/components/ProtectedRoute'
import { MainPcWhenOnline, TillOnly, TillOrView } from '@/components/TillOnly'
import { DesktopAccessGate } from '@/components/DesktopAccessGate'
import { ToastContainer } from '@/components/ui'
import { LocalSyncAgent } from '@/components/LocalSyncAgent'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { useAuthStore } from '@/stores/authStore'
import { NavigationGuard } from '@/hooks/useUnsavedChanges'

function lazyPage(componentImport: () => Promise<any>) {
  return lazy(componentImport)
}

const LoginPage            = lazyPage(() => import('@/pages/LoginPage'))
const DashboardPage        = lazyPage(() => import('@/pages/DashboardPage'))
const ProductsPage         = lazyPage(() => import('@/features/products/ProductsPage'))
const ProductFormPage      = lazyPage(() => import('@/features/products/ProductFormPage'))
const ProductDetailPage    = lazyPage(() => import('@/features/products/ProductDetailPage'))
const CustomersPage        = lazyPage(() => import('@/features/customers/CustomersPage'))
const CustomerCardsPage    = lazyPage(() => import('@/features/customers/CustomerCardsPage'))
const CustomerFormPage     = lazyPage(() => import('@/features/customers/CustomerFormPage'))
const CustomerDetailPage   = lazyPage(() => import('@/features/customers/CustomerDetailPage'))
const POSPage              = lazyPage(() => import('@/features/pos/POSPage'))
const SalesPage            = lazyPage(() => import('@/features/sales/SalesPage'))
const ReturnForm           = lazyPage(() => import('@/features/pos/ReturnForm'))
const DailyReport          = lazyPage(() => import('@/features/reports/DailyReport'))
const PublicPriceListPage = lazyPage(() => import('@/features/priceLinks/PublicPriceListPage'))
const ControlReportPage = lazyPage(() => import('@/features/analytics/ControlReportPage'))
const OrdersAnalyticsPage = lazyPage(() => import('@/features/analytics/OrdersAnalyticsPage'))
const PayrollPage          = lazyPage(() => import('@/features/analytics/PayrollPage'))
const SalaryPayoutPage     = lazyPage(() => import('@/features/staff/SalaryPayoutPage'))
const NegativeStockPage    = lazyPage(() => import('@/features/analytics/NegativeStockPage'))
const AdminPage            = lazyPage(() => import('@/features/admin/AdminPage'))
const SettingsPage         = lazyPage(() => import('@/features/settings/SettingsPage'))
const SystemStatusPage     = lazyPage(() => import('@/features/system/SystemStatusPage'))
const SitePage             = lazyPage(() => import('@/features/site/SitePage'))
import { SiteGate } from '@/features/site/siteAccess'
// CommissionRulesPage merged
const SuppliersPage        = lazyPage(() => import('@/features/suppliers/SuppliersPage'))
const SupplierFormPage     = lazyPage(() => import('@/features/suppliers/SupplierFormPage'))
const SupplierDetailPage   = lazyPage(() => import('@/features/suppliers/SupplierDetailPage'))
const InvoicesPage         = lazyPage(() => import('@/features/suppliers/InvoicesPage'))
const InvoiceFormPage      = lazyPage(() => import('@/features/suppliers/InvoiceFormPage'))
const InvoiceDetailPage    = lazyPage(() => import('@/features/suppliers/InvoiceDetailPage'))
const BulkImportPage       = lazyPage(() => import('@/features/suppliers/BulkImportPage'))
const SupplierPricesPage   = lazyPage(() => import('@/features/suppliers/SupplierPricesPage'))
const WriteoffsPage        = lazyPage(() => import('@/features/inventory/WriteoffsPage'))
const WriteoffFormPage     = lazyPage(() => import('@/features/inventory/WriteoffFormPage'))
const WriteoffDetailPage   = lazyPage(() => import('@/features/inventory/WriteoffDetailPage'))
const StaffPage            = lazyPage(() => import('@/features/staff/StaffPage'))
const StaffSecretsOffline = lazyPage(() => import('@/features/staff/StaffSecretsOffline').then(module => ({ default: module.StaffSecretsOffline })))
// StaffSalaryPage merged
const InternalConsumptionsPage = lazyPage(() => import('@/features/inventory/InternalConsumptionsPage'))
const ABCAnalysis          = lazyPage(() => import('@/features/analytics/ABCAnalysis'))
const StaffAnalytics       = lazyPage(() => import('@/features/analytics/StaffAnalytics'))
const WaitlistPage         = lazyPage(() => import('@/features/waitlist/WaitlistPage'))
const SupplierOrderPage    = lazyPage(() => import('@/features/orders/SupplierOrderPage'))
const SettingsChannels     = lazyPage(() => import('@/features/chats/SettingsChannels'))
const InventoryPage        = lazyPage(() => import('@/features/inventory/InventoryPage'))
const ActiveSession        = lazyPage(() => import('@/features/inventory/ActiveSession'))
const LabelDesigner        = lazyPage(() => import('@/features/labels/LabelDesigner'))
const OrdersPage           = lazyPage(() => import('@/features/orders/OrdersPage'))
const OrdersViewPage       = lazyPage(() => import('@/features/orders/OrdersViewPage'))
const NeedsActionPage      = lazyPage(() => import('@/features/orders/NeedsActionPage'))
const OrderFormPage        = lazyPage(() => import('@/features/orders/OrderFormPage'))
const WebOrderFormPage     = lazyPage(() => import('@/features/orders/WebOrderFormPage'))
const WebOrderAppendPage   = lazyPage(() => import('@/features/orders/WebOrderAppendPage'))
const WebInvoicePhotoPage  = lazyPage(() => import('@/features/suppliers/WebInvoicePhotoPage'))
const OrderDetailPage      = lazyPage(() => import('@/features/orders/OrderDetailPage'))
const QuickDraftPage       = lazyPage(() => import('@/features/quotes/QuickDraftPage'))
const CashflowPage         = lazyPage(() => import('@/features/cashflow/CashflowPage'))
const OpenShiftsPage       = lazyPage(() => import('@/features/cashflow/OpenShiftsPage'))
const ReservesList         = lazyPage(() => import('@/features/inventory/ReservesList'))
const SupplierPOsPage      = lazyPage(() => import('@/features/suppliers/SupplierPOsPage'))
const WarehousePicking     = lazyPage(() => import('@/features/inventory/WarehousePicking'))
const WarehouseMovementPage = lazyPage(() => import('@/features/inventory/WarehouseMovementPage'))
const InboxPage             = lazyPage(() => import('@/features/notifications/InboxPage'))
const AutoPurchasePage      = lazyPage(() => import('@/features/autoPurchase/AutoPurchasePage'))
const AuditLogPage          = lazyPage(() => import('@/features/admin/AuditLogPage'))
const TemplateEditor        = lazyPage(() => import('@/features/notifications/TemplateEditor'))

import { CUSTOMER_CARD_EDITOR_ROLES } from '@/features/customers/customerEditPermissions'

const OFFICE_ROLES = ['owner', 'admin', 'manager']
const ADMIN_ROLES = ['owner', 'admin']
const WAREHOUSE_ROLES = ['owner', 'admin', 'storekeeper']
const INVENTORY_COUNTER_ROLES = ['owner', 'admin', 'manager', 'cashier', 'storekeeper', 'sto_viewer']
const CATALOG_EDITOR_ROLES = ['owner', 'admin', 'manager', 'cashier', 'storekeeper']
// 03.12.2026 (власник: «у касирів щоб були всі права — вони оприбутковують товар, роблять ревізію, і менеджери цю роботу роблять»):
// склад, постачальники, прайси постачальників, автозакупівля й обʼєднання дублів — і касирам, і менеджерам. Лише власнику лишаються
// налаштування, працівники, копії, видалення карток і прибуток. Ті самі ролі пускає каса (desktopAuthorization.ts).
const SUPPLIER_ROLES = ['owner', 'admin', 'manager', 'cashier', 'storekeeper']
const TEAM_WORK_ROLES = ['owner', 'admin', 'manager', 'cashier']
const STOCK_WORK_ROLES = ['owner', 'admin', 'manager', 'cashier', 'storekeeper']
const RECEIVING_ROLES = ['owner', 'admin', 'manager', 'cashier', 'storekeeper']
const REPORT_ROLES = ['owner', 'admin', 'manager', 'cashier']
const CatalogCleanupPage = lazyPage(() => import('@/features/admin/CatalogCleanupPage'))
const AiAssistantPage       = lazyPage(() => import('@/features/ai/AiAssistantPage'))
import { AI_ASSISTANT_ROLES } from '@/features/ai/aiAccess'
import { useStaffRights } from '@/lib/staffRights'

function AnalyticsHome() {
  const role = (useAuthStore((state) => state.session)?.user?.app_metadata?.role as string | undefined) ?? ''
  const rights = useStaffRights()
  return <Navigate to={role === 'cashier' && !rights.reports ? '/analytics/sales' : '/analytics/statistics'} replace />
}

function CanonicalCard({ kind }: { kind: 'products' | 'customers' }) {
  const { id } = useParams()
  const location = useLocation()
  return <Navigate to={`/${kind}/${id}${location.search}`} state={location.state} replace />
}

function Loader() {
  return (
    <div className="min-h-screen bg-gray-100 flex items-center justify-center">
      <div className="text-gray-400 text-sm">Завантаження...</div>
    </div>
  )
}

const ROUTE_RELOAD_KEY = 'forsage:web-route-reload-attempted'

function isRouteChunkError(error: unknown): boolean {
  const message = String((error as Error | null)?.message ?? error ?? '')
  const name = String((error as Error | null)?.name ?? '')
  return /ChunkLoadError|Loading chunk|dynamically imported module|Importing a module script failed|Failed to fetch/i.test(`${name} ${message}`)
}

import { reportLocalError } from './lib/localDiagnostics'
import { isNativeApp } from '@/lib/nativeScan'
// 27.11.2026: перемикання інтернет ↔ Wi-Fi головного ПК — лише в застосунку на телефоні; у браузері й на касі не вантажиться.
const PhoneWifiKeeper = lazy(() => import('@/features/phoneLan/PhoneWifiKeeper').then(module => ({ default: module.PhoneWifiKeeper })))

// 24.11.2026 (план C1, «тяжкі модулі на вимогу»): глобальні вікна, потрібні не з першої секунди, вантажаться окремо —
// стартовий файл менший, вхід і перша сторінка швидші. Подія чи клавіша, що їх відкриває, чекає мить на завантаження.
const OrderArrivalModal = lazy(() => import('@/features/orders/OrderArrivalModal').then(module => ({ default: module.OrderArrivalModal })))
const LiveCameraScanner = lazy(() => import('@/components/LiveCameraScanner').then(module => ({ default: module.LiveCameraScanner })))
const CommandPalette = lazy(() => import('@/components/CommandPalette').then(module => ({ default: module.CommandPalette })))

type AppErrorBoundaryState = { error: Error | null }

class AppErrorBoundary extends Component<{ children: ReactNode }, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportLocalError(error)
    if (isRouteChunkError(error) && typeof window !== 'undefined') {
      const alreadyTried = window.sessionStorage.getItem(ROUTE_RELOAD_KEY) === '1'
      if (!alreadyTried) {
        window.sessionStorage.setItem(ROUTE_RELOAD_KEY, '1')
        window.location.reload()
        return
      }
    }
    console.error('[App] route render error', error, info)
  }

  render() {
    if (!this.state.error) return this.props.children

    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">
        <div className="max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-sm text-center">
          <div className="text-lg font-semibold text-gray-900">Не вдалося відкрити розділ</div>
          <p className="mt-2 text-sm text-gray-600">
            Сторінка завантажилась неповністю. Натисніть оновити — програма відкриє актуальну версію без білого екрана.
          </p>
          <button
            type="button"
            className="mt-4 rounded-xl bg-yellow-400 px-4 py-2 text-sm font-semibold text-gray-900 hover:bg-yellow-300"
            onClick={() => {
              window.sessionStorage.removeItem(ROUTE_RELOAD_KEY)
              window.location.reload()
            }}
          >
            Оновити сторінку
          </button>
        </div>
      </div>
    )
  }
}

function App() {
  const desktop = isDesktopRuntime()
  const [router] = useState(() => (desktop ? createHashRouter : createBrowserRouter)([
    // Прайс для клієнта: публічна сторінка без входу й без робочого простору програми.
    { path: '/p/:token', element: <Suspense fallback={<Loader />}><PublicPriceListPage /></Suspense> },
    { path: '*', element: <Workspace /> },
  ]))

  // Після успішного запуску знову дозволяємо одноразове автоматичне
  // відновлення. Інакше один давній збій чанка блокував самовідновлення всіх
  // наступних переходів до закриття вкладки.
  useEffect(() => {
    const timer = window.setTimeout(() => window.sessionStorage.removeItem(ROUTE_RELOAD_KEY), 15_000)
    return () => window.clearTimeout(timer)
  }, [])


  // Захист від випадкової зміни числа колесом миші: якщо курсор над сфокусованим
  // числовим полем і крутиш колесо — браузер міняє значення. У касі/ревізії це
  // небезпечно (тихо міняється кількість/ціна). Знімаємо фокус — колесо гортає сторінку.
  useEffect(() => {
    const onWheel = () => {
      const el = document.activeElement as HTMLInputElement | null
      if (el && el.tagName === 'INPUT' && el.type === 'number') el.blur()
    }
    document.addEventListener('wheel', onWheel, { passive: true })
    return () => document.removeEventListener('wheel', onWheel)
  }, [])

  return <RouterProvider router={router} />
}

function Workspace() {
  return (
    <>
      <div id="desktop-workspace">
      <NavigationGuard />
      <Suspense fallback={null}><OrderArrivalModal /></Suspense>
      <LocalSyncAgent />
      <AppErrorBoundary>
      <Suspense fallback={<Loader />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          <Route path="/analytics"            element={<AnalyticsHome />} />
          <Route path="/analytics/statistics" element={<ProtectedRoute roles={OFFICE_ROLES} right="reports"><DashboardPage /></ProtectedRoute>} />
          <Route path="/analytics/sales"      element={<ProtectedRoute roles={REPORT_ROLES}><DailyReport /></ProtectedRoute>} />
          <Route path="/analytics/control"    element={<ProtectedRoute roles={OFFICE_ROLES}><ControlReportPage /></ProtectedRoute>} />
          {/* 12.12.2026: «Аналітика → Замовлення» рахує головний ПК — у браузері через нього. */}
          <Route path="/analytics/orders"     element={<ProtectedRoute roles={OFFICE_ROLES}><MainPcWhenOnline><OrdersAnalyticsPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/analytics/recount"    element={<ProtectedRoute roles={OFFICE_ROLES}><MainPcWhenOnline><NegativeStockPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/salary-payout"        element={<ProtectedRoute roles={['owner', 'admin', 'manager', 'cashier']}><SalaryPayoutPage /></ProtectedRoute>} />
          <Route path="/analytics/payroll"    element={<ProtectedRoute roles={ADMIN_ROLES}><PayrollPage /></ProtectedRoute>} />
          <Route path="/dashboard"             element={<Navigate to="/analytics/statistics" replace />} />
          <Route path="/products"           element={<ProtectedRoute><MainPcWhenOnline><ProductsPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/products/new"       element={<TillOnly what="Створення товару"><ProtectedRoute roles={CATALOG_EDITOR_ROLES}><ProductFormPage /></ProtectedRoute></TillOnly>} />
          <Route path="/products/:id"       element={<ProtectedRoute><MainPcWhenOnline><ProductDetailPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/products/:id/edit"  element={<TillOnly what="Редагування товару"><ProtectedRoute roles={CATALOG_EDITOR_ROLES}><CanonicalCard kind="products" /></ProtectedRoute></TillOnly>} />

          <Route path="/customers"           element={<ProtectedRoute><MainPcWhenOnline><CustomersPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/customers/cards"     element={<TillOnly what="Картки для друку"><ProtectedRoute roles={ADMIN_ROLES}><CustomerCardsPage /></ProtectedRoute></TillOnly>} />
          <Route path="/customers/new"       element={<TillOnly what="Створення клієнта"><ProtectedRoute><CustomerFormPage /></ProtectedRoute></TillOnly>} />
          <Route path="/customers/:id"       element={<ProtectedRoute><MainPcWhenOnline><CustomerDetailPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/customers/:id/edit"  element={<TillOnly what="Редагування клієнта"><ProtectedRoute roles={CUSTOMER_CARD_EDITOR_ROLES}><CanonicalCard kind="customers" /></ProtectedRoute></TillOnly>} />

          <Route path="/pos"      element={<TillOnly what="Каса"><ProtectedRoute><POSPage /></ProtectedRoute></TillOnly>} />
          <Route path="/sales"     element={<ProtectedRoute><SalesPage /></ProtectedRoute>} />
          <Route path="/returns"  element={<TillOnly what="Повернення"><ProtectedRoute><ReturnForm /></ProtectedRoute></TillOnly>} />
          <Route path="/cashflow" element={<TillOnly what="Каса та витрати"><ProtectedRoute><CashflowPage /></ProtectedRoute></TillOnly>} />
          <Route path="/shifts" element={<TillOnly what="Зміни"><ProtectedRoute roles={['owner', 'admin']}><OpenShiftsPage /></ProtectedRoute></TillOnly>} />
          <Route path="/reports"  element={<Navigate to="/analytics/sales" replace />} />
          <Route path="/abc"        element={<ProtectedRoute roles={ADMIN_ROLES}><ABCAnalysis /></ProtectedRoute>} />
          <Route path="/waitlist"   element={<TillOnly what="Очікування товару"><ProtectedRoute roles={OFFICE_ROLES}><WaitlistPage /></ProtectedRoute></TillOnly>} />
          {/* 23.11.2026 (план C3): що з замовлень ще треба замовити в постачальника. */}
          <Route path="/supplier-order" element={<TillOnly what="Замовити постачальникам"><ProtectedRoute roles={OFFICE_ROLES} right="orders"><SupplierOrderPage /></ProtectedRoute></TillOnly>} />
          <Route path="/needs-action" element={<TillOnly what="Робота із замовленнями"><ProtectedRoute roles={OFFICE_ROLES} right="orders"><NeedsActionPage /></ProtectedRoute></TillOnly>} />
          <Route path="/staff-analytics" element={<ProtectedRoute roles={ADMIN_ROLES}><StaffAnalytics /></ProtectedRoute>} />
          <Route path="/admin"    element={<TillOnly what="Адміністрування"><ProtectedRoute roles={ADMIN_ROLES}><AdminPage /></ProtectedRoute></TillOnly>} />
          {/* План T2 (23.11.2026): стан системи читається із сервера — працює й тоді, коли головний ПК не на звʼязку. */}
          <Route path="/site" element={<ProtectedRoute><SiteGate><SitePage /></SiteGate></ProtectedRoute>} />
          <Route path="/system" element={<ProtectedRoute roles={ADMIN_ROLES}><SystemStatusPage /></ProtectedRoute>} />
          <Route path="/settings" element={<TillOnly what="Налаштування"><ProtectedRoute roles={ADMIN_ROLES}><SettingsPage /></ProtectedRoute></TillOnly>} />
          <Route path="/settings/draft-nomenclature" element={<TillOnly what="Номенклатура постачальника"><ProtectedRoute roles={TEAM_WORK_ROLES}><SupplierPricesPage /></ProtectedRoute></TillOnly>} />
          <Route path="/settings/draft-nomenclature/import" element={<TillOnly what="Імпорт номенклатури"><ProtectedRoute roles={TEAM_WORK_ROLES}><BulkImportPage /></ProtectedRoute></TillOnly>} />
          
          <Route path="/suppliers" element={<TillOnly what="Постачальники"><ProtectedRoute roles={SUPPLIER_ROLES}><SuppliersPage /></ProtectedRoute></TillOnly>} />
          <Route path="/suppliers/new" element={<TillOnly what="Створення постачальника"><ProtectedRoute roles={SUPPLIER_ROLES}><SupplierFormPage /></ProtectedRoute></TillOnly>} />
          <Route path="/suppliers/:id" element={<TillOnly what="Постачальник"><ProtectedRoute roles={SUPPLIER_ROLES}><SupplierDetailPage /></ProtectedRoute></TillOnly>} />
          <Route path="/suppliers/:id/edit" element={<TillOnly what="Редагування постачальника"><ProtectedRoute roles={SUPPLIER_ROLES}><SupplierFormPage /></ProtectedRoute></TillOnly>} />
          <Route path="/receiving" element={<TillOnly what="Приймання товару"><ProtectedRoute roles={RECEIVING_ROLES}><Navigate to="/suppliers/invoices" replace /></ProtectedRoute></TillOnly>} />
          <Route path="/receiving/ai" element={<TillOnly what="Приймання товару"><ProtectedRoute roles={RECEIVING_ROLES}><AiAssistantPage invoiceOnly /></ProtectedRoute></TillOnly>} />
          {/* 22.11.2026 (етап 8): накладна з телефона — фото й рядки їдуть командою на касу; на касі це звичайний список накладних. */}
          <Route path="/invoice-photo" element={<ProtectedRoute roles={TEAM_WORK_ROLES}><TillOrView till={<Navigate to="/suppliers/invoices" replace />} view={<WebInvoicePhotoPage />} /></ProtectedRoute>} />
          <Route path="/suppliers/invoices" element={<TillOnly what="Прихідні накладні"><ProtectedRoute roles={RECEIVING_ROLES}><InvoicesPage /></ProtectedRoute></TillOnly>} />
          <Route path="/suppliers/pos" element={<TillOnly what="Замовлення постачальникам"><ProtectedRoute roles={OFFICE_ROLES} right="orders"><SupplierPOsPage /></ProtectedRoute></TillOnly>} />
          <Route path="/suppliers/invoices/new" element={<TillOnly what="Прихідна накладна"><ProtectedRoute roles={RECEIVING_ROLES}><InvoiceFormPage /></ProtectedRoute></TillOnly>} />
          <Route path="/suppliers/invoices/:id" element={<TillOnly what="Прихідна накладна"><ProtectedRoute roles={RECEIVING_ROLES}><InvoiceDetailPage /></ProtectedRoute></TillOnly>} />
          <Route path="/suppliers/invoices/:id/edit" element={<TillOnly what="Редагування накладної"><ProtectedRoute roles={RECEIVING_ROLES}><InvoiceFormPage /></ProtectedRoute></TillOnly>} />

          <Route path="/staff"          element={<TillOnly what="Працівники" offline={<StaffSecretsOffline />}><ProtectedRoute roles={ADMIN_ROLES}><StaffPage /></ProtectedRoute></TillOnly>} />
          
          <Route path="/internal"       element={<TillOnly what="Внутрішнє споживання"><ProtectedRoute roles={TEAM_WORK_ROLES}><InternalConsumptionsPage /></ProtectedRoute></TillOnly>} />
          <Route path="/settings/channels" element={<TillOnly what="Канали"><ProtectedRoute roles={ADMIN_ROLES}><SettingsChannels /></ProtectedRoute></TillOnly>} />
          <Route path="/labels"  element={<TillOnly what="Дизайнер етикеток" remote={false}><ProtectedRoute roles={ADMIN_ROLES}><LabelDesigner /></ProtectedRoute></TillOnly>} />
          <Route path="/auto-purchase"   element={<TillOnly what="Автозакупівля"><ProtectedRoute roles={TEAM_WORK_ROLES}><AutoPurchasePage /></ProtectedRoute></TillOnly>} />
          <Route path="/audit"           element={<TillOnly what="Журнал дій"><ProtectedRoute roles={ADMIN_ROLES}><AuditLogPage /></ProtectedRoute></TillOnly>} />
          <Route path="/settings/templates" element={<TillOnly what="Шаблони"><ProtectedRoute roles={ADMIN_ROLES}><TemplateEditor /></ProtectedRoute></TillOnly>} />
          <Route path="/notifications"  element={<TillOnly what="Сповіщення"><ProtectedRoute roles={OFFICE_ROLES}><InboxPage /></ProtectedRoute></TillOnly>} />
          {/* 25.11.2026 (слово власника): «Перевірка каталогу» більше не потрібна — усе робить ШІ-помічник; старі посилання ведуть туди. */}
          <Route path="/ai-agent" element={<Navigate to="/ai-assistant" replace />} />
          <Route path="/admin/catalog-cleanup" element={<TillOnly what="Очищення номенклатури" remote={false}><ProtectedRoute roles={TEAM_WORK_ROLES}><CatalogCleanupPage /></ProtectedRoute></TillOnly>} />
          <Route path="/ai-assistant"   element={<TillOnly what="ШІ-помічник"><ProtectedRoute roles={AI_ASSISTANT_ROLES}><AiAssistantPage /></ProtectedRoute></TillOnly>} />

          <Route path="/inventory"               element={<TillOnly what="Ревізія"><ProtectedRoute roles={INVENTORY_COUNTER_ROLES}><InventoryPage /></ProtectedRoute></TillOnly>} />
          <Route path="/inventory/picking"       element={<TillOnly what="Збірка замовлень"><ProtectedRoute roles={STOCK_WORK_ROLES}><WarehousePicking /></ProtectedRoute></TillOnly>} />
          <Route path="/inventory/:id"          element={<TillOnly what="Ревізія"><ProtectedRoute roles={INVENTORY_COUNTER_ROLES}><ActiveSession /></ProtectedRoute></TillOnly>} />
          <Route path="/inventory/reserves"      element={<TillOnly what="Резерви"><ProtectedRoute roles={STOCK_WORK_ROLES}><ReservesList /></ProtectedRoute></TillOnly>} />
          <Route path="/inventory/movements"     element={<TillOnly what="Переміщення складу"><ProtectedRoute roles={STOCK_WORK_ROLES}><WarehouseMovementPage /></ProtectedRoute></TillOnly>} />
          <Route path="/inventory/writeoffs"     element={<TillOnly what="Списання"><ProtectedRoute roles={WAREHOUSE_ROLES} right="writeoffs"><WriteoffsPage /></ProtectedRoute></TillOnly>} />
          <Route path="/inventory/writeoffs/new" element={<TillOnly what="Списання"><ProtectedRoute roles={WAREHOUSE_ROLES} right="writeoffs"><WriteoffFormPage /></ProtectedRoute></TillOnly>} />
          <Route path="/inventory/writeoffs/:id" element={<TillOnly what="Списання"><ProtectedRoute roles={WAREHOUSE_ROLES} right="writeoffs"><WriteoffDetailPage /></ProtectedRoute></TillOnly>} />

          {/* Чат-боти — окремий розділ (той самий компонент у режимі chatMode) */}
          <Route path="/chats" element={<TillOnly what="Замовлення"><ProtectedRoute roles={OFFICE_ROLES} right="orders"><OrdersPage /></ProtectedRoute></TillOnly>} />
          <Route path="/orders"          element={<ProtectedRoute roles={OFFICE_ROLES} right="orders"><MainPcWhenOnline view={<OrdersViewPage />}><OrdersPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/orders/new"      element={<ProtectedRoute roles={OFFICE_ROLES} right="orders"><MainPcWhenOnline view={<WebOrderFormPage />}><OrderFormPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/orders/:id/add"  element={<ProtectedRoute roles={OFFICE_ROLES} right="orders"><MainPcWhenOnline view={<WebOrderAppendPage />}><OrderDetailPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/orders/:id"      element={<ProtectedRoute roles={OFFICE_ROLES} right="orders"><MainPcWhenOnline view={<OrdersViewPage />}><OrderDetailPage /></MainPcWhenOnline></ProtectedRoute>} />
          <Route path="/orders/:id/edit" element={<TillOnly what="Редагування замовлення"><ProtectedRoute roles={OFFICE_ROLES} right="orders"><OrderFormPage /></ProtectedRoute></TillOnly>} />

          <Route path="/quotes"          element={<Navigate to="/orders" replace />} />
          <Route path="/quotes/new"      element={<TillOnly what="Створення прорахунку"><ProtectedRoute roles={OFFICE_ROLES} right="orders"><QuickDraftPage /></ProtectedRoute></TillOnly>} />
          <Route path="/quotes/:id"      element={<TillOnly what="Прорахунок"><ProtectedRoute roles={OFFICE_ROLES} right="orders"><QuickDraftPage /></ProtectedRoute></TillOnly>} />

          <Route path="/" element={<Navigate to="/analytics" replace />} />
          <Route path="*" element={<Navigate to="/analytics" replace />} />
        </Routes>
      </Suspense>
      </AppErrorBoundary>
      {/* 23.11.2026 (план B1): постійний сканер камерою для вебу на телефоні — один на весь застосунок. */}
      <Suspense fallback={null}><LiveCameraScanner /></Suspense>
      {/* 27.11.2026: застосунок на телефоні сам перемикається між інтернетом і Wi-Fi головного ПК. */}
      {isNativeApp() && <Suspense fallback={null}><PhoneWifiKeeper /></Suspense>}
      <ToastContainer />
      <Suspense fallback={null}><CommandPalette /></Suspense>
      </div>
      <DesktopAccessGate />
    </>
  )
}

export default App

