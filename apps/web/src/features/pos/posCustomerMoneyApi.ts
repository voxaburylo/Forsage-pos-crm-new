import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { requestDesktopSync } from '@/features/products/productApi'
import { useAuthStore } from '@/stores/authStore'
import { clearPendingLocalRequest, durableLocalRequest } from '@/lib/durableLocalRequest'
import { moneyOnlyAtTill } from '@/lib/moneyOnlyAtTill'

const READ_TIMEOUT_MS = 10_000

type Options = { silent?: boolean; timeoutMs?: number }
type MoneyMethod = 'cash' | 'card' | 'transfer'

function userId(): string | undefined {
  return useAuthStore.getState().session?.user?.id ?? undefined
}

// Only a confirmed earlier receipt can retire a stale retry key. A timeout
// keeps the same id. Never auto-submit a second payment on reconciliation.
async function debtRequest<T>(scope: string, payload: unknown, send: (id:string)=>Promise<T>) {
  return durableLocalRequest(scope,payload,async id=>{
    try { return await send(id) }
    catch (error) {
      if (error instanceof Error && error.message.includes('Попередню операцію вже проведено. Баланс змінився.'))
        clearPendingLocalRequest(scope,id)
      throw error
    }
  })
}

function localPos() {
  return desktopBridge()?.pos ?? null
}

export interface PosMoneyCustomer {
  id: string
  full_name: string | null
  phone: string | null
  debt_balance: number
  deposit_balance?: number
}

export const posCustomerMoneyApi = {
  listDebtors: async (limit = 100, opts: Options = {}) => {
    const local = localPos()
    if (local?.listDebtors) return { data: await local.listDebtors(limit) as PosMoneyCustomer[] }
    return api.get<{ data: PosMoneyCustomer[] }>(`/api/v1/customers?has_debt=true&sort=debt&per_page=${limit}`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? READ_TIMEOUT_MS,
    })
  },

  searchCustomers: async (input: { search?: string; has_debt?: boolean; limit?: number }, opts: Options = {}) => {
    const local = localPos()
    if (local?.searchCustomers) return { data: await local.searchCustomers(input) as PosMoneyCustomer[] }
    const params = new URLSearchParams()
    if (input.search?.trim()) params.set('search', input.search.trim())
    if (input.has_debt) params.set('has_debt', 'true')
    params.set('per_page', String(input.limit ?? 50))
    return api.get<{ data: PosMoneyCustomer[] }>(`/api/v1/customers?${params.toString()}`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? READ_TIMEOUT_MS,
    })
  },

  getDeposit: async (customerId: string, opts: Options = {}) => {
    const local = localPos()
    if (local?.getCustomerDeposit) return { data: await local.getCustomerDeposit(customerId) }
    return api.get<{ data: { balance: number; transactions: unknown[] } }>(`/api/v1/customers/${customerId}/deposit`, {
      silent: opts.silent ?? true,
      timeoutMs: opts.timeoutMs ?? READ_TIMEOUT_MS,
    })
  },

  payDebt: async (customerId: string, body: { amount: number; method: MoneyMethod; shift_id?: string | null; notes?: string | null; expected_debt?: number }, _opts: Options = {}) => {
    const local = localPos()
    if (local?.payDebt) {
      const payload = { ...body, customer_id: customerId, user_id: userId() }
      const result = await debtRequest('customer-debt:' + userId(), payload, operation_id => local.payDebt!({ ...payload, operation_id }))
      requestDesktopSync()
      return result
    }
    return moneyOnlyAtTill()
  },

  adjustDebt: async (customerId: string, body: { debt_balance: number; expected_debt: number; reason: string }) => {
    const adjust = localPos()?.adjustDebt
    const actor = userId()
    if (!adjust || !actor) return moneyOnlyAtTill()
    const payload = { ...body, customer_id: customerId, user_id: actor }
    const result = await debtRequest('customer-adjust-debt:' + actor, payload,
      operation_id => adjust({ ...payload, operation_id }))
    requestDesktopSync()
    return result
  },

  addDeposit: async (customerId: string, body: { amount: number; method: MoneyMethod; shift_id?: string | null; notes?: string | null }, _opts: Options = {}) => {
    const local = localPos()
    if (local?.addCustomerDeposit) {
      const payload = { ...body, customer_id: customerId, user_id: userId() }
      const result = await durableLocalRequest('customer-deposit:' + userId(), payload, operation_id => local.addCustomerDeposit!({ ...payload, operation_id }))
      requestDesktopSync()
      return result
    }
    return moneyOnlyAtTill()
  },

  payOutDeposit: async (customerId: string, body: { payout_id?: string; amount: number; method: MoneyMethod; shift_id?: string | null; notes?: string | null }, _opts: Options = {}) => {
    const local = localPos()
    if (local?.payOutCustomerDeposit) {
      const payload = { ...body, customer_id: customerId, user_id: userId() }
      const result = await durableLocalRequest('customer-payout:' + userId(), payload, payout_id => local.payOutCustomerDeposit!({ ...payload, payout_id: body.payout_id ?? payout_id }))
      requestDesktopSync()
      return result
    }
    return moneyOnlyAtTill()
  },
}
