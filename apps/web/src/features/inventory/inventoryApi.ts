import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { desktopCreatePayload, requestDesktopSync } from '@/features/products/productApi'
import type { ProductFormData } from '@/types/product'
import { useAuthStore } from '@/stores/authStore'
import { requestInventoryScan, isAmbiguousInventoryCode } from './inventoryScanRequest'
import type { ScanRequest } from './inventoryScanRequest'
import { InventoryScanJournal } from './inventoryScanJournal'

function scanJournal() { return new InventoryScanJournal(localStorage) }
function notifyScanJournal() { window.dispatchEvent(new Event('forsage:inventory-scans')) }

const DEFAULT_READ_TIMEOUT_MS = 10_000
const DEFAULT_WRITE_TIMEOUT_MS = 15_000
const DEFAULT_COMPLETE_TIMEOUT_MS = 120_000

type RequestOptions = { silent?: boolean; timeoutMs?: number }

type ApiResponse<T> = { data: T }
type Pagination = {
  page: number
  per_page: number
  total: number
  total_pages: number
}
type SessionsResponse = ApiResponse<any[]> & { pagination: Pagination }

function userId(): string | undefined {
  return useAuthStore.getState().session?.user?.id ?? undefined
}

function localInventory() {
  return desktopBridge()?.inventory ?? null
}

function withUser<T extends Record<string, unknown>>(input: T = {} as T): T & { user_id?: string } {
  return { ...input, user_id: userId() }
}

