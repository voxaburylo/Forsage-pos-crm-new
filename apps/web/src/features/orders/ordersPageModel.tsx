// Таблиці станів і типи списку замовлень. Винесено з OrdersPage.tsx 10.12.2026 разом з OrderInlineView
// (правило власника 26.11: файл понад 1 500 рядків — зачеплену частину виносимо окремим файлом). Без змін.
import { ClipboardList, FilePen, MessageSquare, Phone } from 'lucide-react'

export type BadgeColor = 'green' | 'orange' | 'red' | 'blue' | 'gray' | 'yellow'

export const STATUS_CONFIG: Record<string, { label: string; color: BadgeColor; hint?: string }> = {
  lead:       { label: 'Чернетка',    color: 'blue',   hint: 'Ще не оформлене замовлення — товар не бронюється' },
  quoted:     { label: 'Чернетка',    color: 'gray',   hint: 'Неоформлене замовлення' },
  new:        { label: 'Нове',         color: 'gray',   hint: 'Нове замовлення, ще не опрацьоване менеджером' },
  in_progress:{ label: 'В роботі',     color: 'yellow', hint: 'Замовлення в роботі' },
  ordered:    { label: 'Замовлено',    color: 'yellow', hint: 'Замовлено в постачальника — очікуємо надходження' },
  arrived:    { label: 'Приїхало',      color: 'green',  hint: 'Товар прибув на склад — можна повідомити клієнта' },
  called:     { label: 'Дозвін',       color: 'gray',   hint: 'Клієнта повідомлено про готовність' },
  no_answer:  { label: 'Недозвін',     color: 'gray', hint: 'Клієнт не відповів — передзвонити' },
  ready:      { label: 'До видачі',    color: 'green',  hint: 'Готове до видачі клієнту' },
  completed:  { label: 'Видано',       color: 'green',  hint: 'Видано клієнту — угоду закрито' },
  canceled:   { label: 'Скасовано',    color: 'red',    hint: 'Замовлення скасовано' },
  archived:   { label: 'Архів',       color: 'gray',   hint: 'Закрита історична версія замовлення' },
}

// Кольорові статуси позицій замовлення (ORD-18)
export const ITEM_STATUS_CONFIG: Record<string, { label: string; cls: string }> = {
  pending:  { label: 'Очікує',     cls: 'bg-gray-100 text-gray-600' },
  ordered:  { label: 'Замовлено',  cls: 'bg-yellow-100 text-yellow-700' },
  arrived:  { label: 'Приїхало',    cls: 'bg-green-100 text-green-700' },
  handed:   { label: 'Видано',     cls: 'bg-blue-100 text-blue-700' },
  canceled: { label: 'Скасовано',  cls: 'bg-red-100 text-red-700' },
  returned: { label: 'Повернено',  cls: 'bg-purple-100 text-purple-700' },
}

export const SOURCE_CONFIG: Record<string, { label: string; icon: React.ReactNode }> = {
  walk_in:      { label: 'Магазин',   icon: <ClipboardList size={10} /> },
  phone:        { label: 'Телефон',   icon: <Phone size={10} /> },
  messenger:    { label: 'Чат',       icon: <MessageSquare size={10} /> },
  telegram_bot: { label: 'Telegram',  icon: <MessageSquare size={10} /> },
  mobile_draft: { label: 'Мобільний', icon: <FilePen size={10} /> },
  site:         { label: 'Сайт',      icon: <ClipboardList size={10} /> },
}

export const ITEM_STATUS_ACTIONS: Record<string, Array<{ status: string; label: string; icon: string }>> = {
  pending: [
    { status: 'ordered',  label: 'Замовлено постачальнику', icon: '📥' },
    { status: 'canceled', label: 'Скасувати позицію', icon: '❌' },
  ],
  ordered: [
    { status: 'arrived',  label: 'Приїхало',  icon: '📦' },
    { status: 'canceled', label: 'Скасувати позицію', icon: '❌' },
  ],
}

export interface OrderItem {
  item_type?: 'product' | 'service'
  partial_received_qty?: number
  can_undo_arrival?: boolean
  id: string
  product_id: string | null
  sku: string | null
  name: string
  supplier_id: string | null
  source_type: string
  item_status: string
  buy_price: number
  sell_price: number
  qty: number
  expected_date: string | null
  variants?: Array<{ brand: string; price: number; is_recommended: boolean }>
  is_draft_note?: boolean
  core_deposit_amount?: number
  core_return_status?: string
}

export interface CustomerOrder {
  sale_id?: string | null
  lan_sync?: { state: 'pending' | 'blocked' | 'cached'; message: string }
  id: string
  order_number: number | null
  kp_number: string | null
  customer_id: string | null
  manager_id: string
  vehicle_info: { make?: string; model?: string; year?: number; vin?: string } | null
  status: string
  source: string
  prepayment: number
  prepayment_method: string | null
  total_amount: number
  total_paid: number
  discount_amount?: number
  updated_at?: string
  chat_id: string | null
  comment: string | null
  created_at: string
  sent_to_telegram_at: string | null
  pickup_deadline_at: string | null
  pickup_cell?: string | null
  partial_contact?: 'called' | 'no_answer' | 'changed'
  partial_contact_at?: string
  customer: { id: string; phone: string; full_name: string | null } | null
  items: OrderItem[]
}
