import { api, type RequestOptions } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { durableLocalRequest } from '@/lib/durableLocalRequest'
import { useAuthStore } from '@/stores/authStore'
import { moneyOnlyAtTill } from '@/lib/moneyOnlyAtTill'
import { exchangeOrderParts } from './orderExchange'
import type { DraftFields } from './quickDraft'

// ---------- Типи ----------

export type CustomerOrderStatus = 'lead' | 'quoted' | 'new' | 'in_progress' | 'ordered' | 'arrived' | 'called' | 'no_answer' | 'ready' | 'completed' | 'canceled' | 'archived'
export type ItemStatus = 'pending' | 'ordered' | 'arrived' | 'handed' | 'canceled' | 'returned'
export type OrderSource = 'walk_in' | 'phone' | 'messenger' | 'telegram_bot' | 'mobile_draft' | 'site'

export interface CustomerOrderItem {
  can_undo_arrival?: boolean
  partial_received_qty?: number
  returned_qty?: number
  refunded_amount?: number
  is_draft_note?: boolean
  core_deposit_amount?: number
  id: string
  order_id: string
  name: string
  sku: string | null
  product_id: string | null
  supplier_id: string | null
  source_type: 'warehouse' | 'supplier'
  item_type: 'product' | 'service'
  item_status: ItemStatus
  buy_price: number
  sell_price: number
  qty: number
  expected_date: string | null
}

export interface CustomerOrder {
  split_origin?: { id:string; order_number:number; status:CustomerOrderStatus }
  split_rest?: { id:string; order_number:number; status:CustomerOrderStatus }
  /** 22.11.2026: перенесене з блокнота — його можна видалити, поки не було грошей і видачі. */
  from_notebook?: boolean
  lan_sync?: { state: 'pending' | 'blocked' | 'cached'; message: string; local_id?: string; cached_at?: string; history_incomplete?: boolean }
  id: string
  order_number: number | null
  kp_number: string | null
  customer_id: string | null
  chat_id: string | null
  manager_id: string
  vehicle_info: ({ make?: string; model?: string; year?: number; vin?: string; engine_volume?: string } & DraftFields) | null
  status: CustomerOrderStatus
  prepayment: number
  prepayment_method: string | null
  total_amount: number
  total_paid: number
  discount_amount: number
  sale_id: string | null
  exchange_source_order_id?: string | null
  pickup_deadline_at: string | null
  pickup_cell: string | null
  comment: string | null
  source: OrderSource
  created_at: string
  updated_at: string
  sent_to_telegram_at: string | null
  customer: { id: string; phone: string; full_name: string | null } | null
  items: CustomerOrderItem[]
  activity?: Array<{ id: string; action: string; details: any; created_at: string; user_id: string | null }>
}

export interface CreateOrderItemPayload {
  id?: string // наявна позиція — щоб сервер зберіг її статус при редагуванні
  name: string
  sku?: string | null
  product_id?: string | null
  supplier_id?: string | null
  source_type?: 'warehouse' | 'supplier'
  item_type?: 'product' | 'service'
  buy_price?: number
  sell_price: number
  qty: number
  expected_date?: string | null
  is_draft_note?: boolean
  item_status?: ItemStatus
}

export interface CreateOrderPayload {
  operation_id?: string
  expected_updated_at?: string
  /** 22.11.2026: стан із блокнота — лише при створенні (каса перевіряє перелік).
   * 28.11.2026: 'new' — «Оформити замовлення» нового бланка (через чергу ПК менеджера теж стає оформленим, з бронню). */
  initial_status?: 'ordered' | 'arrived' | 'called' | 'archived' | 'new'
  customer_id?: string | null
  chat_id?: string | null
  vehicle_info?: ({ make?: string; model?: string; year?: number; vin?: string } & DraftFields) | null
  comment?: string | null
  source?: OrderSource
  prepayment?: number
  prepayment_method?: 'cash' | 'card' | 'transfer' | null
  prepayment_is_fiscal?: boolean
  parent_draft_id?: string | null
  exchange_source_order_id?: string | null
  items: CreateOrderItemPayload[]
}

// ---------- API ----------

type OrderRequestOptions = Pick<RequestOptions, 'silent' | 'timeoutMs'>

