import { remoteBridgeSlot } from './remoteDesktop/slot'
import type { Product } from '@/types/product'
import type { Shift } from '@/types/shift'
import type { Sale } from '@/types/sale'

export type DesktopServerSessionSaveResult =
  | { success: true }
  | { success: false; reason: 'local-session-ended' | 'superseded' }

export type DesktopLanMode = 'standalone' | 'hub' | 'client'

export interface ExternalBackupStatus {
  folder: string | null
  available: boolean
  same_drive: boolean
  last_copy_at: string | null
  last_error: string | null
  stale: boolean
  running: boolean
  copies: Array<{ fileName: string; sizeBytes: number; createdAt: string; sha256: string | null }>
  /** 04.12.2026: касу закрили, свіжа копія ще чекає флешку. Старі збірки цього поля не мають. */
  pending?: boolean
  /** Диски, що з'явились у комп'ютері, — можна вибрати одним натиском (коли флешку не вибрано або її не видно). */
  candidates?: string[]
  /** Скільки фото постачальників уже лежить на цьому ПК (вони теж ідуть на флешку). */
  supplier_photos?: number
}

/** Public first-run metadata: never contains the LAN key or staff/store data. */
export interface DesktopLanFirstRunStatus {
  canPair: boolean
  mode: DesktopLanMode
  configured: boolean
}

export interface DesktopLanDiscoveredHub {
  address: string
  name: string
}

export interface DesktopLanStatus {
  mode: DesktopLanMode
  port: number
  hubAddress: string
  accessKey: string
  allowedUserId: string
  /** 07.12.2026: кілька працівників, яким можна працювати з інших ПК (allowedUserId — перший із них). */
  allowedUserIds?: string[]
  /** 07.12.2026: 'all' (типово) — з інших ПК працюють усі активні працівники; 'list' — лише відмічені. */
  staffAccess?: 'all' | 'list'
  addresses: string[]
  running: boolean
  discovery?: boolean
  connected: boolean
  lastError: string | null
  /** 04.12.2026: ПК менеджера працює з головним ПК через інтернет (у локальній мережі головного не видно). */
  viaInternet?: boolean
}

export interface DesktopLanCheck {
  id: string
  state: 'ok' | 'problem' | 'unknown'
  title: string
  detail: string
}

export interface DesktopLanDiagnosis {
  mode: DesktopLanMode
  ready: boolean
  checks: DesktopLanCheck[]
  firewallCommand: string
  canAllowFirewall: boolean
}

export interface DesktopDatabaseBackup {
  fileName: string
  filePath: string
  sizeBytes: number
  createdAt: string
}

/** Запис журналу проблем каси: один рядок — одна проблема, повтори згорнуті. */
export interface DesktopProblem {
  id: string
  source: 'sync' | 'print' | 'fiscal' | 'database' | 'app'
  code: string
  severity: 'error' | 'warning'
  title: string
  detail: string | null
  entity_type: string | null
  entity_id: string | null
  context: Record<string, unknown> | null
  occurrences: number
  first_seen_at: string
  last_seen_at: string
  resolved_at: string | null
}

export interface DesktopProblemSummary {
  errors: number
  warnings: number
  last_seen_at: string | null
}

export interface DesktopRuntimeInfo {
  build?: { version: string; releaseId: string; builtAt: string; contentHash: string; sourceCommit: string | null; sourceDirty: boolean | null } | null
  databasePath: string
  deviceId: string
  schemaVersion: number
  pendingOperations: number
  lan?: DesktopLanStatus | null
  /** ПК менеджера: нова версія з головного ПК завантажена й встановиться при закритті програми. */
  stagedUpdateReleaseId?: string | null
  /** 25.11.2026: ПК менеджера — стан автооновлення з головного ПК (щоб причину було видно на екрані). */
  lanUpdate?: LanUpdateReport | null
}

export interface LanUpdateReport {
  checkedAt: string | null; error: string | null; installError: string | null; staged: string | null
  outcome: { state?: string; releaseId?: string; message?: string; finishedAt?: string } | null
  portable: boolean; executable: string | null
  /** 28.11.2026: швидкий запуск — копія програми в постійній теці (стан останньої спроби) і чи запущено саме з неї. */
  folder?: { state: 'pending' | 'current' | 'installed' | 'failed'; error?: string; shortcuts?: number } | null
  fastStart?: boolean
  /** 07.12.2026: звідки взято завантажену версію — з головного ПК чи з хмари. */
  source?: 'lan' | 'cloud' | null
}

export interface NegativeStockRow {
  id: string
  sku: string | null
  name: string
  unit: string | null
  qty_on_hand: number
  last_sale_at: string | null
  last_cashier: string | null
}

export interface DesktopProduct {
  matched_barcode?: string
  matched_cross_number?: string
  cross_numbers_count?: number
  id: string
  tenant_id: string
  sku: string
  name: string
  barcode: string | null
  brand_id?: string | null
  brand_name?: string | null
  category_id?: string | null
  category_name?: string | null
  unit: string
  purchase_price: number
  retail_price: number
  qty_on_hand: number
  qty_reserved?: number
  qty_available?: number
  reorder_point?: number
  notes?: string | null
  is_active: number
  is_service: number
  requires_core_return?: number
  core_deposit_amount?: number
  storage_bin: string | null
  is_favorite?: number
  photo_url?: string | null
  specs_json?: string | null
  created_at?: string
  updated_at?: string
}

export interface DesktopCatalogListOptions {
  query?: string
  limit?: number
  offset?: number
  categoryId?: string
  brandId?: string
  lowStock?: boolean
  stockFilter?: 'negative' | 'no_price' | 'in_stock' | ''
  favorites?: boolean
  sortField?: 'sku' | 'name' | 'retail_price' | 'qty_on_hand' | 'brand'
  sortDir?: 'asc' | 'desc'
}

export interface DesktopCatalogListResult {
  data: DesktopProduct[]
  total: number
}
export interface DesktopCheckoutInput {
  debt_approval?: import('@/features/pos/orderDebtApproval').DebtApproval
  client_operation_id?: string
  cashier_id: string
  shift_id?: string | null
  customer_id?: string | null
  manager_id?: string | null
  notes?: string | null
  discount?: number
  bonuses_spent?: number
  is_fiscal?: boolean
  fiscal_number?: string | null
  fiscal_qr_url?: string | null
  items: Array<{
    product_id?: string | null
    description?: string | null
    qty: number
    unit_price?: number
    discount?: number
  }>
  payments: Array<{
    method: 'cash' | 'card' | 'debt' | 'transfer'
    amount: number
    is_fiscal?: boolean
    fiscal_number?: string | null
    bank_auth_code?: string | null
    terminal_rrn?: string | null
  }>
}

export interface DesktopCheckoutResult {
  sale_id: string
  sale_number: string
  total: number
  subtotal: number
  payment_method: 'cash' | 'card' | 'debt' | 'mixed' | 'transfer'
  outbox_sequence: number
}

