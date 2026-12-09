import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { useAuthStore } from '@/stores/authStore'
import { performCatalogDelete } from '@/features/products/catalogDeletePermissions'
// Єдиний канонічний тип етикетки — з LabelDesigner (повний). import type
// стирається при збірці, тож рантайм-циклу з adminApi не виникає.
import type { LabelSettings } from '@/features/labels/LabelDesigner'

export type { LabelSettings }

// Users
export interface AdminUser {
  id: string
  phone: string
  email: string
  full_name: string
  role: string
  is_active: boolean
  base_rate: number
  rate_period: 'day' | 'month'
  created_at: string
  updated_at?: string
  deleted_at?: string | null
}

export type UserRole = 'owner' | 'admin' | 'manager' | 'cashier' | 'storekeeper' | 'sto_viewer' | 'tire_worker'

export const ROLE_LABELS: Record<UserRole, string> = {
  owner:       'Власник',
  admin:       'Адміністратор',
  manager:     'Менеджер',
  cashier:     'Касир',
  storekeeper: 'Кладовщик',
  sto_viewer:  'СТО (перегляд)',
  tire_worker: '🛞 Шиномонтажник',
}

// Settings
export interface QuickChildItem {
  label: string
  sku: string
  price?: number
}

export interface QuickItemConfig {
  sku: string
  label: string
  emoji?: string
  price?: number
  color?: string
  children?: QuickChildItem[]
  type?: 'static' | 'food_popup'       // static = артикул, food_popup = категорії галереї
  category_ids?: string[]
  category_filter?: string[]            // для food_popup: які категорії показувати
}

export interface MarkupRule {
  minPrice: number
  maxPrice: number
  markupPct: number
}

export interface ShopSettings {
  id: string
  shop_name: string
  shop_address: string | null
  phone: string | null
  max_discount_pct: number
  allow_negative_qty: boolean
  return_days: number
  currency: string
  default_debt_limit_kopecks: number
  label_settings?: LabelSettings
  pos_quick_items?: QuickItemConfig[]
  quick_percents?: number[]
  markup_rules?: MarkupRule[]
  price_rounding_enabled?: boolean
  price_rounding_step?: 50 | 100 | 500 | 1000
  price_rounding_dir?: 'up' | 'down' | 'nearest'
  employee_discount_pct?: number
  vin_decoder_url?: string | null
  vin_decoder_api_key?: string | null
  auto_print_receipt?: boolean
  receipt_width_mm?: 58 | 80
  owner_telegram_chat_id?: number | string | null
  // ПРРО
  prro_enabled:           boolean
  prro_provider:          string   // 'mock' | 'kashalot'
  kashalot_license_key:   string | null
  kashalot_pin:           string | null
  // Банківський термінал
  bank_terminal_enabled:  boolean
  terminal_provider:      string   // 'mock' | 'privatbank'
  privatbank_terminal_ip:   string | null
  privatbank_terminal_port: number | null
  privatbank_merchant_id:   string | null
}

