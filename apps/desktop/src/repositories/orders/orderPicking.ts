import type { LocalDatabase } from '../../db/localDatabase'
import { itemReadyToHandOver } from './orderItemReadiness'

export type PickLine = {
  id: string; item_status: string; item_type?: string; product_id: string | null; source_type: string
  can_undo_arrival?: boolean
  partial_received_qty?: number
}
export type PickOrder = {
  status: string; updated_at: string; items: PickLine[]; sale_id?: string | null
}
const open = new Set(['new', 'in_progress', 'ordered', 'arrived', 'called', 'no_answer', 'ready'])

// Перевіряємо знімок у тій самій транзакції, яка змінить замовлення.
export function assertPickingVersion(order: PickOrder, expected: string) {
  if (!expected || typeof expected !== 'string' || expected !== order.updated_at)
    throw Error('Замовлення змінилося. Оновіть список і звірте позиції.')
  if (!open.has(order.status) || order.sale_id)
    throw Error('Збирати можна лише відкрите оформлене замовлення.')
  if (order.items.some(item => item.item_status === 'handed' || item.item_status === 'returned'))
    throw Error('У замовленні є видані або повернуті позиції. Звірте їх перед збіркою.')
}

export function assertItemChange(order: PickOrder, itemId: string, status: string, expected?: string) {
  if (expected !== undefined) assertPickingVersion(order, expected)
  const item = order.items.find(line => line.id === itemId)
  if (!item) throw Error('Позицію не знайдено')
  if (['canceled', 'handed', 'returned'].includes(item.item_status) || order.sale_id)
    throw Error('Позицію вже скасовано, видано або повернуто. Оновіть замовлення.')
  const supplier = item.source_type === 'supplier' && item.item_type !== 'service'
  if (supplier && item.item_status === 'arrived' && (status === 'ordered' || status === 'pending')) {
    if (!item.can_undo_arrival)
      throw Error('Надходження за накладною або без підтвердження ручної відмітки. Звірте прихід.')
    if (expected === undefined || status !== 'ordered')
      throw Error('Щоб скасувати ручну відмітку, оновіть замовлення та виберіть «Чекаємо».')
  }
  if (expected !== undefined) {
    if (status==='canceled') {
      if (!['pending','ordered'].includes(item.item_status)) throw Error('Стан позиції змінився. Звірте отриманий товар.')
      return item
    }
    if (item.item_type === 'service' || !['pending', 'ordered', 'arrived'].includes(status))
      throw Error('Під час збірки можна змінювати лише стан товару.')
    if (supplier && status === 'arrived' && item.item_status === 'pending')
      throw Error('Спочатку позначте, що товар замовлено в постачальника.')
    if (!supplier && status === 'arrived' && !item.product_id)
      throw Error('Спочатку прив’яжіть позицію до картки товару.')
  }
  return item.item_status !== status ? item : null
}

// Для старих накладних у квитанції є лише назва та кількість. Відкочуємо лише
// підтверджену ручну відмітку саме для цієї версії рядка, без пошуку за назвою.
const manualPrefix = 'order-manual-arrival:'
export const manualArrivalColumn = `CASE WHEN i.source_type = 'supplier' AND i.item_type <> 'service'
  AND i.item_status = 'arrived' THEN EXISTS (SELECT 1 FROM app_meta a
    WHERE a.key = '${manualPrefix}' || i.tenant_id || ':' || i.id AND a.updated_at = i.updated_at
      AND a.value_json = json_quote(i.order_id)) ELSE 0 END AS manual_arrival`

export function recordArrivalSource(db: LocalDatabase, tenant: string, orderId: string, item: PickLine, status: string,
  at: string, source: 'manual' | 'invoice') {
  if (item.source_type !== 'supplier' || item.item_type === 'service') return
  const key = manualPrefix + tenant + ':' + item.id
  if (status === 'arrived' && item.item_status === 'ordered' && source === 'manual') {
    db.prepare(`INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
      .run(key, JSON.stringify(orderId), at)
  } else if (item.item_status === 'arrived' || status === 'arrived') {
    db.prepare('DELETE FROM app_meta WHERE key=?').run(key)
  }
}

function assertPicked(lines: PickLine[]) {
  if (!lines.length || lines.some(item => !item.product_id || item.item_status !== 'arrived'))
    throw Error('Зберіть товари та прив’яжіть їх до карток. Самої броні для збірки недостатньо.')
}

export function hasPhysicalArrival(item: {item_status?: string; item_type?: string; product_id?: string | null; partial_received_qty?: number}) {
  if (item.item_type === 'service') return false
  if (item.item_status === 'arrived') return Boolean(item.product_id)
  return (item.item_status === 'ordered' || item.item_status === 'pending') && (item.partial_received_qty ?? 0) > 0
}

export function pickupCellState(order: PickOrder, cell: string, expected: string) {
  assertPickingVersion(order, expected)
  const value = typeof cell === 'string' ? cell.trim() : ''
  if (!value || value.length > 50 || /[\x00-\x1f\x7f]/.test(value))
    throw Error('Вкажіть комірку видачі до 50 символів в один рядок.')
  if (!order.items.some(hasPhysicalArrival)) throw Error('Зберіть товари та прив’яжіть їх до карток. Потрібна хоча б одна отримана деталь.')
  return { cell: value, status: order.status }
}

// У касі лишається звичайна видача з броні. При видачі зі збірки потрібна фізична відмітка товару.
export function assertPickedForIssue(order: PickOrder, expected: string, ids?: ReadonlySet<string>) {
  assertPickingVersion(order, expected)
  const selected = order.items.filter(item => item.item_status !== 'canceled' && (!ids || ids.has(item.id)))
  if (!selected.length || (ids && selected.length !== ids.size))
    throw Error('Звірте позиції для видачі.')
  const goods = selected.filter(item => item.item_type !== 'service')
  if (goods.length) assertPicked(goods)
  if (selected.some(item => item.item_type === 'service' && (!item.product_id || !itemReadyToHandOver(item, order.status))))
    throw Error('Звірте готовність послуги та її картку перед видачею.')
}
