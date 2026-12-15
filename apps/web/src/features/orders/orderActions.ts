import { carsFromVehicleInfo } from './orderCars'
import { draftCar } from './quickDraft'

/**
 * Людський номер замовлення (ORD-8): #1043 якщо є order_number,
 * інакше старий kp_number, інакше короткий хеш UUID.
 */
export function formatOrderNo(o: { order_number?: number | null; kp_number?: string | null; id: string }): string {
  if (o.order_number != null) return `#${o.order_number}`
  if (o.kp_number) return o.kp_number
  return `#${o.id.slice(0, 8)}`
}

interface RepeatableItem {
  id?: string
  item_status?: string
  item_type?: string
  source_type?: string
  name: string
  sku?: string | null
  qty?: number
  sell_price?: number
  supplier_id?: string | null
  product_id?: string | null
  expected_date?: string | null
}

interface RepeatableOrder {
  customer_id?: string | null
  vehicle_info?: unknown
  items?: RepeatableItem[]
}

/**
 * Готує payload для повторення замовлення (ORD-2) і кладе його в sessionStorage.
 * OrderFormPage при відкритті /orders/new зчитує його й заповнює форму
 * (клієнт, авто, позиції) — менеджеру лишається тільки підтвердити.
 */
export function startRepeatOrder(
  order: RepeatableOrder,
  navigate: (path: string) => void,
) {
  // 10.12.2026: замовлення на кілька авто — позиція лишається при своєму авто (orderCars.ts).
  const { carOf } = carsFromVehicleInfo(order.vehicle_info)
  const payload = {
    customer_id: order.customer_id ?? null,
    vehicle_info: draftCar(order.vehicle_info as Parameters<typeof draftCar>[0]),
    items: (order.items ?? []).filter(it => !['canceled', 'returned'].includes(it.item_status ?? '')).map((it) => ({
      ...(it.id && carOf.get(it.id) ? { car_key: carOf.get(it.id) } : {}),
      name: it.name,
      sku: it.sku ?? '',
      qty: String(it.qty ?? 1),
      sell_price: ((it.sell_price ?? 0) / 100).toFixed(2),
      // Saved prices are already net per line. Do not apply the card discount a second time.
      sell_manual: (it.sell_price ?? 0) > 0,
      discount_input: (it.sell_price ?? 0) > 0 ? '0' : '',
      item_type: it.item_type ?? 'product',
      source_type: it.source_type ?? (it.product_id ? 'warehouse' : 'supplier'),
      supplier_id: it.supplier_id ?? '',
      product_id: it.product_id ?? null,
      expected_date: '',
    })),
  }
  sessionStorage.setItem('duplicate_order_payload', JSON.stringify(payload))
  navigate('/orders/new')
}