export const adminApi = {
  // Users
  listUsers: async (includeArchived = false) => {
    const staff = desktopBridge()?.staff?.listUsers
    if (includeArchived && staff) return { data: await staff(true) as AdminUser[] }
    const local = desktopBridge()?.catalog.listStaff
    if (local) return { data: await local() as AdminUser[] }
    return api.get<{ data: AdminUser[] }>('/api/v1/admin/users' + (includeArchived ? '?include_archived=true' : ''))
  },
  restoreUser: async (id: string) => {
    const local = desktopBridge()?.staff?.restoreUser
    if (local) return { data: await local(id) as AdminUser }
    return api.post<{ data: AdminUser }>(`/api/v1/admin/users/${id}/restore`, {})
  },
  saveUserSettings: async (id: string, body: { role?: UserRole; is_active?: boolean; full_name?: string; base_rate?: number; rate_period?: 'day' | 'month'; phone?: string }, rules: Array<{ rule_type: string; pct_from_revenue: number; pct_from_profit: number }>) => {
    const local = desktopBridge()?.staff?.saveSettings
    if (local) return { data: await local(id, body, rules) as AdminUser }
    const response = await api.put<{ data: AdminUser }>(`/api/v1/admin/users/${id}`, body)
    try {
      await api.put(`/api/v1/commission/rules/employee/${id}`, { rules })
    } catch {
      throw new Error('Картку працівника збережено, але відсотки не оновлено. Старі відсотки залишилися. Повторіть збереження.')
    }
    return response
  },
  createUser: async (body: { phone?: string; password?: string; full_name: string; role: UserRole; base_rate?: number; rate_period?: 'day' | 'month' }) => {
    const saveLocal = desktopBridge()?.staff?.saveServerUser
    if (!saveLocal) return api.post<{ data: AdminUser }>('/api/v1/admin/users', body)
    const requiredMessage = 'Для створення співробітника потрібне підключення до сервера. Перевірте інтернет і повторіть.'
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error(requiredMessage)
    }
    let response: { data: AdminUser }
    try {
      response = await api.post<{ data: AdminUser }>(
        '/api/v1/admin/users',
        body,
        undefined,
        { silent: true, timeoutMs: 15_000 },
      )
    } catch (error) {
      const status = (error as { status?: number })?.status
      const message = error instanceof Error ? error.message : ''
      if (!status || status === 401 || message.includes('Сервер') || message.includes('сесія')) {
        throw new Error(requiredMessage)
      }
      throw error
    }
    try {
      await saveLocal(response.data, body.password ?? '')
    } catch {
      throw new Error('Співробітника створено на сервері, але локальну копію не оновлено. Оновіть список співробітників онлайн.')
    }
    return response
  },
  updateUser: async (id: string, body: { role?: UserRole; is_active?: boolean; full_name?: string; base_rate?: number; rate_period?: 'day' | 'month'; phone?: string }) => {
    const local = desktopBridge()?.staff?.updateUser
    if (local) return { data: await local(id, body) as AdminUser }
    return api.put<{ data: AdminUser }>(`/api/v1/admin/users/${id}`, body)
  },
  deleteUser: async (id: string) => {
    const local = desktopBridge()?.staff?.deleteUser
    if (local) { await local(id); return }
    return api.delete<void>(`/api/v1/admin/users/${id}`)
  },
  resetPassword: async (id: string, password: string) => {
    const saveLocal = desktopBridge()?.staff?.saveServerPassword
    if (!saveLocal) return api.put<{ data: { success: boolean } }>('/api/v1/admin/users/' + id + '/password', { password })
    const requiredMessage = 'Для зміни пароля потрібне підключення до сервера. Перевірте інтернет і повторіть.'
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error(requiredMessage)
    }
    let response: { data: { success: boolean } }
    try {
      response = await api.put<{ data: { success: boolean } }>(
        '/api/v1/admin/users/' + id + '/password',
        { password },
        { silent: true, timeoutMs: 15_000 },
      )
    } catch (error) {
      const status = (error as { status?: number })?.status
      const message = error instanceof Error ? error.message : ''
      if (!status || status === 401 || message.includes('Сервер') || message.includes('сесія')) {
        throw new Error(requiredMessage)
      }
      throw error
    }
    try {
      await saveLocal(id, password)
    } catch {
      throw new Error('Пароль змінено на сервері, але локальний вхід не оновлено. Підключіться онлайн та повторіть зміну пароля.')
    }
    return response
  },
  // Categories
  listCategories: async () => {
    const local = desktopBridge()?.catalog.listCategories
    if (local) return { data: await local() }
    return api.get<{ data: Array<{ id: string; name: string; sort_order: number }> }>('/api/v1/admin/categories')
  },
  createCategory: async (name: string, sort_order?: number) => {
    const local = desktopBridge()?.catalog.createCategory
    if (local) return { data: await local(name, sort_order) }
    return api.post('/api/v1/admin/categories', { name, sort_order: sort_order ?? 0 })
  },
  updateCategory: async (id: string, name: string) => {
    const local = desktopBridge()?.catalog.updateCategory
    if (local) return { data: await local(id, name) }
    return api.put(`/api/v1/admin/categories/${id}`, { name })
  },
  deleteCategory: async (id: string) => {
    const role = useAuthStore.getState().session?.user?.app_metadata?.role as string | undefined
    return performCatalogDelete(role, async () => {
      const local = desktopBridge()?.catalog.deleteCategory
      if (local) return local(id)
      return api.delete(`/api/v1/admin/categories/${id}`)
    })
  },

  // Brands
  listBrands: async () => {
    const local = desktopBridge()?.catalog.listBrands
    if (local) return { data: await local() }
    return api.get<{ data: Array<{ id: string; name: string; country: string | null }> }>('/api/v1/admin/brands')
  },
  createBrand: async (name: string, country?: string) => {
    const local = desktopBridge()?.catalog.createBrand
    if (local) return { data: await local(name, country || null) }
    return api.post('/api/v1/admin/brands', { name, country: country || null })
  },
  updateBrand: async (id: string, body: { name?: string; country?: string | null }) => {
    const local = desktopBridge()?.catalog.updateBrand
    if (local) return { data: await local(id, body) }
    return api.put(`/api/v1/admin/brands/${id}`, body)
  },
  deleteBrand: async (id: string) => {
    const role = useAuthStore.getState().session?.user?.app_metadata?.role as string | undefined
    return performCatalogDelete(role, async () => {
      const local = desktopBridge()?.catalog.deleteBrand
      if (local) return local(id)
      return api.delete(`/api/v1/admin/brands/${id}`)
    })
  },
  // Повне очищення каталогу
  resetCatalog: () =>
    api.post<{ data: { products_deleted: number; categories_deleted: number } }>(
      '/api/v1/admin/reset-catalog',
      { confirmation: 'ВИДАЛИТИ ВСЕ' },
    ),

  // Повне очищення всіх даних
  resetAllData: () =>
    api.post<{ data: { success: boolean } }>(
      '/api/v1/admin/reset-all-data',
      { confirmation: 'ВИДАЛИТИ ВСЕ' },
    ),

  // Settings
  getSettings: async () => {
    const local = desktopBridge()?.catalog.getSettings
    if (local) return { data: await local() as ShopSettings }
    return api.get<{ data: ShopSettings }>('/api/v1/settings')
  },
  updateSettings: async (body: Partial<ShopSettings>, opts?: { silent?: boolean; expected?: Record<string, unknown> }) => {
    const local = desktopBridge()?.catalog.updateSettings
    if (local) {
      const data = await local(body, opts?.expected)
      window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
      return { data: data as ShopSettings }
    }
    return api.put<{ data: ShopSettings }>('/api/v1/settings', body, { silent: opts?.silent })
  },
}