const ORDER_READ_TIMEOUT_MS = 10_000
const ORDER_WRITE_TIMEOUT_MS = 15_000
const ORDER_FINALIZE_TIMEOUT_MS = 30_000

function requestOrderSync() {
  window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
}
/** 12.12.2026: sort і день (date_from/date_to — межі місцевого дня моментами ISO) — orderListDays.ts. */
export type OrderListFilters = { search?: string; status?: string; customer_id?: string; chat_id?: string; sort?: string; date_from?: string; date_to?: string; with_arrived?: '1' }


export const orderApi = {
  list: async (offset = 0, opts: OrderRequestOptions = {}, limit = 200, filters: OrderListFilters = {}) => {
    const local = desktopBridge()?.orders?.list
    if (local) {
      const rows = await local({ offset, limit: limit + 1, search: filters.search, status: filters.status, customer_id: filters.customer_id, chat_id: filters.chat_id, sort: filters.sort, date_from: filters.date_from, date_to: filters.date_to, ...(filters.with_arrived ? { with_arrived: filters.with_arrived } : {}) }) as CustomerOrder[]
      return { data: rows.slice(0, limit), meta: { has_more: rows.length > limit, offset, per_page: limit } }
    }
    const params = new URLSearchParams({ per_page: String(limit), offset: String(offset) })
    if (filters.search?.trim()) params.set('search', filters.search.trim())
    if (filters.status?.trim()) params.set('status', filters.status.trim())
    if (filters.customer_id) params.set('customer_id', filters.customer_id)
    if (filters.chat_id) params.set('chat_id', filters.chat_id)
    if (filters.with_arrived) params.set('with_arrived', '1')
    if (filters.sort) params.set('sort', filters.sort)
    if (filters.date_from) params.set('date_from', filters.date_from)
    if (filters.date_to) params.set('date_to', filters.date_to)
    return api.get<{ data: CustomerOrder[]; meta: { has_more: boolean; offset: number; per_page: number } }>(`/api/v1/customer-orders?${params.toString()}`, { timeoutMs: ORDER_READ_TIMEOUT_MS, ...opts })
  },

  get: async (id: string, opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.get
    if (local) {
      const data = await local(id)
      if (!data) throw new Error('Замовлення не знайдено')
      return { data: data as CustomerOrder }
    }
    return api.get<{ data: CustomerOrder }>('/api/v1/customer-orders/' + id, { timeoutMs: ORDER_READ_TIMEOUT_MS, ...opts })
  },

  create: async (body: CreateOrderPayload, opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.save
    if (local) {
      const user = useAuthStore.getState().session?.user?.id ?? 'local'
      const data = body.operation_id ? await local(body) : await durableLocalRequest(`order-create:${user}`, body,
        operation_id => local({ ...body, operation_id }))
      requestOrderSync()
      return { data: data as CustomerOrder }
    }
    return api.post<{ data: CustomerOrder }>('/api/v1/customer-orders', body, undefined, { timeoutMs: ORDER_WRITE_TIMEOUT_MS, ...opts })
  },

  createExchange: async (sourceOrder: CustomerOrder, replacementItems?: CreateOrderItemPayload[], opts: OrderRequestOptions = {}) => {
    // 10.12.2026: позиції обміну — при тих самих авто, що й у замовленні, з якого обмін (orderExchange.ts).
    const { items, vehicle_info } = exchangeOrderParts(sourceOrder, replacementItems)
    return orderApi.create({
      customer_id: sourceOrder.customer_id,
      vehicle_info,
      source: 'walk_in',
      exchange_source_order_id: sourceOrder.id,
      comment: `Обмін до замовлення ${sourceOrder.order_number ? '#' + sourceOrder.order_number : sourceOrder.id.slice(0, 8)}`,
      items,
    }, opts)
  },
  update: async (id: string, body: CreateOrderPayload, opts: OrderRequestOptions & { registerOnDelivery?: boolean } = {}) => {
    if (!body.expected_updated_at?.trim()) throw new Error('Немає версії замовлення. Відкрийте актуальну картку перед редагуванням.')
    const local = desktopBridge()?.orders?.save
    if (local) {
      const data = await local(opts.registerOnDelivery ? { ...body, register_on_delivery: true } : body, id)
      requestOrderSync()
      return { data: data as CustomerOrder }
    }
    return api.put<{ data: CustomerOrder }>('/api/v1/customer-orders/' + id, body, {
      timeoutMs: opts.timeoutMs ?? ORDER_WRITE_TIMEOUT_MS, silent: opts.silent,
    })
  },

  getSaveResult: async (operationId: string, id?: string): Promise<CustomerOrder | null> => {
    const lookup = desktopBridge()?.orders?.getSaveResult
    if (!lookup) throw new Error('Для перевірки збереження потрібна оновлена локальна програма')
    return lookup(operationId, id)
  },

  delete: async (id: string, opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.delete
    if (local) {
      const data = await local(id)
      requestOrderSync()
      return { data }
    }
    return api.delete<{ data: { success: boolean } }>('/api/v1/customer-orders/' + id, { timeoutMs: ORDER_WRITE_TIMEOUT_MS, ...opts })
  },

  updateStatus: async (id: string, status: CustomerOrderStatus, callback_at?: string | null, opts: OrderRequestOptions & {expected_updated_at?:string} = {}) => {
    const local = desktopBridge()?.orders?.updateStatus
    if (local) {
      const data = await local(id, status, undefined, opts.expected_updated_at)
      requestOrderSync()
      return { data: data as CustomerOrder }
    }
    return api.patch<{ data: CustomerOrder }>(`/api/v1/customer-orders/${id}/status`, { status, callback_at, expected_updated_at:opts.expected_updated_at }, { timeoutMs: ORDER_WRITE_TIMEOUT_MS, ...opts })
  },

  updateItemStatus: async (orderId: string, itemId: string, item_status: ItemStatus, opts: OrderRequestOptions & {expected_updated_at?:string} = {}) => {
    const local = desktopBridge()?.orders?.updateItemStatus
    if (local) {
      const data = await local(orderId, itemId, item_status,undefined,opts.expected_updated_at)
      requestOrderSync()
      return { data }
    }
    const {expected_updated_at,...settings}=opts
    return api.patch(`/api/v1/customer-orders/${orderId}/items/${itemId}/status`, { item_status,expected_updated_at }, { timeoutMs: ORDER_WRITE_TIMEOUT_MS, ...settings })
  },

  listPayments: async (id: string, opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.listPayments
    if (local) return { data: await local(id) }
    return api.get<{ data: any[] }>(`/api/v1/customer-orders/${id}/payments`, { timeoutMs: ORDER_READ_TIMEOUT_MS, ...opts })
  },
  complete: async (id: string, payload: { payment_method: string; is_fiscal: boolean; shift_id: string | null }, _opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.complete
    if (local) {
      const data = await local(id, payload)
      requestOrderSync()
      return data
    }
    return moneyOnlyAtTill()
  },

  cancel: async (id: string, refund_prepayment: boolean, reason?: string | null, keep_as_credit?: boolean, opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.cancel
    if (local) {
      const data = await local(id, { refund_prepayment, keep_as_credit: keep_as_credit ?? false, reason: reason ?? null })
      requestOrderSync()
      return { data }
    }
    return api.post(`/api/v1/customer-orders/${id}/cancel`, { refund_prepayment, keep_as_credit: keep_as_credit ?? false, reason: reason ?? null }, undefined, { timeoutMs: ORDER_FINALIZE_TIMEOUT_MS, ...opts })
  },

  pendingItems: async (supplierId: string, opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.pendingItems
    if (local) return { data: await local(supplierId) }
    return api.get<{ data: any[] }>(`/api/v1/customer-orders/pending-items?supplier_id=${supplierId}`, { timeoutMs: ORDER_READ_TIMEOUT_MS, ...opts })
  },

  bulkArrival: async (item_ids: string[], opts: OrderRequestOptions = {}) => {
    const local = desktopBridge()?.orders?.bulkArrival
    if (local) {
      const data = await local(item_ids)
      requestOrderSync()
      return { data }
    }
    return api.post('/api/v1/customer-orders/bulk-arrival', { item_ids }, undefined, { timeoutMs: ORDER_WRITE_TIMEOUT_MS, ...opts })
  },
}
