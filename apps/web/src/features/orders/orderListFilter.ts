// Відбір замовлень у списку за рядком пошуку (винесено з OrdersPage.tsx 10.12.2026 — правило великих файлів).
//
// Список уже приходить відібраним касою (orderApi.list { search }), а тут відбирається ще раз — і відкидав замовлення,
// які каса знайшла за маркою чи моделлю авто: тут перевірявся лише VIN першого авто. З пакетом 190 (кілька авто в
// одному замовленні) так само зникали знайдені за VIN чи моделлю другого авто. Тепер авто перевіряються так само,
// як на касі (orderVehicleSearchText).
//
// 10.12.2026 (огляд після пакета 191): так само відкидалось знайдене касою за коментарем (напр. «Залишок замовлення №12»
// після часткової видачі), карткою клієнта (штрихкод) і телефоном, набраним із пробілами чи дужками
// («067 123 45 67»). Тепер ці поля перевіряються так само, як у orderRepository.listOrders на касі.
import { formatOrderNo } from './orderActions'
import { orderVehicleSearchText } from './orderCars'

export interface OrderListSearchRow {
  id: string
  order_number?: number | null
  kp_number?: string | null
  comment?: string | null
  customer?: { full_name?: string | null; phone?: string | null; card_barcode?: string | null } | null
  vehicle_info?: unknown
  items: ReadonlyArray<{ name: string; sku?: string | null }>
}

/** Цифри телефону, як їх порівнює каса (customerPhoneKey): 10 цифр із нулем попереду — з «38». */
function phoneKey(value: string): string {
  const digits = value.replace(/\D/g, '')
  return digits.length === 10 && digits.startsWith('0') ? '38' + digits : digits
}

/** Запит, схожий на телефон (лише цифри, пробіли, +, дужки, дефіси, крапки; від 3 цифр) — як orderPhoneNeedle на касі. */
export function orderPhoneNeedle(raw: string): string {
  if (!/^[+()\d.\s-]+$/.test(raw)) return ''
  const key = phoneKey(raw)
  return key.length >= 3 ? key : ''
}

/** Чи підходить замовлення під рядок пошуку `sq` (уже в нижньому регістрі й без пробілів по краях). */
export function orderMatchesListSearch(order: OrderListSearchRow, sq: string): boolean {
  const phone = orderPhoneNeedle(sq)
  return Boolean(
    order.customer?.full_name?.toLowerCase().includes(sq) ||
    order.customer?.phone?.includes(sq) ||
    (phone && order.customer?.phone && phoneKey(order.customer.phone).includes(phone)) ||
    (order.customer?.card_barcode?.toLowerCase().includes(sq) ?? false) ||
    (order.comment?.toLowerCase().includes(sq) ?? false) ||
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