export interface DesktopBootstrapSnapshot {
  exported_at: string
  tenant_id: string
  reset_required?: boolean
  reset_generation?: number
  reset_at?: string | null
  staff?: unknown[]
  staff_pins?: unknown[]
  categories?: unknown[]
  brands?: unknown[]
  suppliers?: unknown[]
  products?: unknown[]
  product_barcodes?: unknown[]
  product_aliases?: unknown[]
  product_cross_numbers?: unknown[]
  customers?: unknown[]
  customer_vehicles?: unknown[]
  customer_orders?: unknown[]
  deleted_customer_order_ids?: string[]
  customer_order_items?: unknown[]
  order_payments?: unknown[]
  shifts?: unknown[]
  sales?: unknown[]
  sale_items?: unknown[]
  commission_rules?: unknown[]
  salary_payments?: unknown[]
  deleted_salary_payment_ids?: string[]
  cash_operations?: unknown[]
  deleted_cash_operation_ids?: string[]
  customer_returns?: unknown[]
  customer_return_items?: unknown[]
  stock_reserves?: unknown[]
  warehouse_movements?: unknown[]
  writeoffs?: unknown[]
  writeoff_items?: unknown[]
  bonus_transactions?: unknown[]
  customer_deposit_transactions?: unknown[]
  supply_invoices?: unknown[]
  deleted_supply_invoice_ids?: string[]
  supply_invoice_items?: unknown[]
  supplier_payments?: unknown[]
  supplier_price_items?: unknown[]
  supplier_price_imports?: unknown[]
  supplier_catalog_copy?: unknown
  inventory_sessions?: unknown[]
  deleted_inventory_session_ids?: string[]
  inventory_items?: unknown[]
  shop_settings?: Record<string, unknown> | null
  counts?: Record<string, number>
}

export interface DesktopBootstrapImportResult {
  imported_at: string
  tenant_id: string
  counts: Record<string, number>
}

export interface DesktopSyncOutboxOperation {
  sequence: number
  operation_id: string
  tenant_id: string
  device_id: string
  aggregate_type: string
  aggregate_id: string
  operation_type: string
  payload: unknown
  created_at: string
  attempts: number
  last_error: string | null
}

export interface DesktopSyncPushResult {
  sequence: number
  operation_id: string
  status: 'synced' | 'failed' | 'discarded'
  aggregate_id?: string
  error?: string
  error_code?: 'SYNC_RESET_REQUIRED'
  reset_generation?: number
  reset_at?: string
}

export interface DesktopSyncPullState {
  cursor: string | null
  last_success_at: string | null
  last_reference_sync_at: string | null
  reset_generation: number
  last_error: string | null
}

export interface DesktopSyncPullChanges {
  tenant_id?: string
  cursor: string
  staff?: unknown[]
  staff_directory?: unknown[]
  staff_pins?: unknown[]
  reset_required?: boolean
  reset_generation?: number
  reset_at?: string | null
  products?: unknown[]
  deleted_product_ids?: string[]
  customers?: unknown[]
  deleted_customer_ids?: string[]
  suppliers?: unknown[]
  deleted_supplier_ids?: string[]
  categories?: unknown[]
  brands?: unknown[]
  product_barcodes?: unknown[]
  deleted_product_barcode_ids?: string[]
  product_aliases?: unknown[]
  deleted_product_alias_ids?: string[]
  product_cross_numbers?: unknown[]
  deleted_product_cross_number_ids?: string[]
  customer_vehicles?: unknown[]
  deleted_customer_vehicle_ids?: string[]
  deleted_category_ids?: string[]
  deleted_brand_ids?: string[]
  customer_orders?: unknown[]
  deleted_customer_order_ids?: string[]
  customer_order_items?: unknown[]
  order_payments?: unknown[]
  shifts?: unknown[]
  sales?: unknown[]
  sale_items?: unknown[]
  commission_rules?: unknown[]
  salary_payments?: unknown[]
  deleted_salary_payment_ids?: string[]
  cash_operations?: unknown[]
  deleted_cash_operation_ids?: string[]
  customer_returns?: unknown[]
  customer_return_items?: unknown[]
  stock_reserves?: unknown[]
  warehouse_movements?: unknown[]
  writeoffs?: unknown[]
  writeoff_items?: unknown[]
  bonus_transactions?: unknown[]
  customer_deposit_transactions?: unknown[]
  supply_invoices?: unknown[]
  deleted_supply_invoice_ids?: string[]
  supply_invoice_items?: unknown[]
  supplier_payments?: unknown[]
  supplier_price_items?: unknown[]
  supplier_price_imports?: unknown[]
  supplier_catalog_copy?: unknown
  inventory_sessions?: unknown[]
  deleted_inventory_session_ids?: string[]
  inventory_items?: unknown[]
  shop_settings?: Record<string, unknown> | null
  references_included?: boolean
  catalog_structure_snapshot_included?: boolean
  staff_snapshot_included?: boolean
  staff_directory_snapshot_included?: boolean
  commission_rules_snapshot_included?: boolean
  salary_payments_snapshot_included?: boolean
  stock_reserves_snapshot_included?: boolean
}

export interface DesktopSyncPullResult {
  applied_at: string
  cursor: string
  counts: Record<string, number>
}

export interface DesktopSyncStatus {
  cloud_mode?: 'client' | 'local' | 'supabase' | 'server'
  can_configure_cloud?: boolean
  push_last_success_at?: string | null
  /** Щойно створені, ще не відправлені. */
  pending: number
  /** Впали, але ще будуть повторені автоматично. */
  retrying: number
  /** Вичерпали спроби — самі вже не поїдуть, потрібна увага. */
  stuck: number
  total: number
  oldest_created_at: string | null
  last_error: string | null
  pull_last_success_at: string | null
  pull_last_error: string | null
}

/** Операція, що вичерпала спроби. Показується людині в «Не синхронізовано». */
export interface DesktopSyncStuckOperation {
  sequence: number
  operation_id: string
  aggregate_type: string
  aggregate_id: string
  operation_type: string
  created_at: string
  attempts: number
  last_error: string | null
}

export interface DesktopFiscalConfig {
  enabled: boolean
  cashalotDir: string
  fiscalNumberRRO: string
  certificateDir: string | null
  hasPassword: boolean
  comRegistered: boolean
  /** Чи знайдено CashalotApi64.dll у вказаній папці. */
  dllFound: boolean
}

export interface DesktopFiscalConfigUpdate {
  enabled?: boolean
  cashalotDir?: string
  fiscalNumberRRO?: string
  certificateDir?: string | null
  keyPassword?: string | null
}

export interface DesktopFiscalResult {
  Return?: boolean
  Description?: string
  JsonVal?: string
  ReceiptFiscalNum?: string
  ReceiptLocalNum?: string
  ShiftID?: string
  OfflineMode?: boolean
  FSKOReceiptLink?: string
  CashalotReceiptLink?: string
  Type?: number
  Value?: unknown
}

export interface DesktopFiscalCheckItem {
  name: string
  vendor_code: string
  barcode?: string | null
  unit?: string | null
  qty: number
  unit_price: number
  amount: number
  discount?: number
  is_service?: boolean
}

export interface DesktopFiscalCheckPay {
  cash: number
  card: number
  bank?: number
  check_total: number
  auth_code?: string | null
  rrn?: string | null
  customer_email?: string | null
}

export type DesktopFiscalSaleIntentState =
  | 'prepared'
  | 'fiscalizing'
  | 'fiscalized'
  | 'unknown'
  | 'completed'

export interface DesktopFiscalSaleRequest {
  operation_id: string
  checkout: DesktopCheckoutInput
  items: DesktopFiscalCheckItem[]
  pay: DesktopFiscalCheckPay
  comment?: string | null
}

export interface DesktopFiscalSaleIntentResult {
  operation_id: string
  state: DesktopFiscalSaleIntentState
  payload_hash: string
  fiscal_result: DesktopFiscalResult | null
  checkout_result: DesktopCheckoutResult | null
  last_error: string | null
}

export interface DesktopFiscalIntentResolution {
  cashalot_checked: boolean
  confirmed_by: string
  reason: string
}

export interface DesktopFiscalReturnIntentScope {
  tenant_id?: string
  cashier_id: string
}

export interface DesktopFiscalReturnIntentResolution extends DesktopFiscalIntentResolution, DesktopFiscalReturnIntentScope {}

