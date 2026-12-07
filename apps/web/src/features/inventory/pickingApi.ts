import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import { requestDesktopSync } from '@/features/products/productApi'
import type { CustomerOrder } from '@/features/orders/orderApi'

export interface EnrichedOrderItem {
  id: string
  order_id: string
  name: string
  sku: string | null
  product_id: string | null
  supplier_id: string | null
  source_type: 'warehouse' | 'supplier'
  item_type?: 'product' | 'service'
  item_status: 'pending' | 'ordered' | 'arrived' | 'handed' | 'canceled'
  buy_price: number
  sell_price: number
  qty: number
  expected_date: string | null
  storage_bin: string | null
}

/**
 * Що збирати з полиці (07.12.2026, перевірка власника «шукай ще проблеми»): товар зі складу, не робота і не скасований.
 * Було: збірка рахувала й роботу («Заміна зчеплення» — «Зібрано 1 з 2», її не зібрати ніколи), і скасовану позицію
 * складу — тоді «усе зібрано» не наставало і збірку не можна було завершити.
 */
export function isPickLine(item: { source_type?: string | null; item_status?: string | null; item_type?: string | null }): boolean {
  return item.source_type === 'warehouse' && item.item_type !== 'service' && item.item_status !== 'canceled' && item.item_status !== 'returned'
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

export const pickingApi = {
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
      await local.updateItemStatus(owner, itemId, status)
      requestDesktopSync()
      return { data: { success: true } }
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
