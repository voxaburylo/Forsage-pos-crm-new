import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { durableLocalRequest } from '@/lib/durableLocalRequest'
import { requestDesktopSync } from '@/features/products/productApi'
import { useAuthStore } from '@/stores/authStore'
import type { CashJournal, CashOperation, CashSummary, CashOperationType } from '@/types/cashOperation'
import { moneyOnlyAtTill } from '@/lib/moneyOnlyAtTill'

function userId(): string | undefined {
  return useAuthStore.getState().session?.user?.id ?? undefined
}

export const cashOperationApi = {
  create: async (shiftId: string, type: CashOperationType, amount: number, note?: string, source = 'cashbox') => {
    const local = desktopBridge()?.pos.createCashOperation
    if (local) {
      const payload = { shift_id: shiftId, type, amount, note, source, user_id: userId() }
      const data = await durableLocalRequest(`cash:${shiftId}:${userId()}`, payload,
        operation_id => local({ ...payload, operation_id }))
      requestDesktopSync()
      return { data: data as CashOperation }
    }
    return moneyOnlyAtTill()
  },

  /** Операції, підсумки й готівка в касі одним знімком. */
  journal: async (): Promise<CashJournal> => {
    const pos = desktopBridge()?.pos
    if (!pos) return moneyOnlyAtTill()
    let failure: unknown
    try {
      const journal = await pos.cashJournal?.()
      if (journal) return journal
    } catch (error) { failure = error }
    // Головний ПК ще на старій збірці: показуємо власну зміну, як і раніше.
    if (!pos.listCashOperations || !pos.cashOperationSummary) throw failure ?? new Error('Немає зв’язку з касою')
    const shift = await pos.getOpenShift(userId() ?? '')
    if (!shift) return { scope: 'shift', shift_id: null, rows: [], total_in: 0, total_out: 0, drawers: [] }
    const [rows, summary, cash] = await Promise.all([pos.listCashOperations(shift.id), pos.cashOperationSummary(shift.id), pos.expectedCash(userId() ?? '')])
    return { scope: 'shift', shift_id: shift.id, rows, total_in: summary.total_in, total_out: summary.total_out,
      drawers: cash ? [{ shift_id: shift.id, cashier_id: shift.cashier_id, cashier_name: null, amount: cash.expected_amount }] : [] }
  },

  list: async (shiftId: string) => {
    const local = desktopBridge()?.pos.listCashOperations
    if (local) return { data: await local(shiftId) as CashOperation[] }
    return api.get<{ data: CashOperation[] }>('/api/v1/cash-operations?shift_id=' + shiftId)
  },

  summary: async (shiftId: string) => {
    const local = desktopBridge()?.pos.cashOperationSummary
    if (local) return { data: await local(shiftId) as CashSummary }
    return api.get<{ data: CashSummary }>('/api/v1/cash-operations/summary?shift_id=' + shiftId)
  },
}