export interface DesktopFiscalReturnIntentCancelInput extends DesktopFiscalReturnIntentScope {
  confirmed_by: string
  reason: string
}

export interface DesktopUnresolvedFiscalReturnIntent {
  operation_id: string
  tenant_id: string
  cashier_id: string
  state: Exclude<DesktopFiscalSaleIntentState, 'completed'>
  sale_id: string | null
  sale_number: string | null
  refund_kopecks: number
  refund_method: string
  item_count: number
  fiscal_number: string | null
  last_error: string | null
  created_at: string
  updated_at: string
  can_cancel: boolean
}

export interface DesktopFiscalReturnRequest {
  operation_id: string
  return_input: Record<string, unknown>
  items: DesktopFiscalCheckItem[]
  pay: DesktopFiscalCheckPay
  original_fiscal_number: string
}

export interface DesktopFiscalReturnProcessResult {
  intent: DesktopFiscalSaleIntentResult
  data: any
}

/** 22.11.2026: стан зв'язку головного ПК із сервером власним ключем (працює й на екрані входу). */
export interface TillLinkStatus {
  registered: boolean
  rejected: boolean
  tenant_id: string | null
  /** На сервері чекають команди, які виконує вікно програми під сесією працівника. */
  commands_pending: boolean
  last_ok_at: string | null
  main_till: boolean
}

/** 07.12.2026 (пакет 181): доступи постачальників, якими головний ПК ходить до них сам (без сервера). */
export type SupplierAccessProvider = 'autotechnics' | 'omega' | 'gpl' | 'elit'
export interface SupplierAccessAnswer {
  main_till: boolean
  protected_storage: boolean
  feeds?: Record<string, { message: string; error?: boolean }>
  providers: Array<{ provider: SupplierAccessProvider; saved: boolean; hint: string | null; saved_at: string | null }>
  live: { last_ok_at: string | null; last_error: string | null; last_error_at: string | null }
}

