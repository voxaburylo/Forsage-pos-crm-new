import type { LocalOrderRepository } from '../orderRepository'
import type { DebtApproval } from '../pos/debtGuard'

// Менеджер передає лише вибір рядків і підтвердження. Оплату й зміну тут не приймаємо.
export function handOverRequest(orders: LocalOrderRepository, userId: string, orderId: string, itemIds?: unknown, approval?: DebtApproval): ReturnType<LocalOrderRepository['handOverItems']> {
  if (itemIds == null) return orders.completeOrder(orderId, {user_id:userId, on_debt:true, debt_approval:approval,
    ...(approval?.expected_picked_at === undefined ? {} : { expected_picked_at:approval.expected_picked_at })})
  if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > 500 ||
      !itemIds.every(id => typeof id === 'string' && id.length <= 64) || new Set(itemIds).size !== itemIds.length)
    throw Error('Некоректний список позицій для видачі')
  return orders.handOverItems(orderId,{user_id:userId,item_ids:itemIds,debt_approval:approval})
}
