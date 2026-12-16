import type { LocalDatabase } from '../db/localDatabase'
import { orderCopyProjection } from './orderCopyNotes'
import { copyReceiptProjection } from '../repositories/orders/partialReceipt'

/**
 * 08.12.2026 (власник: «на другому і третьому ПК, якщо звʼязок із головним пропав, уся база замовлень має зберігатися теж;
 * головний усе одно лишається головним»): копія для ПК менеджера. Головний ПК віддає ці таблиці частинами, ПК менеджера
 * тримає їх в ОКРЕМОМУ файлі (lan-copy) і читає лише тоді, коли головного ПК не чути. Нічого з копії не йде назад:
 * нові замовлення без звʼязку, як і раніше, ідуть через чергу orderQueue.ts, а головний ПК перевіряє наявність сам.
 *
 * Групи оновлюються з різною частотою: замовлення, клієнти й резерви — часто (їх мало, вони міняються щохвилини),
 * довідник товарів — рідше (≈17 тис. карток і 16 тис. крос-номерів).
 */
export type CopyGroup = 'orders' | 'catalog'

/** Закриті замовлення в копії — за останні 90 днів (відкриті — усі). */
export const CLOSED_ORDERS_DAYS = 90
const CLOSED = "('completed','canceled','archived')"
const ORDER_SCOPE = `deleted_at IS NULL AND (status NOT IN ${CLOSED} OR updated_at >= :cutoff)`
const IN_ORDER_SCOPE = `deleted_at IS NULL AND order_id IN (SELECT id FROM customer_orders WHERE tenant_id = :tenant AND ${ORDER_SCOPE})`

export const COPY_TABLES: ReadonlyArray<{ table: string; group: CopyGroup; where: string }> = [
  { table: 'customers', group: 'orders', where: 'deleted_at IS NULL' },
  { table: 'customer_vehicles', group: 'orders', where: 'deleted_at IS NULL' },
  { table: 'customer_orders', group: 'orders', where: ORDER_SCOPE },
  { table: 'customer_order_items', group: 'orders', where: IN_ORDER_SCOPE },
  { table: 'order_payments', group: 'orders', where: IN_ORDER_SCOPE },
  { table: 'stock_reserves', group: 'orders', where: 'deleted_at IS NULL AND released_at IS NULL' },
  { table: 'categories', group: 'catalog', where: 'deleted_at IS NULL' },
  { table: 'brands', group: 'catalog', where: 'deleted_at IS NULL' },
  { table: 'products', group: 'catalog', where: 'deleted_at IS NULL' },
  { table: 'product_barcodes', group: 'catalog', where: 'deleted_at IS NULL' },
  { table: 'product_cross_numbers', group: 'catalog', where: 'deleted_at IS NULL' },
  { table: 'product_aliases', group: 'catalog', where: 'deleted_at IS NULL' },
]
export const COPY_GROUPS: readonly CopyGroup[] = ['orders', 'catalog']
export const ORDER_COPY_TABLES = new Set(COPY_TABLES.filter(spec => spec.group === 'orders' && spec.table.includes('order')).map(spec => spec.table))

/** Одна частина — не більше стількох рядків і приблизно стількох байтів (межа звʼязку двох ПК — 8 МБ). */
const PAGE_ROWS = 2_000
const PAGE_BYTES = 2 * 1024 * 1024

export interface CopyPage { table: string; columns: string[]; rows: unknown[][]; next: string | null; at: string }

/**
 * Головний ПК: наступна частина таблиці після `after` (за id). `withOrders: false` — працівник без права «Замовлення»:
 * самих замовлень у копії не буде (клієнти й товари — як і в його звичайній роботі).
 */
export function exportCopyPage(db: LocalDatabase, tenantId: string, input: unknown, options: { withOrders: boolean; now?: Date }): CopyPage {
  const request = (input ?? {}) as { table?: unknown; after?: unknown }
  const spec = COPY_TABLES.find(candidate => candidate.table === request.table)
  if (!spec) throw new Error('Цю таблицю не копіюють на ПК менеджера')
  const after = typeof request.after === 'string' && request.after.length <= 200 ? request.after : ''
  const at = (options.now ?? new Date()).toISOString()
  const columns = (db.prepare(`PRAGMA table_info(${spec.table})`).all() as Array<{ name: string }>).map(column => column.name)
  if (!options.withOrders && ORDER_COPY_TABLES.has(spec.table)) return { table: spec.table, columns, rows: [], next: null, at }
  const cutoff = new Date((options.now ?? new Date()).getTime() - CLOSED_ORDERS_DAYS * 86_400_000).toISOString()
  const items = spec.table === 'customer_order_items'
  const projection = items ? copyReceiptProjection(columns) : spec.table === 'customer_orders' ? orderCopyProjection(columns) : '*'
  const statement = db.prepare(`SELECT ${projection} FROM ${spec.table}${items?' AS i':''} WHERE tenant_id = :tenant AND (${spec.where}) AND id > :after ORDER BY id LIMIT :limit`)
  const params: Record<string, string | number> = { tenant: tenantId, after, limit: PAGE_ROWS + 1 }
  if (spec.where.includes(':cutoff')) params.cutoff = cutoff
  const found = statement.all(params) as Array<Record<string, unknown>>
  const rows: unknown[][] = []
  let bytes = 0
  let next: string | null = null
  for (const row of found) {
    if (rows.length >= PAGE_ROWS || (rows.length > 0 && bytes >= PAGE_BYTES)) { next = String(rows[rows.length - 1][columns.indexOf('id')]); break }
    const values = columns.map(column => row[column] ?? null)
    bytes += Buffer.byteLength(JSON.stringify(values))
    rows.push(values)
  }
  return { table: spec.table, columns, rows, next, at }
}