export interface ForsageDesktopBridge {
  /** 07.12.2026: лише на головному ПК і лише власнику; старі збірки цього не мають. */
  supplierAccess?: {
    status: () => Promise<SupplierAccessAnswer>
    save: (input: { provider: SupplierAccessProvider; key?: string; login?: string; password?: string }) => Promise<SupplierAccessAnswer>
    remove: (input: { provider: SupplierAccessProvider }) => Promise<SupplierAccessAnswer>
  }
  /** 30.11.2026: товари постачальників (лише читання) — і з ПК менеджера, через головний ПК. null — цим шляхом не можна. */
  supplierOffers?: {
    get: (input: { kind: 'search' | 'crosses' | 'details' | 'by-barcode' | 'barcode-price'; q: string }) => Promise<{ status: number; content_type: string; text: string } | null>
    /** 04.12.2026: фото товару постачальника з диска головного ПК (без інтернету). null — на диску його немає. Старі збірки цього не мають. */
    photo?: (input: { url: string }) => Promise<{ data_url: string } | null>
  }
  link?: {
    status: () => Promise<TillLinkStatus>
    wake: () => Promise<TillLinkStatus>
    register: (token: string) => Promise<TillLinkStatus>
    commandsTaken: () => Promise<void>
    /** 23.11.2026: передати зміни каси на сервер ключем ПК. null — ключа ще немає (тоді вікно надсилає своєю сесією). */
    configureCloud?: () => Promise<boolean>
    pushOutbox?: () => Promise<{ pushed: number; failed: number; pending: number; resetRequired: boolean } | null>
    /** 24.11.2026: запит помічника ключем головного ПК (без пароля працівника). null — ключа немає або це не головний ПК. */
    assistant?: (input: { method: string; path: string; body?: string }) => Promise<{ status: number; content_type: string; text: string } | null>
  }
  diagnostics?: {
    reportError: (kind: 'renderer-error' | 'renderer-rejection', message: string, stack: string) => void
    onAudioUnavailable?: (listener: () => void) => () => void
  }
  auth?: {
    login: (phone: string, password: string) => Promise<{ id: string; tenant_id: string; full_name: string; role: string; phone: string; email: string; is_active: boolean; created_at?: string }>
    /** Вхід касира лише паролем (головний ПК). Старі збірки цього не мають. */
    loginByPassword?: (password: string) => Promise<{ id: string; tenant_id: string; full_name: string; role: string; phone: string; email: string; is_active: boolean; created_at?: string }>
    /** Етап 9: хто сьогодні вже входив паролем на цьому ПК і має PIN. */
    pinRoster?: () => Promise<Array<{ id: string; full_name: string; role: string }>>
    /** 22.11.2026: головний ПК виконує запит вебу від імені його працівника. */
    executeWebRequest?: (userId: string, channel: string, args: unknown[]) => Promise<unknown>
    loginByPin?: (pin: string) => Promise<{ id: string; tenant_id: string; full_name: string; role: string; phone: string; email: string; is_active: boolean; created_at?: string }>
    loginOnline: (phone: string, password: string) => Promise<{ user: { id: string; tenant_id: string; full_name: string; role: string; phone: string; email: string; is_active: boolean; created_at?: string }; access_token: string; refresh_token: string; expires_in: number }>
    logout: () => Promise<{ success: true }>
    rememberedStatus?: () => Promise<{ phone?: string; name?: string; expiresAt?: number; locked: boolean; available: boolean }>
    restore?: () => Promise<{ id:string; tenant_id:string; role:string; phone:string; full_name:string; email:string; is_active:boolean } | null>
    saveServerSession?: (tokens: {access_token:string;refresh_token:string}) => Promise<DesktopServerSessionSaveResult>
    restoreServerSession?: () => Promise<{access_token:string;refresh_token:string} | null>
  }
  getRuntimeInfo: () => Promise<DesktopRuntimeInfo>
  /** Збірка й режим ПК без входу (екран входу); у старих програмах немає. */
  getBuildInfo?: () => Promise<Pick<DesktopRuntimeInfo, 'build' | 'stagedUpdateReleaseId' | 'lanUpdate'> & { lan?: { mode?: string; viaInternet?: boolean } | null }>
  /** 22.11.2026: повертає клавіатуру в поля після системного вікна confirm/alert. */
  restoreInputFocus?: () => void
  lan?: {
    firstRunStatus?: () => Promise<DesktopLanFirstRunStatus>
    discover?: () => Promise<DesktopLanDiscoveredHub[]>
    // 07.12.2026: або код підключення, або телефон і пароль власника чи адміністратора (головний ПК сам віддає код).
    pair?: (input: { hubAddress: string; accessKey: string; port?: number } | { hubAddress: string; ownerPhone?: string; ownerPassword: string; port?: number }) => Promise<{ mode: 'client'; configured: true }>
    getStatus: () => Promise<DesktopLanStatus>
    update: (input: Partial<Pick<DesktopLanStatus, 'mode' | 'port' | 'hubAddress' | 'accessKey' | 'allowedUserId' | 'allowedUserIds' | 'staffAccess'>>) => Promise<DesktopLanStatus>
    test: () => Promise<DesktopLanStatus>
    diagnose?: () => Promise<DesktopLanDiagnosis>
    allowFirewall?: () => Promise<DesktopLanDiagnosis>
    /** 27.11.2026: телефони через Wi-Fi — код і адреса для QR-коду (лише головний ПК, власник/адміністратор). */
    phoneAccess?: () => Promise<DesktopPhoneAccess>
    setPhoneAccess?: (action: 'enable' | 'rotate' | 'disable') => Promise<DesktopPhoneAccess>
    /** 28.11.2026: ПК менеджера — закрити, поставити завантажену версію й відкрити знову. У старій програмі немає. */
    updateNow?: () => Promise<{ closing: boolean }>
  }
  problems?: {
    list: (options?: { includeResolved?: boolean; limit?: number }) => Promise<DesktopProblem[]>
    summary: () => Promise<DesktopProblemSummary>
    resolve: (id: string) => Promise<{ ok: true }>
    resolveAll: () => Promise<{ resolved: number }>
    export: () => Promise<{ path: string }>
  }
  backupNow: () => Promise<string>
  shiftBackups?: {
    pending: () => Promise<Array<{ id: string; tenant_id: string; device_id: string; closed_at: string; captured_at: string; sha256: string; size_bytes: number; format?: 'gz' | 'zst'; parts?: number; part_sha256s?: string[] }>>
    status: () => Promise<Array<{ id: string; closed_at: string; captured_at: string | null; export_directory: string | null; local_ready?: boolean; exports_ready?: boolean; local_error: string | null; cloud_error: string | null; cloud_completed_at: string | null }>>
    upload: (id: string, url: string, part?: number) => Promise<{ ok: true }>
    confirmed: (id: string, sha: string) => Promise<void>
    failed: (id: string, message: string) => Promise<void>
  }
  listBackups?: () => Promise<DesktopDatabaseBackup[]>
  /** Ставить копію на місце й перезапускає програму — відповіді можна не чекати. */
  restoreBackup?: (fileName: string) => Promise<DesktopDatabaseBackup>
  /** Аварійне відновлення: скачати перевірену хмарну копію у папку копій цього ПК (заміна бази — restoreBackup). */
  fetchCloudBackup?: (request: { url: string; tenant_id: string; device_id: string; id: string; sha256: string; size_bytes: number; format?: 'gz' | 'zst'; urls?: string[] }) => Promise<{ fileName: string; sizeBytes: number }>
  /** Друга копія на флешці / зовнішньому диску. */
  externalBackup?: {
    status: () => Promise<ExternalBackupStatus>
    choose: () => Promise<ExternalBackupStatus>
    /** Вибрати диск зі списку candidates без вікна вибору папки. */
    use?: (drive: string) => Promise<ExternalBackupStatus>
    clear: () => Promise<ExternalBackupStatus>
    run: () => Promise<ExternalBackupStatus>
    importCopy: (fileName: string) => Promise<{ fileName: string; sizeBytes: number }>
  }
  catalog: {
    agentScan?: (input: { min_markup: number }) => Promise<any>
    cleanupScan?: () => Promise<import('../features/admin/catalogCleanupModel').CleanupScan>
    cleanupPreview?: (input: { target_id: string; source_ids: string[]; stock_review: 'pending' | 'checked' }) => Promise<import('../features/admin/catalogCleanupModel').CleanupPreview>
    cleanupApply?: (input: import('../features/admin/catalogCleanupModel').CleanupMergeInput & { operation_id: string }) => Promise<{ operation_id: string; target_id: string; source_ids: string[]; quantity_after: number; backupPath: string }>
    cleanupApplySku?: (input: { operation_id: string; product_id: string; sku: string; preview_fingerprint: string; reason: string }) => Promise<{ updated: number; backupPath: string }>
    cleanupTidyPlan?: () => Promise<import('@/features/admin/catalogTidyModel').TidyPlan>
    cleanupTidyApply?: (input: import('@/features/admin/catalogTidyModel').TidyApplyInput) => Promise<import('@/features/admin/catalogTidyModel').TidyResult>
    agentApply?: (input: { operation_id: string; items: any[] }) => Promise<{ updated: number; backupPath: string }>
    /** Відбитки карток для запису змін, запропонованих у чаті помічника. Старі збірки цього не мають. */
    agentFingerprints?: (ids: string[]) => Promise<Array<{ product_id: string; fingerprint: string | null; name?: string; category_id?: string | null }>>
    findByBarcode: (barcode: string) => Promise<DesktopProduct | null>
    findById?: (id: string) => Promise<DesktopProduct | null>
    findBySku?: (sku: string) => Promise<DesktopProduct | null>
    listProducts?: (options?: DesktopCatalogListOptions) => Promise<DesktopCatalogListResult>
    listProductBarcodes?: () => Promise<Array<{ product_id: string; barcode: string; is_primary?: number }>>
    listCategories?: () => Promise<Array<{ id: string; name: string; sort_order: number }>>
    listBrands?: () => Promise<Array<{ id: string; name: string; country: string | null }>>
    createCategory?: (name: string, sortOrder?: number) => Promise<{ id: string; name: string; sort_order: number }>
    updateCategory?: (id: string, name: string) => Promise<{ id: string; name: string; sort_order: number }>
    deleteCategory?: (id: string) => Promise<{ ok: true }>
    createBrand?: (name: string, country?: string | null) => Promise<{ id: string; name: string; country: string | null }>
    updateBrand?: (id: string, input: { name?: string; country?: string | null }) => Promise<{ id: string; name: string; country: string | null }>
    deleteBrand?: (id: string) => Promise<{ ok: true }>
    generateBarcode?: () => Promise<string>
    listStaff?: () => Promise<any[]>
    getSettings?: () => Promise<any>
    updateSettings?: (input: any, expected?: Record<string, unknown>) => Promise<any>
    searchProducts: (query: string, limit?: number) => Promise<DesktopProduct[]>
    analytics?: (input: { kind: 'abc' | 'staff'; from: string; to: string; startDate: string; endDate: string }) => Promise<any[]>
    applyBatch?: (input: { operation_id: string; kind: 'import' | 'bulk'; payload: any }) => Promise<any>
    saveProduct?: (product: {
      id: string
      expected_updated_at?: string
      sku: string
      name: string
      unit?: string
      retail_price?: number
      purchase_price?: number
      qty_on_hand?: number
      reorder_point?: number
      notes?: string | null
      brand_id?: string | null
      category_id?: string | null
      is_service?: boolean
      is_active?: boolean
      requires_core_return?: boolean
      core_deposit_amount?: number
      is_favorite?: boolean
      barcode?: string | null
      additional_barcodes?: string[]
      stock_correction?: boolean
      cross_numbers?: string[]
      storage_bin?: string | null
      photo_url?: string | null
      specs?: Record<string, string>
    }, options?: { reuseExistingSku?: boolean }) => Promise<DesktopProduct>
    savePhoto?: (folder: string, bytes: ArrayBuffer) => Promise<string>
    deletePhoto?: (photoUrl: string) => Promise<{ ok: true }>
    /** 23.11.2026: мініатюри фото товарів (96 px) для друкованого бланка замовлення: { product_id: data:/https: адреса }. */
    photoThumbnails?: (productIds: string[]) => Promise<Record<string, string>>
    deleteProduct?: (id: string) => Promise<{ ok: true }>
    listCrossNumbers?: (productId: string) => Promise<Array<{ id: string; number: string; source: string; brand?: string | null }>>
    /** add: номер рядком або { number, brand } — бренд номера зберігається (23.11.2026). */
    changeCrossNumbers?: (productId: string, change: { add?: Array<string | { number: string; brand?: string | null }>; removeId?: string; source?: string }) => Promise<Array<{ id: string; number: string; source: string; brand?: string | null }>>
    listAnalogs?: (productId: string, limit?: number) => Promise<DesktopProduct[]>
    negativeStock?: () => Promise<NegativeStockRow[]>
    listPopular: (limit?: number) => Promise<DesktopProduct[]>
  }
  supplierCatalog?: {
    importOperationIds?: boolean
    resolveImport?: (operationId: string) => Promise<{ status: 'committed'; result: { success: true; importId: string } } | { status: 'not_committed' }>
    list: (options?: {
      tenant_id?: string
      query?: string
      supplier_id?: string | null
      page?: number
      limit?: number
    }) => Promise<{ data: any[]; pagination: { page: number; limit: number; total: number } }>
    listImports: (tenantId?: string, limit?: number) => Promise<any[]>
    getImport: (id: string, tenantId?: string) => Promise<any | null>
    create: (input: any) => Promise<any>
    update: (id: string, input: any, tenantId?: string) => Promise<any>
    delete: (id: string, tenantId?: string) => Promise<{ ok: true }>
    importRows: (filename: string, rows: any[], options: any) => Promise<{ success: true; importId: string }>
  }
  staff?: {
      listUsers: (includeArchived?: boolean) => Promise<any[]>
      restoreUser?: (id: string) => Promise<any>
      saveSettings?: (id: string, input: any, rules: any[]) => Promise<any>
    saveServerUser: (input: any, password?: string) => Promise<any>
    updateUser: (id: string, input: any) => Promise<any>
    deleteUser: (id: string) => Promise<{ ok: true }>
    saveServerPassword: (id: string, password: string) => Promise<{ success: true }>
    /** 21.11.2026: менеджери, яким власник дозволив продавати (лише головний ПК). */
    saleAccess?: () => Promise<string[]>
    setSaleAccess?: (id: string, enabled: boolean) => Promise<string[]>
    /** 23.11.2026: касири, яким власник дозволив працювати через веб (лише головний ПК). */
    webAccess?: () => Promise<string[]>
    setWebAccess?: (id: string, enabled: boolean) => Promise<string[]>
    /** 24.11.2026: права працівника перемикачами (замовлення, закупівельні ціни, звіти) — зберігає головний ПК. */
    rights?: () => Promise<Record<string, { orders: boolean; purchase_prices: boolean; reports: boolean; writeoffs?: boolean; inventory_complete?: boolean; receiving?: boolean }>>
    /** 24.11.2026 (план C9): стиснення старого журналу відправлених операцій (лише власник, головний ПК). */
    outboxPreview?: () => Promise<{ rows: number; bytes: number; older_than: string; journal_rows: number; journal_bytes: number }>
    outboxCompact?: () => Promise<{ rows: number; bytes: number }>
    setRight?: (id: string, right: string, enabled: boolean) => Promise<{ orders: boolean; purchase_prices: boolean; reports: boolean; writeoffs?: boolean; inventory_complete?: boolean; receiving?: boolean }>
    myRights?: () => Promise<{ orders: boolean; purchase_prices: boolean; reports: boolean; writeoffs?: boolean; inventory_complete?: boolean; receiving?: boolean; order_payments?: boolean; order_debt?: boolean; order_issue?: boolean; adjust_debt?: boolean; order_picking?: boolean; order_issue_preflight?: boolean }>
    /** 22.11.2026: менеджери, яким власник дозволив лише приймати задаток за замовленнями. */
    depositAccess?: () => Promise<string[]>
    setDepositAccess?: (id: string, enabled: boolean) => Promise<string[]>
    /** 22.11.2026: особиста ціна працівника — відсоток або «за закупкою» (лише головний ПК). */
    employeePricing?: () => Promise<Record<string, { mode: 'pct'; pct: number } | { mode: 'cost' }>>
    setEmployeePricing?: (id: string, value: { mode: 'pct'; pct: number } | { mode: 'cost' } | null) => Promise<Record<string, { mode: 'pct'; pct: number } | { mode: 'cost' }>>
    setPin: (userId: string, pin: string) => Promise<{ success: true }>
    /** 22.11.2026: PIN/пароль, змінений у вебі без головного ПК (лише хеш, автор — із команди сервера). */
    applyRemoteSecret?: (requestedBy: string, payload: unknown) => Promise<{ success: true }>
    verifyPin: (userId: string, pin: string) => Promise<{ valid: boolean; error?: string }>
    listCommissionRules: () => Promise<any[]>
    createCommissionRule: (input: any) => Promise<any>
    deleteCommissionRule: (id: string) => Promise<{ ok: true }>
    listSalary: (input?: any) => Promise<any[]>
    salarySummary: (period?: string) => Promise<any[]>
    dailySummary: (workDate?: string) => Promise<any[]>
    tireServiceReport: (workDate?: string) => Promise<any>
    tireCashHandover: (input: any) => Promise<any>
    createSalary: (input: any) => Promise<any>
    dailyPayout: (input: any) => Promise<any>
    payoutList?: (workDate?: string) => Promise<any[]>
    resolveOperation?: (kind: 'salary' | 'daily-salary', operationId: string) => Promise<{ status: 'committed'; result: any } | { status: 'not_committed' }>
    deleteSalary: (id: string) => Promise<{ success: true }>
  }
  warehouse?: {
    listConsumptions: (input: { month: string }) => Promise<any>
    createConsumption: (input: any) => Promise<any>
    listMovements: (input?: any) => Promise<any>
    createMovement: (input: any) => Promise<any>
    listReserves: (tenantId?: string) => Promise<any[]>
    createReserve: (input: any) => Promise<any>
    releaseReserve: (id: string, tenantId?: string) => Promise<{ ok: true }>
    writeoffsSummary?: (input: { month: string }) => Promise<unknown>
    listWriteoffs: (input?: any) => Promise<any>
    getWriteoff: (id: string, tenantId?: string) => Promise<any>
    resolveOperation?: (kind: 'movement' | 'reserve' | 'consumption', id: string) => Promise<{ status: 'committed'; result: any } | { status: 'not_committed' }>
    getWriteoffByOperation?: (id: string) => Promise<any | null>
    createWriteoff: (input: any) => Promise<any>
  }
  purchases?: {
    listRules: () => Promise<any[]>
    createRule: (input: any) => Promise<any>
    deleteRule: (id: string) => Promise<any>
    suggestions: () => Promise<any[]>
    generateInvoices: (input: any) => Promise<any>
    supplierNeeds: () => Promise<any[]>
    /** 24.11.2026: товари з низьким залишком за постачальниками. У старій програмі цього немає. */
    restockNeeds?: () => Promise<any[]>
    /** 11.12.2026: у кого купували товар — остання проведена накладна кожного постачальника. У старій програмі цього немає. */
    productSuppliers?: (ids: string[]) => Promise<Array<{ product_id: string; supplier_id: string; supplier_name: string; purchase_price: number; received_at: string }>>
  }
  inventory?: {
    scanOperationIds?: boolean
    listSessions: (input?: { tenant_id?: string; page?: number; per_page?: number }) => Promise<{ data: any[]; pagination: { page: number; per_page: number; total: number; total_pages: number } }>
    createSession: (input: { tenant_id?: string; name: string; created_by?: string | null; created_at?: string | null }) => Promise<any>
    startSession: (sessionId: string, input?: { tenant_id?: string; user_id?: string | null }) => Promise<any>
    deleteSession: (sessionId: string, tenantId?: string) => Promise<any>
    getSession: (sessionId: string, input?: { tenant_id?: string; user_id?: string }) => Promise<any>
    findProduct: (sessionId: string, input: { tenant_id?: string; code?: string; product_id?: string }) => Promise<any>
    count: (sessionId: string, input: any) => Promise<any>
    createProduct?: (sessionId: string, input: any) => Promise<any>
    scan: (sessionId: string, input: any) => Promise<any>
    setItemQty: (sessionId: string, itemId: string, input: { tenant_id?: string; counted_stock: number; expected_revision?: string }) => Promise<any>
    removeItem: (sessionId: string, itemId: string, tenantId?: string, expectedRevision?: string) => Promise<{ ok: true }>
    labels: (sessionId: string, tenantId?: string) => Promise<any[]>
    applyPrice: (sessionId: string, input: { tenant_id?: string; product_id: string; retail_price: number; expected_price?: number }) => Promise<any>
    updateProducts?: (sessionId: string, input: { edits: Array<{ product_id: string; values: Partial<Record<'name' | 'sku' | 'retail_price' | 'purchase_price', string | number>>; base: Partial<Record<'name' | 'sku' | 'retail_price' | 'purchase_price', string | number>> }> }) => Promise<any[]>
    complete: (sessionId: string, input?: { tenant_id?: string; user_id?: string | null; expected_revision?: string }) => Promise<any>
  }
  /** 17.12.2026: «Журнал дій» з бази головного ПК (features/admin/auditApi.ts). */
  audit?: { list?: (input?: unknown) => Promise<unknown> }
  orders?: {
    count?: (input: { statuses: string[]; picking?: boolean }) => Promise<number>
    /** 12.12.2026: «Аналітика → Замовлення» і плитки «Що потребує уваги» з бази головного ПК (features/analytics/orderAnalyticsModel.ts). */
    analytics?: (input: unknown) => Promise<unknown>
    attention?: () => Promise<unknown>
    offlineStatus?: () => Promise<{ client: boolean; connected: boolean; pending: number; blocked: number; lastError: string | null; pending_customers?: number; customer_error?: string; customer_conflicts?: Array<{ id: string; name: string; phone: string; message: string; editable: boolean; orders: number }>; copy_at?: string | null; catalog_at?: string | null }>
    discardOffline?: (id: string) => Promise<{ success: true }>
    resolveCustomer?: (input: { id: string; action: 'correct' | 'discard' | 'link' | 'retry'; phone?: string; targetId?: string }) => Promise<void>
    retryOffline?: (id: string) => Promise<void>
    listReady: (input?: { tenant_id?: string; search?: string; customer_id?: string; limit?: number; offset?: number }) => Promise<any[]>
    list?: (input?: any) => Promise<any[]>
    save?: (input: any, id?: string) => Promise<any>
    getSaveResult?: (operationId: string, id?: string) => Promise<any | null>
    delete?: (id: string, tenantId?: string) => Promise<{ success: true }>
    updateStatus?: (id: string, status: string, tenantId?: string, expected?: string) => Promise<any>
    updateItemStatus?: (orderId: string, itemId: string, status: string, tenantId?: string, expectedUpdatedAt?: string) => Promise<any>
    setPickupCell?: (orderId: string, cell: string, expectedUpdatedAt: string) => Promise<import('@/features/inventory/pickingApi').EnrichedCustomerOrder>
    confirmPackages?: (orderId: string, expectedUpdatedAt: string) => Promise<import('@/features/inventory/pickingApi').EnrichedCustomerOrder>
    linkProduct?: (orderId: string, itemId: string, input: {
      expected_updated_at: string; product_id?: string; expected_product_updated_at?: string
      create?: boolean; sku?: string; allow_waiting?: boolean
    }) => Promise<{ order: import('@/features/inventory/pickingApi').EnrichedCustomerOrder; awaiting_invoice: boolean; created: boolean }>
    cancel?: (id: string, input?: any) => Promise<any>
    pendingItems?: (supplierId: string, tenantId?: string) => Promise<any[]>
    bulkArrival?: (itemIds: string[], tenantId?: string, expected?: {order_id:string;expected_updated_at:string}) => Promise<{ updated: number }>
    /** 23.11.2026 (план C3): позиції відкритих замовлень, які ще треба замовити в постачальника. */
    supplierLines?: () => Promise<Array<{ item_id: string; order_id: string; order_number: number; name: string; sku: string | null; qty: number
      supplier_id: string | null; supplier_name: string | null; customer_name: string | null; customer_phone: string | null; created_at: string
      /** 29.11.2026 (пакет 7): стара каса цих полів не дає — тоді рядок без постачальника йде в «не вказано». */
      product_id?: string | null; last_supplier_id?: string | null; last_supplier_name?: string | null }>>
    bulkOrdered?: (itemIds: string[]) => Promise<{ updated: number }>
    /** 24.11.2026 (план C2): скасувати всі замовлення (і заведених клієнтів) одного завантаження блокнота. */
    cancelNotebookBatch?: (input: { order_ids: string[]; customer_ids: string[] }) => Promise<{ orders: number; customers: number; kept_customers: number }>
    /** 24.11.2026 (план C2): мініатюри позицій замовлення { позиція: картинка }. */
    itemPhotos?: (orderId: string) => Promise<Record<string, string>>
    /** 22.11.2026: довідник запчастин «під замовлення» — те, що вже замовляли клієнтам (ціни в копійках). */
    suggestParts?: (query: string) => Promise<Array<{ name: string; sku: string; buy_price: number; sell_price: number; supplier_id: string | null; supplier_name: string | null; last_used_at: string; photo?: string | null }>>
    /** 22.11.2026: проведена накладна відмічає «прибуло» в замовленнях і повертає список «кому подзвонити». */
    arrivalFromInvoice?: (invoiceId: string) => Promise<{
      orders: Array<{ updated_at?:string; order_id: string; order_number: number; customer_name: string | null; customer_phone: string | null; items: Array<{ name: string; qty: number }>; complete: boolean }>
      shortages: Array<{ order_number: number; name: string; needed: number; available: number }>
      already_applied: boolean
    }>
    get: (id: string, tenantId?: string) => Promise<any | null>
    listPayments: (orderId: string, tenantId?: string) => Promise<any[]>
    listPaymentsByPeriod?: (input?: { date_from?: string; date_to?: string; shift_id?: string }) => Promise<any[]>
    addPayment: (orderId: string, input: any) => Promise<any>
    complete: (orderId: string, input?: any) => Promise<any>
    /** 25.11.2026: видача без прийому грошей; неоплачене — борг клієнта (лише на касі й ПК менеджера). */
    partialIssue?: (orderId: string, request: unknown) => Promise<{
      plan: { token: string; currentDebt: number; debtLimit: number | null; total: number; discount: number; paid: number; due: number; surplus: number; rest: number; restCount: number; bonus: number; deposit: number }
      receipt?: { sale_id: string; rest_order_id?: string; rest_order_number: number; debt_amount?: number; moved_to_account?: number }
    }>
    handOver?: (orderId: string, itemIds?: string[], approval?: import('@/features/pos/orderDebtApproval').DebtApproval) => Promise<{ data: { success: true; sale_id: string; sale_number: string; debt_amount?: number; moved_to_account?: number; rest_order_id?: string; rest_order_number?: number } }>
  }
  supply?: {
    listSuppliers?: (input?: any) => Promise<any>
    getSupplier?: (id: string, tenantId?: string) => Promise<any>
    saveSupplier?: (input: any, id?: string) => Promise<any>
    deleteSupplier?: (id: string, tenantId?: string) => Promise<{ ok: true }>
    mergeSuppliers?: (primaryId: string, duplicateId: string, tenantId?: string) => Promise<any>
    getDebts?: (tenantId?: string) => Promise<any>
    listInvoices: (input?: any) => Promise<any>
    getInvoice: (id: string, tenantId?: string) => Promise<any>
    createInvoice: (input: any) => Promise<any>
    commitReceiving?: (input: any) => Promise<any>
    /** Заздалегідь будує довідник перевірки накладної. Старі збірки цього не мають. */
    prewarmInvoiceCheck?: () => Promise<{ ok: true }>
    previewInvoiceFromAi?: (input: { rows: Array<Record<string, unknown>>; operation_id?: string }) => Promise<Array<{
      name: string; source_name: string; brand: string; product_id: string | null
      status: 'matched' | 'review' | 'new'; reason: string; validation_errors?: string[]; already_saved?: boolean; invoice_id?: string
      unit_as_card?: string
      candidates: Array<{ id: string; name: string; sku: string; barcode: string | null; brand: string | null; unit?: string | null; retail_price?: number; category_id?: string | null; storage_bin?: string | null; photo_url?: string | null }>
    }>>
    createInvoiceFromAi?: (input: { operation_id?: string; tenant_id?: string; supplier_id?: string | null; supplier_name?: string | null; invoice_number?: string | null; notes?: string | null; rows: Array<Record<string, unknown>> }) => Promise<{
      invoice: any
      matched: number
      created: number
      unresolved: Array<{ name: string; sku: string; needs_barcode: true; needs_category: boolean }>
      draft_items: Array<Record<string, unknown>>
    }>
    updateInvoice: (id: string, input: any) => Promise<any>
    payInvoice: (id: string, input: any) => Promise<any>
    postInvoice: (id: string, input?: any) => Promise<any>
    cancelInvoice: (id: string, tenantId?: string, expectedRevision?: string) => Promise<any>
    deleteInvoice: (id: string, tenantId?: string, expectedRevision?: string) => Promise<void>
  }
  pos: {
    openShift: (input: { cashier_id: string; opening_cash?: number; notes?: string | null }) => Promise<string>
    getOpenShift: (cashierId: string) => Promise<Shift | null>
    /** Відкриті зміни всіх касирів. Старі збірки цього не мають. */
    listOpenShifts?: () => Promise<Array<{ id: string; cashier_id: string; cashier_name: string | null; opened_at: string; expected_cash?: number }>>
    /** 21.11.2026: команди з вебу «показати/закрити зміну» — від імені власника чи адміна, який їх поставив. */
    remoteShifts?: (requestedBy: string) => Promise<Array<{ id: string; cashier_id: string; cashier_name: string | null; opened_at: string; expected_cash: number }>>
    remoteCloseShift?: (requestedBy: string, input: { shift_id: string; cashier_id: string; actual_amount: number; comment: string }) => Promise<{ ok: true; id: string }>
    checkout: (input: DesktopCheckoutInput) => Promise<DesktopCheckoutResult>
    listSales?: (input?: any) => Promise<any>
    dashboardSummary?: (input: { tenant_id?: string; date_from: string; date_to: string }) => Promise<any>
    soldItemsReport?: (input: { tenant_id?: string; date_from: string; date_to: string }) => Promise<any[]>
    salesPeriodReport?: (input: { tenant_id?: string; date_from: string; date_to: string }) => Promise<unknown>
    /** 09.12.2026: «Аналітика → Контроль» з бази головного ПК (features/analytics/controlReportLocal.ts). */
    controlReport?: (input: unknown) => Promise<unknown>
    listReturns?: (input?: any) => Promise<any>
    getReturn?: (id: string, tenantId?: string) => Promise<any>
    getReturnByOperation?: (id: string) => Promise<any | null>
    getSaleForReturn?: (saleId: string, tenantId?: string) => Promise<any>
    createReturn?: (input: any) => Promise<any>
    refundCoreDeposit?: (input: { sale_item_id: string; refund_id: string }) => Promise<{ data: { sale_id: string; sale_item_id: string; amount: number; replayed: boolean; debt_offset?: number } }>
    getSale?: (id: string, tenantId?: string) => Promise<any>
    calculatePrices?: (items: Array<{ product_id: string; qty: number }>, tenantId?: string) => Promise<any[]>
    suspendSale?: (input: any) => Promise<any>
    listSuspended?: (tenantId?: string) => Promise<any[]>
    resumeSale?: (id: string, tenantId?: string) => Promise<any>
    confirmResumeSale?: (id: string, tenantId?: string) => Promise<any>
    discardSuspendedSale?: (id: string, tenantId?: string) => Promise<any>
    checkSaleAfterPayment?: (shiftId: string, after: string, tenantId?: string) => Promise<any | null>
    listDebtors: (limit?: number) => Promise<Array<{ id: string; card_barcode?: string | null; full_name: string | null; phone: string | null; debt_balance: number; deposit_balance?: number }>>
    searchCustomers?: (input?: { tenant_id?: string; search?: string; has_debt?: boolean; limit?: number }) => Promise<Array<{ id: string; full_name: string | null; phone: string | null; debt_balance: number; deposit_balance?: number }>>
    listCustomers?: (input?: any) => Promise<any>
    findCustomerByBarcode?: (barcode: string) => Promise<any | null>
    /** 23.11.2026 (план B2): пачки штрихкодів для карток клієнтів; «вільна картка» — видана, але ще нічия. */
    cardBatches?: () => Promise<Array<{ id: string; created_at: string; format: 'ean13' | 'digits10'; count: number; linked: number }>>
    cardBatchCodes?: (id: string) => Promise<string[]>
    createCardBatch?: (input: { count: number; format: 'ean13' | 'digits10' }) => Promise<{ id: string; created_at: string; format: 'ean13' | 'digits10'; codes: string[] }>
    isFreeCard?: (code: string) => Promise<boolean>
    getCustomer?: (id: string, tenantId?: string) => Promise<any>
    getCustomerSales?: (id: string, tenantId?: string) => Promise<any[]>
    customerHistory?: (id: string, kind: 'sales'|'deposit'|'debt'|'bonus'|'open-debt', options: { offset?: number; limit?: number; from?: string; to?: string }) => Promise<{ data: any[]; has_more: boolean; customer_id?: string; balance?: number }>
    saveCustomer?: (input: any, id?: string) => Promise<any>
    deleteCustomer?: (id: string, tenantId?: string) => Promise<{ ok: true }>
    mergeCustomers?: (input: { primary_id: string; duplicate_id: string }) => Promise<{ data: any }>
    listCustomerVehicles?: (customerId: string, tenantId?: string) => Promise<any[]>
    saveCustomerVehicle?: (customerId: string, input: any, vehicleId?: string) => Promise<any>
    deleteCustomerVehicle?: (customerId: string, vehicleId: string, tenantId?: string) => Promise<{ ok: true }>
    getCustomerDeposit?: (customerId: string, tenantId?: string) => Promise<{ balance: number; transactions: unknown[] }>
    payDebt?: (input: { operation_id?: string; expected_debt?: number; tenant_id?: string; customer_id: string; amount: number; method: 'cash' | 'card' | 'transfer'; shift_id?: string | null; user_id?: string | null; notes?: string | null }) => Promise<{ data: unknown }>
    adjustDebt?: (input: { operation_id: string; customer_id: string; expected_debt: number; debt_balance: number; reason: string; user_id?: string }) => Promise<{ data: { id: string; debt_balance: number } }>
    addCustomerDeposit?: (input: { operation_id?: string; tenant_id?: string; customer_id: string; amount: number; method: 'cash' | 'card' | 'transfer'; shift_id?: string | null; user_id?: string | null; notes?: string | null }) => Promise<{ data: { balance: number } }>
    payOutCustomerDeposit?: (input: { tenant_id?: string; customer_id: string; payout_id?: string; amount: number; method: 'cash' | 'card' | 'transfer'; shift_id?: string | null; user_id?: string | null; notes?: string | null }) => Promise<{ data: { balance: number; replayed: boolean } }>
    createCashOperation?: (input: any) => Promise<any>
    listCashOperations?: (shiftId: string, tenantId?: string) => Promise<any[]>
    cashOperationSummary?: (shiftId: string, tenantId?: string) => Promise<any>
    /** 26.12.2026: касиру — його зміна, власнику й адміністратору — операції всіх касирів за день. Старі збірки цього не мають. */
    cashJournal?: () => Promise<import('@/types/cashOperation').CashJournal>
    listClosedShifts?: (limit?: number) => Promise<import('@/types/shift').ClosedShift[]>
    expectedCash: (cashierId: string) => Promise<{ opening_cash: number; cash_sales: number; cash_returns: number; cash_in: number; cash_out: number; expected_amount: number } | null>
    shiftReport: (cashierId: string) => Promise<import('@/types/shift').ShiftReport | null>
    reconcile: (cashierId: string, actualAmount: number, comment: string | null) => Promise<{ ok: true }>
    closeShift: (cashierId: string, actualAmount: number, comment: string | null, shiftId: string, keepInDrawer?: number | null) => Promise<{ ok: true; id: string }>
  }
  sync: {
    listPending: (limit?: number) => Promise<DesktopSyncOutboxOperation[]>
    getPullState: () => Promise<DesktopSyncPullState>
    status?: () => Promise<DesktopSyncStatus>
    listStuck?: (limit?: number) => Promise<DesktopSyncStuckOperation[]>
    markPullFailed: (error: string) => Promise<void>
    applyPushResults: (results: DesktopSyncPushResult[]) => Promise<void>
    markBatchFailed: (sequences: number[], error: string) => Promise<void>
  }
  print: {
    html: (html: string, options?: {
      title?: string
      widthMm?: number
      heightMm?: number
      /** Явний принтер Windows — чеки й етикетки не діляться одним пристроєм. */
      deviceName?: string
      printerRole?: 'receipt' | 'label'
      silent?: boolean
      showPreviewWindow?: boolean
      useDriverPaper?: boolean
      strictPageSize?: boolean
    }) => Promise<{ success: true }>
    listPrinters: () => Promise<Array<{ name: string; displayName: string; isDefault: boolean }>>
    labelsTspl: (html: string, options: {
      printerName: string
      widthMm: number
      heightMm: number
      gapMm?: number
      density?: number
      rotate180?: boolean
    }) => Promise<{ success: true; labels: number }>
  }
  fiscal: {
    pickFolder: (defaultPath?: string) => Promise<string | null>
    getConfig: () => Promise<DesktopFiscalConfig>
    setConfig: (update: DesktopFiscalConfigUpdate) => Promise<DesktopFiscalConfig>
    registerCom: () => Promise<{ registered: boolean }>
    status: () => Promise<DesktopFiscalResult>
    openShift: () => Promise<DesktopFiscalResult>
    closeShift: () => Promise<DesktopFiscalResult>
    xReport: () => Promise<DesktopFiscalResult>
    serviceCash: (amount: number, direction: 'in' | 'out') => Promise<DesktopFiscalResult>
    fiscalizeSale: (request: DesktopFiscalSaleRequest) => Promise<DesktopFiscalSaleIntentResult>
    getSaleIntent: (operationId: string) => Promise<DesktopFiscalSaleIntentResult>
    resolveUnknownSale: (operationId: string, resolution: DesktopFiscalIntentResolution) => Promise<DesktopFiscalSaleIntentResult>
    fiscalizeReturn: (request: DesktopFiscalReturnRequest) => Promise<DesktopFiscalReturnProcessResult>
    listUnresolvedReturns: (scope: DesktopFiscalReturnIntentScope) => Promise<DesktopUnresolvedFiscalReturnIntent[]>
    resumeReturn: (operationId: string, scope: DesktopFiscalReturnIntentScope) => Promise<DesktopFiscalReturnProcessResult>
    resolveUnknownReturn: (operationId: string, resolution: DesktopFiscalReturnIntentResolution) => Promise<DesktopFiscalSaleIntentResult>
    cancelPreparedReturn: (
      operationId: string,
      input: DesktopFiscalReturnIntentCancelInput,
    ) => Promise<{ operation_id: string; cancelled: true }>
  }
}

