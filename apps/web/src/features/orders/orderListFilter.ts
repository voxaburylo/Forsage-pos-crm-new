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
import { readDraftContact } from './draftAge'
import { formatOrderNo } from './orderActions'
import { orderVehicleSearchText } from './orderCars'
import { orderContact, quickDraftList } from './quickDraft'
import { ACTIVE_ORDER_STATUSES } from './orderStatus'
import { READY_ORDER_STATUSES, WORK_ORDER_STATUSES } from './orderUx'
import { orderDayRange, type OrderListSort } from './orderListDays'
import type { OrderStatusTab } from './OrderStatusTabs'
import type { OrderListFilters } from './orderApi'

export interface OrderListSearchRow {
  id: string
  status?: string
  customer_id?: string | null
  order_number?: number | null
  kp_number?: string | null
  comment?: string | null
  pickup_cell?: string | null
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

/**
 * 11.12.2026 (незручність 8): запит ділиться на слова, і підходить замовлення, де знайшлось КОЖНЕ слово («Олег
 * Петренко», «Петренко Megane», «колодки фільтр»); «№260» і «#260» — номер; назва й артикул позиції порівнюються ще й
 * без пробілів і розділових знаків («GDB 1330» = «GDB1330», «W753» = «W75/3»). Запит, схожий на телефон, — цілим.
 * Те саме правило — на касі (apps/desktop/src/repositories/orders/orderListSearch.ts): міняти разом.
 */
export const ORDER_SEARCH_MAX_WORDS = 6
export function orderSearchWords(raw: string): string[] {
  const text = raw.trim()
  if (!text) return []
  if (orderPhoneNeedle(text)) return [text]
  const words = text.split(/\s+/).map(word => (word.startsWith('#') || word.startsWith('№') ? word.slice(1) : word)).filter(Boolean)
  return (words.length ? words : [text]).slice(0, ORDER_SEARCH_MAX_WORDS)
}

/** Без пробілів і розділових знаків, малими літерами: «W75/3» → «w753». */
export function compactSearchText(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** Чи підходить замовлення під рядок пошуку `sq` (уже в нижньому регістрі й без пробілів по краях). */
export function orderMatchesListSearch(order: OrderListSearchRow, sq: string): boolean {
  return orderSearchWords(sq).every(word => orderMatchesWord(order, word))
}

function orderMatchesWord(order: OrderListSearchRow, sq: string): boolean {
  const phone = orderPhoneNeedle(sq)
  const compact = compactSearchText(sq)
  const legacy = !order.customer && !order.customer_id && (!order.status || ['lead','quoted'].includes(order.status)) && readDraftContact(order.vehicle_info)
  const contact = legacy ? {name:legacy.name ?? '',phone:legacy.phone ?? ''} : orderContact(order)
  const lines = quickDraftList({status:order.status ?? '',vehicle_info:order.vehicle_info})
  return Boolean(
    (compact.length >= 3 && order.items.some(item => compactSearchText(item.name).includes(compact) || compactSearchText(item.sku).includes(compact))) ||
    contact.name.toLowerCase().includes(sq) ||
    contact.phone.includes(sq) ||
    (phone && phoneKey(contact.phone).includes(phone)) ||
    lines?.some(line=>line.toLowerCase().includes(sq) || (compact.length>=3 && compactSearchText(line).includes(compact))) ||
    (order.customer?.card_barcode?.toLowerCase().includes(sq) ?? false) ||
    (order.comment?.toLowerCase().includes(sq) ?? false) ||
    (order.pickup_cell?.toLowerCase().includes(sq) ?? false) ||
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

export function listSearchForTab(tab: string, chatMode: boolean, search: string): string | undefined {
  return chatMode || tab === 'bots' ? undefined : search.trim() || undefined
}

export const SEARCHABLE_ORDER_STATUSES = 'lead,quoted,' + ACTIVE_ORDER_STATUSES + ',completed,archived,canceled'

const statuses: Record<OrderStatusTab,string> = {
  all:SEARCHABLE_ORDER_STATUSES,
  open:'lead,quoted,' + ACTIVE_ORDER_STATUSES,
  active:WORK_ORDER_STATUSES.join(','),
  ready:READY_ORDER_STATUSES.join(','),
  completed:'completed,archived',
  canceled:'canceled',
  drafts:'lead,quoted',
}

// Apply scope before LIMIT/OFFSET, including over the bridge to the main PC.
// Drafts and chat history do not inherit a search typed in the orders list.
export function orderListScope(tab: OrderStatusTab | 'bots', chatMode:boolean, query:string, sort:OrderListSort, day:string): OrderListFilters {
  if (chatMode || tab === 'bots') return {}
  const search = listSearchForTab(tab,chatMode,query)
  if (tab === 'drafts') return {sort: 'updated_desc', status: statuses.drafts, ...(search ? {search} : {})}
  if (search) return {search,sort,status:SEARCHABLE_ORDER_STATUSES}
  // with_arrived: ще й замовлення «в роботі», де частина товару вже приїхала (каса, сервер — той самий параметр).
  return {sort,status:statuses[tab],...(tab === 'ready' ? {with_arrived:'1'} : {}),...(orderDayRange(day) ?? {})}
}

// Search pages have their own cursor. Clearing the field returns to the previous
// filtered page, even after a trip to the order card or page 2 of search results.
export function changeOrderSearch<T extends {search:string;offset:number;beforeSearchOffset?:number}>(view:T,search:string):T {
  if (view.search.trim()===search.trim()) return {...view,search}
  return {...view,search,
    offset:search.trim() ? 0 : view.beforeSearchOffset ?? 0,
    beforeSearchOffset:search.trim() ? (view.search.trim() ? view.beforeSearchOffset : view.offset) : undefined,
  }
}
