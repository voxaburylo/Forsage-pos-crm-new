// Відбір замовлень у списку за рядком пошуку (винесено з OrdersPage.tsx 10.12.2026 — правило великих файлів).
//
// Список уже приходить відібраним касою (orderApi.list { search }), а тут відбирається ще раз — і відкидав замовлення,
// які каса знайшла за маркою чи моделлю авто: тут перевірявся лише VIN першого авто. З пакетом 190 (кілька авто в
// одному замовленні) так само зникали знайдені за VIN чи моделлю другого авто. Тепер авто перевіряються так само,
// як на касі (orderVehicleSearchText).
import { formatOrderNo } from './orderActions'
import { orderVehicleSearchText } from './orderCars'

export interface OrderListSearchRow {
  id: string
  order_number?: number | null
  kp_number?: string | null
  customer?: { full_name?: string | null; phone?: string | null } | null
  vehicle_info?: unknown
  items: ReadonlyArray<{ name: string; sku?: string | null }>
}

/** Чи підходить замовлення під рядок пошуку `sq` (уже в нижньому регістрі й без пробілів по краях). */
export function orderMatchesListSearch(order: OrderListSearchRow, sq: string): boolean {
  return Boolean(
    order.customer?.full_name?.toLowerCase().includes(sq) ||
    order.customer?.phone?.includes(sq) ||
    formatOrderNo(order).toLowerCase().includes(sq) ||
    (order.order_number != null && String(order.order_number).includes(sq)) ||
    (order.kp_number?.toLowerCase().includes(sq) ?? false) ||
    orderVehicleSearchText(order.vehicle_info).includes(sq) ||
    order.items.some(item =>
      item.name.toLowerCase().includes(sq) ||
      (item.sku?.toLowerCase().includes(sq) ?? false),
    ),
  )
}