declare global {
  interface Window {
    forsageDesktop?: ForsageDesktopBridge
  }
}

export interface DesktopPhoneAccess { enabled: boolean; key: string | null; addresses: string[]; port: number; hub: boolean }

export function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.forsageDesktop)
}

export function desktopBridge(): ForsageDesktopBridge | null {
  // 22.11.2026: у вебі екран, відкритий через головний ПК, отримує місток до нього (лише поки ПК на зв'язку).
  return typeof window !== 'undefined' ? window.forsageDesktop ?? (remoteBridgeSlot() as ForsageDesktopBridge | null) : null
}

function parseDesktopSpecs(product: DesktopProduct): Record<string, string> | null {
  if (!product.specs_json) return null
  try {
    const parsed = JSON.parse(product.specs_json)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}
export function desktopProductToProduct(product: DesktopProduct): Product {
  const brandId = product.brand_id ?? null
  const brandName = product.brand_name ?? null
  const categoryId = product.category_id ?? null
  const categoryName = product.category_name ?? null

  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    barcode: product.barcode,
    additional_barcodes: product.matched_barcode ? [product.matched_barcode] : null,
    cross_numbers_count: product.cross_numbers_count,
    matched_cross_number: product.matched_cross_number,
    brand_id: brandId,
    category_id: categoryId,
    unit: product.unit,
    purchase_price: product.purchase_price,
    retail_price: product.retail_price,
    qty_on_hand: Number(product.qty_on_hand),
    qty_reserved: Number(product.qty_reserved ?? 0),
    qty_available: Number(product.qty_available ?? (Number(product.qty_on_hand) - Number(product.qty_reserved ?? 0)).toFixed(9)),
    reorder_point: Number(product.reorder_point ?? 0),
    notes: product.notes ?? null,
    is_active: product.is_active === 1,
    is_service: product.is_service === 1,
    requires_core_return: product.requires_core_return === 1,
    core_deposit_amount: Number(product.core_deposit_amount ?? 0),
    storage_bin: product.storage_bin,
    is_favorite: product.is_favorite === 1,
    photo_url: product.photo_url ?? null,
    specs: parseDesktopSpecs(product),
    created_at: product.created_at ?? '',
    updated_at: product.updated_at ?? '',
    brand: brandId || brandName ? { id: brandId ?? '', name: brandName ?? '' } : null,
    category: categoryId || categoryName ? { id: categoryId ?? '', name: categoryName ?? '' } : null,
  }
}

