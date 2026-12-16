import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { durableLocalRequest, pendingLocalRequests } from '@/lib/durableLocalRequest'
import { orderDue, orderPaidAmount } from '@/features/orders/orderMoney'
import { payer } from '@/features/orders/settlementRevision'
import { requestDesktopSync } from '@/features/products/productApi'
import { useAuthStore } from '@/stores/authStore'
import { moneyOnlyAtTill } from '@/lib/moneyOnlyAtTill'
import type { DebtApproval } from './orderDebtApproval'

const READ_TIMEOUT_MS = 10_000

type Options = { silent?: boolean; timeoutMs?: number }
type OrderPaymentInput = {
  amount: number; method: 'cash' | 'card' | 'transfer' | 'account' | 'bonus'
  payment_id?: string; shift_id?: string | null; is_fiscal?: boolean; notes?: string; confirm_repeat?: boolean
  expected_order?: { customer_id: string | null; updated_at: string; due: number; paid: number }
  issue_after_payment?: boolean; expected_picked_at?: string; debt_approval?: DebtApproval
}

function userId(): string | undefined {
  return useAuthStore.getState().session?.user?.id ?? undefined
}

function localOrders() {
  return desktopBridge()?.orders ?? null
}

export const posOrderApi = {
  listReady: async (input: { search?: string; customer_id?: string | null; activeStatuses?: string; limit?: number; offset?: number } = {}, opts: Options = {}) => {
    const local = localOrders()
    if (local?.listReady) {
      return { data: await local.listReady({ search: input.search, customer_id: input.customer_id ?? undefined, limit: input.limit ?? 80, ...(input.offset ? { offset: input.offset } : {}) }) }
    }
    const params = new URLSearchParams()
    if (input.search?.trim()) params.set('search', input.search.trim())
    else params.set('status', input.activeStatuses ?? '')
    if (input.customer_id) params.set('customer_id', input.customer_id)
    if (input.offset) params.set('offset', String(input.offset))
    params.set('per_page', String(input.limit ?? (input.search?.trim() ? 50 : 80)))
    const url = `/api/v1/customer-orders?${params.toString()}`
    return api.get<{ data: any[] }>(url, { silent: opts.silent ?? true, timeoutMs: opts.timeoutMs ?? READ_TIMEOUT_MS })
  },

  payments: async (orderId: string, opts: Options = {}) => {
    const local = localOrders()
    if (local?.listPayments) return { data: await local.listPayments(orderId) }
    return api.get<{ data: any[] }>(`/api/v1/customer-orders/${orderId}/payments`, { silent: opts.silent ?? true, timeoutMs: opts.timeoutMs ?? READ_TIMEOUT_MS })
  },

  addPayment: async (orderId: string, body: OrderPaymentInput, _opts: Options = {}) => {
    const local = localOrders()
    if (local?.addPayment) {
      const { payment_id: _transientId, ...details } = body
      const actor=userId()
      const scope=`order-payment:${orderId}:${actor}`
      // A reload drops component state. If the previous IPC never replied, require a live
      // version check even when the operator changes method, amount or shift.
      if (pendingLocalRequests(scope).length) {
        const expected=details.expected_order
        const current=await local.get?.(orderId)
        if (!expected || !current || current.id!==orderId || current.lan_sync || current.sale_id ||
          ['completed','canceled','archived'].includes(current.status) || !Number.isSafeInteger(current.total_paid) ||
          actor!==userId() || !current.updated_at || current.updated_at!==expected.updated_at ||
          payer(current)!==expected.customer_id || orderDue(current)!==expected.due || orderPaidAmount(current)!==expected.paid)
          throw Error('Замовлення або оплата змінилися. Звірте попередній платіж на касі.')
      }
      const payload = { ...details, user_id: actor }
      const result = await durableLocalRequest(scope, payload,
        payment_id => local.addPayment!(orderId, { ...payload, payment_id }))
      void _transientId
      requestDesktopSync()
      return result
    }
    return moneyOnlyAtTill()
  },

  /**
   * 25.11.2026 (рішення власника): видача замовлення без прийому грошей — внесене зараховується,
   * неоплачене одразу стає боргом клієнта. Лише на касі та ПК менеджера.
   */
  canHandOver: () => Boolean(localOrders()?.handOver),

  /** itemIds — часткова видача: вибрані прибулі позиції; решта переходить у нове замовлення. */
  handOver: async (orderId: string, itemIds?: string[], approval?: import('./orderDebtApproval').DebtApproval) => {
    const local = localOrders()
    if (local?.handOver) {
      const result = await local.handOver(orderId, itemIds, approval)
      requestDesktopSync()
      return result
    }
    return moneyOnlyAtTill()
  },

  complete: async (orderId: string, body: any, _opts: Options = {}) => {
    const local = localOrders()
    if (local?.complete) {
      const result = await local.complete(orderId, { ...body, user_id: userId() })
      requestDesktopSync()
      return result
    }
    return moneyOnlyAtTill()
  },
}