export const inventoryApi = {
  updateProducts: async (id: string, edits: Array<{ product_id: string; values: Partial<Record<'name' | 'sku' | 'retail_price' | 'purchase_price', string | number>>; base: Partial<Record<'name' | 'sku' | 'retail_price' | 'purchase_price', string | number>> }>) => {
    const local = localInventory()
    if (!local?.updateProducts) throw new Error('Безпечне редагування товарів ревізії потребує актуальної локальної програми.')
    const products = await local.updateProducts(id, { edits })
    requestDesktopSync()
    return products
  },
  prepareScan: (id: string, body: ScanRequest): ScanRequest => {
    if (!localInventory()?.scanOperationIds) return body
    const saved = scanJournal().add(id, body)
    notifyScanJournal()
    return saved
  },
  pendingScans: (id: string): ScanRequest[] => localInventory()?.scanOperationIds ? scanJournal().list(id) : [],
  discardPendingScans: (id: string) => { scanJournal().clear(id); notifyScanJournal() },
  createProduct: async (sessionId: string, operationId: string, form: ProductFormData, qty: number): Promise<{ data: any; session: any }> => {
    const local = localInventory()
    if (!local?.createProduct) throw new Error('Створення товару в ревізії доступне в актуальній локальній програмі.')
    const result = await local.createProduct(sessionId, { operation_id: operationId, product: desktopCreatePayload(operationId, form), qty })
    requestDesktopSync()
    return result
  },
  listSessions: async (
    params: { page?: number; per_page?: number } = {},
    opts: RequestOptions = {},
  ): Promise<SessionsResponse> => {
    const local = localInventory()
    const page = Math.max(1, Math.trunc(Number(params.page) || 1))
    const perPage = Math.min(100, Math.max(1, Math.trunc(Number(params.per_page) || 20)))
    if (local?.listSessions) return local.listSessions({ page, per_page: perPage })
    return api.get<SessionsResponse>(`/api/v1/inventory?page=${page}&per_page=${perPage}`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS,
    })
  },

  createSession: async (body: { name: string; created_by?: string | null; created_at?: string | null }, opts: RequestOptions = {}): Promise<ApiResponse<any>> => {
    const local = localInventory()
    if (local?.createSession) return { data: await local.createSession(body) }
    return api.post<ApiResponse<any>>('/api/v1/inventory', body, undefined, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS,
    })
  },

  startSession: async (id: string, opts: RequestOptions = {}): Promise<ApiResponse<any>> => {
    const local = localInventory()
    if (local?.startSession) return { data: await local.startSession(id, withUser({})) }
    return api.post<ApiResponse<any>>(`/api/v1/inventory/${id}/start`, {}, undefined, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_COMPLETE_TIMEOUT_MS,
    })
  },

  deleteSession: async (id: string, opts: RequestOptions = {}): Promise<void> => {
    const local = localInventory()
    if (local?.deleteSession) {
      await local.deleteSession(id)
      return
    }
    await api.delete<void>(`/api/v1/inventory/${id}`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS,
    } as any)
  },

  getSession: async (id: string, opts: RequestOptions = {}): Promise<ApiResponse<any>> => {
    const local = localInventory()
    if (local?.getSession) return { data: await local.getSession(id, withUser({})) }
    return api.get<ApiResponse<any>>(`/api/v1/inventory/${id}`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS,
    })
  },

  getLabels: async (id: string, opts: RequestOptions = {}): Promise<ApiResponse<any[]>> => {
    const local = localInventory()
    if (local?.labels) return { data: await local.labels(id) }
    return api.get<ApiResponse<any[]>>(`/api/v1/inventory/${id}/labels`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS,
    })
  },

  findProduct: async (id: string, input: { code?: string; product_id?: string }, opts: RequestOptions = {}): Promise<ApiResponse<any>> => {
    const local = localInventory()
    if (local?.findProduct) return { data: await local.findProduct(id, input) }
    const code = input.code ?? input.product_id ?? ''
    return api.get<ApiResponse<any>>(`/api/v1/inventory/${id}/product?code=${encodeURIComponent(code)}`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS,
    })
  },

  count: async (id: string, body: { product_id: string; qty: number; price_checked?: boolean; observed_retail_price?: number | null }, opts: RequestOptions = {}): Promise<{ data: any; session: any }> => {
    const local = localInventory()
    if (local?.count) return local.count(id, withUser(body))
    return api.post<{ data: any; session: any }>(`/api/v1/inventory/${id}/count`, body, undefined, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS,
    })
  },

  scan: async (id: string, body: ScanRequest, opts: RequestOptions = {}): Promise<ApiResponse<{ item: any }>> => {
    const local = localInventory()
    if (local?.scan) {
      const request = inventoryApi.prepareScan(id, { ...body, user_id: userId() })
      try {
        const data = await requestInventoryScan(input => local.scan(id, input), request, local.scanOperationIds === true)
        if (request.operation_id && local.scanOperationIds) { scanJournal().acknowledge(id, request.operation_id); notifyScanJournal() }
        return { data }
      } catch (error) {
        // A definite missing or ambiguous product rejection did not count anything. Other failures remain recoverable.
        if (request.operation_id && local.scanOperationIds && (isAmbiguousInventoryCode(error) || (error instanceof Error && error.message.includes('Товар не знайдено')))) {
          scanJournal().acknowledge(id, request.operation_id); notifyScanJournal()
        }
        throw error
      }
    }
    return api.post<ApiResponse<{ item: any }>>(`/api/v1/inventory/${id}/scan`, body, undefined, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS,
    })
  },

  setItemQty: async (id: string, itemId: string, countedStock: number, opts: RequestOptions & { expectedRevision?: string } = {}): Promise<ApiResponse<any>> => {
    const local = localInventory()
    if (local?.setItemQty) return { data: await local.setItemQty(id, itemId, { counted_stock: countedStock, expected_revision: opts.expectedRevision }) }
    return api.put<ApiResponse<any>>(`/api/v1/inventory/${id}/items/${itemId}`, { counted_stock: countedStock }, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS,
    })
  },

  removeItem: async (id: string, itemId: string, opts: RequestOptions & { expectedRevision?: string } = {}): Promise<void> => {
    const local = localInventory()
    if (local?.removeItem) {
      await local.removeItem(id, itemId, undefined, opts.expectedRevision)
      return
    }
    await api.delete<void>(`/api/v1/inventory/${id}/items/${itemId}`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS,
    } as any)
  },
  applyPrice: async (id: string, body: { product_id: string; retail_price: number; expected_price?: number }, opts: RequestOptions = {}): Promise<{ data: any; session: any }> => {
    const local = localInventory()
    if (local?.applyPrice) {
      const result = await local.applyPrice(id, body)
      requestDesktopSync()
      return result
    }
    return api.post<{ data: any; session: any }>(`/api/v1/inventory/${id}/apply-price`, body, undefined, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS,
    })
  },

  complete: async (id: string, opts: RequestOptions & { expectedRevision?: string } = {}): Promise<ApiResponse<{ items_updated?: number }>> => {
    const local = localInventory()
    if (local?.complete) {
      const data = await local.complete(id, withUser({ expected_revision: opts.expectedRevision }))
      requestDesktopSync()
      return { data }
    }
    return api.post<ApiResponse<{ items_updated?: number }>>(`/api/v1/inventory/${id}/complete`, {}, undefined, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_COMPLETE_TIMEOUT_MS,
    })
  },
}