export function desktopCheckoutToSale(
  result: DesktopCheckoutResult,
  input: DesktopCheckoutInput,
  receiptItems: Sale['sale_items'],
): Sale {
  const completedAt = new Date().toISOString()
  const cashAmount = input.payments
    .filter((payment) => payment.method === 'cash')
    .reduce((sum, payment) => sum + payment.amount, 0)
  const cardAmount = input.payments
    .filter((payment) => payment.method === 'card')
    .reduce((sum, payment) => sum + payment.amount, 0)

  return {
    id: result.sale_id,
    sale_number: result.sale_number,
    customer_id: input.customer_id ?? null,
    cashier_id: input.cashier_id,
    manager_id: input.manager_id ?? null,
    shift_id: input.shift_id ?? '',
    status: 'completed',
    subtotal: result.subtotal,
    discount: Math.max(0, result.subtotal - result.total),
    total: result.total,
    payment_method: result.payment_method,
    is_debt: input.payments.some((payment) => payment.method === 'debt'),
    notes: input.notes ?? null,
    completed_at: completedAt,
    is_fiscal: input.is_fiscal === true,
    fiscal_number: input.fiscal_number ?? null,
    fiscal_qr_url: input.fiscal_qr_url ?? null,
    bank_auth_code: input.payments.find((payment) => payment.bank_auth_code)?.bank_auth_code ?? null,
    cash_amount: cashAmount,
    card_amount: cardAmount,
    pickup_cell: null,
    sale_items: receiptItems,
  }
}
