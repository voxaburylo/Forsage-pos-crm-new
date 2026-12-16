import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { requestDesktopSync } from '@/features/products/productApi'
import type { CustomerOrder, ItemStatus } from '@/features/orders/orderApi'
import { isPickLine } from './pickLine'

export interface EnrichedOrderItem {
  id: string
  order_id: string
  name: string
  sku: string | null
  product_id: string | null
  supplier_id: string | null
  source_type: 'warehouse' | 'supplier'
  item_type?: 'product' | 'service'
  is_draft_note?: boolean
  can_undo_arrival?: boolean
  item_status: ItemStatus
  buy_price: number
  sell_price: number
  qty: number
  expected_date: string | null
  storage_bin: string | null
  partial_received_qty?: number
}

export interface EnrichedCustomerOrder extends Omit<CustomerOrder, 'items'> {
  items: EnrichedOrderItem[]
}

function enrich(order: any): EnrichedCustomerOrder {
  return {
    ...order,
    items: (order.items ?? []).map((item: any) => ({ ...item, storage_bin: item.storage_bin ?? null })),
  }
}

// У чергу збірки — лише ОФОРМЛЕНІ замовлення. Чернетки (lead / quoted) сюди не потрапляють: вони товар не бронюють.
// 30.11.2026 (план замовлень, пакет А): додано 'new'. З 28.11.2026 «Нове» — це вже оформлене замовлення з бронню
// (чернетка стала окремим станом), а черга його не показувала: «Всі (0)», хоча в замовленні був товар зі складу.
export const PICKING_STATUSES = ['new', 'ordered', 'in_progress', 'arrived', 'called', 'no_answer', 'ready']

/** «Нове» замовлення потрапляє в чергу, лише коли в ньому є що взяти зі складу (самі деталі під замовлення — нічого збирати). */
export { isPickLine }

export function inPickingQueue(order: { status: string; pickup_cell?: string | null; items?: Array<{ source_type?: string | null; item_status?: string | null; item_type?: string | null }> }): boolean {
  if (!PICKING_STATUSES.includes(order.status)) return false
  // 30.11.2026 (прохід на копії бази): зібране замовлення з коміркою видачі лишалось у черзі з кнопкою «Продовжити збірку» —
  // черга = лише те, де ще є що робити. Усе зібрано й комірку вказано — далі ним займається видача.
  const live = (order.items ?? []).filter(item => item.item_status !== 'canceled' && item.item_type !== 'service')
  if (String(order.pickup_cell ?? '').trim() && live.length > 0 && live.every(item => item.item_status === 'arrived' || item.item_status === 'handed')) return false
  if (order.status !== 'new') return true
  return (order.items ?? []).some(isPickLine)
}

async function localOrders(): Promise<EnrichedCustomerOrder[]> {
  const orders = desktopBridge()?.orders
  if (!orders?.list) return []
  const rows = await orders.list({ limit: 500, offset: 0 })
  return (rows ?? [])
    .filter((order: any) => inPickingQueue(order))
    .map(enrich)
}

// Вбудована збірка виконується лише на касі з контролем версій. Стара програма
// може проігнорувати додатковий аргумент updateItemStatus, тому перевіряємо обидва методи.
function pickingTill() {
  const orders = desktopBridge()?.orders
  if (!orders?.setPickupCell || !orders.updateItemStatus)
    throw new Error('Для збірки потрібен зв’язок з оновленою касою.')
  return { setPickupCell: orders.setPickupCell, updateItemStatus: orders.updateItemStatus }
}

function confirmedPicking(before: EnrichedCustomerOrder, after: EnrichedCustomerOrder | null | undefined) {
  if (!after || after.id !== before.id || !after.updated_at || after.updated_at === before.updated_at || !Array.isArray(after.items))
    throw new Error('Каса не підтвердила зміни. Звірте замовлення.')
  return enrich(after)
}

export const pickingApi = {
  pickVersioned: async (order: EnrichedCustomerOrder, itemId: string, status: 'pending' | 'arrived' | 'ordered') => {
    if (!order.updated_at) throw new Error('Оновіть замовлення перед збіркою.')
    const result = await pickingTill().updateItemStatus(order.id, itemId, status, undefined, order.updated_at)
    const saved = confirmedPicking(order, result)
    if (!saved.items.some(item => item.id === itemId && item.item_status === status))
      throw new Error('Стан позиції змінився. Звірте замовлення.')
    requestDesktopSync()
    return saved
  },
  setVersionedCell: async (order: EnrichedCustomerOrder, cell: string) => {
    if (!order.updated_at || !cell.trim() || cell.trim().length > 50) throw new Error('Перевірте комірку видачі.')
    const result = await pickingTill().setPickupCell(order.id, cell.trim(), order.updated_at)
    const saved = confirmedPicking(order, result)
    if (saved.pickup_cell?.trim() !== cell.trim()) throw new Error('Каса не підтвердила комірку. Звірте замовлення.')
    requestDesktopSync()
    return saved
  },
  listOrders: async () => {
    if (desktopBridge()?.orders?.list) return { data: await localOrders() }
    return api.get<{ data: EnrichedCustomerOrder[] }>('/api/v1/picking/orders')
  },

  getOrderDetails: async (id: string) => {
    const local = desktopBridge()?.orders?.get
    if (local) {
      const order = await local(id)
      if (!order) throw new Error('Замовлення не знайдено')
      return { data: enrich(order) }
    }
    return api.get<{ data: EnrichedCustomerOrder }>(`/api/v1/picking/orders/${id}`)
  },

  // 30.11.2026: екран знає, з якого замовлення позиція, — передає його, і каса не перечитує всі замовлення заради одного
  // рядка (раніше кожне «зібрано» читало до 500 замовлень із позиціями). Без orderId — як було.
  pickItem: async (itemId: string, status: 'pending' | 'arrived', orderId?: string) => {
    const local = desktopBridge()?.orders
    if (local?.list && local.updateItemStatus) {
      const owner = orderId ?? (await localOrders()).find((row) => row.items.some((item) => item.id === itemId))?.id
      if (!owner) throw new Error('Позицію замовлення не знайдено')
      const saved = await local.updateItemStatus(owner, itemId, status)
      requestDesktopSync()
      // Наступна відмітка постачальника має використовувати версію після сканування складу.
      return { data: { success: true }, order: saved?.id === owner && saved.updated_at && Array.isArray(saved.items) ? enrich(saved) : undefined }
    }
    return api.patch<{ data: { success: boolean } }>(`/api/v1/picking/items/${itemId}`, { item_status: status })
  },

  updatePickupCell: async (orderId: string, pickupCell: string) => {
    const local = desktopBridge()?.orders
    if (local?.get && local.save && local.updateStatus) {
      const order = await local.get(orderId)
      if (!order) throw new Error('Замовлення не знайдено')
      // 30.11.2026 (знайдено проходом на копії бази): каса з 27.09 не приймає правку замовлення без його версії —
      // комірка видачі зі «Збірки» не зберігалась узагалі («Немає версії замовлення»). Версію беремо з щойно прочитаного.
      await local.save({ ...order, pickup_cell: pickupCell, expected_updated_at: (order as { updated_at?: string }).updated_at }, orderId)
      await local.updateStatus(orderId, 'ready')
      requestDesktopSync()
      return { data: { success: true } }
    }
    return api.patch<{ data: { success: boolean } }>(`/api/v1/picking/orders/${orderId}/pickup-cell`, { pickup_cell: pickupCell })
  },
}
