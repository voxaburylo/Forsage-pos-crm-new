/**
 * Що показати в черзі «Збірки замовлень» для одного замовлення (06.12.2026, огляд зручності, «Виправляй все»).
 *
 * Повністю зібране замовлення без комірки видачі показувало «Можна збирати» й кнопку «Продовжити збірку», хоча
 * збирати вже нічого — лишилось лише вказати комірку. Тепер так і написано.
 */
export interface PickingRowOrder {
  pickup_cell?: string | null
  items: Array<{ item_status?: string | null }>
}

/** Усе зібрано (кожна жива позиція прибула або видана), а комірку видачі ще не вказано. */
export function needsPickupCellOnly(order: PickingRowOrder): boolean {
  if (String(order.pickup_cell ?? '').trim()) return false
  const live = order.items.filter(item => item.item_status !== 'canceled')
  return live.length > 0 && live.every(item => item.item_status === 'arrived' || item.item_status === 'handed')
}

/** Напис на кнопці рядка черги. */
export function pickingButtonText(order: PickingRowOrder, pickedCount: number): string {
  if (needsPickupCellOnly(order)) return 'Вказати комірку'
  return pickedCount > 0 ? 'Продовжити збірку' : 'Почати збірку'
}
