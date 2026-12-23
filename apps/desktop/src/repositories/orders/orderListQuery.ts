import { orderListSearchSql } from './orderListSearch'
import { partialContactColumn } from './partialContact'
import { orderListDateSql, orderListOrderBy } from './orderListOrder'

/**
 * Вибірка списку замовлень каси (винесено з orderRepository.ts 12.12.2026 — правило власника про великі файли:
 * правка «по днях» зачепила саме цей шматок). Умови ті самі, що й були: магазин, не видалені, виключені id, клієнт,
 * чат, статуси, пошук словами; додано день (date_from/date_to) і порядок (sort) — orderListOrder.ts.
 */
export interface OrderListQueryInput {
  search?: string; status?: string; customer_id?: string; chat_id?: string; exclude_ids?: unknown
  date_from?: unknown; date_to?: unknown; sort?: unknown
  /** «До видачі»: до вибраних станів — ще й замовлення в роботі, де частина товару вже приїхала (23.12.2026). */
  with_arrived?: unknown
}

export function orderListQuery(tenantId: string, input: OrderListQueryInput, limit: number, offset: number): { sql: string; params: any[] } {
  const raw = String(input.search ?? '').trim()
  const params: any[] = [tenantId]
  let searchSql = ''
  const statuses = String(input.status ?? '').split(',').map((status) => status.trim()).filter(Boolean)
  let statusSql = ''
  const excluded = Array.isArray(input.exclude_ids) ? input.exclude_ids.filter(id => typeof id === 'string').slice(0, 500) : []
  if (excluded.length) { statusSql += ` AND o.id NOT IN (${excluded.map(() => '?').join(',')})`; params.push(...excluded) }
  if (input.customer_id) { statusSql += ' AND o.customer_id = ?'; params.push(input.customer_id) }
  if (input.chat_id) { statusSql += ' AND o.chat_id = ?'; params.push(input.chat_id) }
  if (statuses.length > 0) {
    const inStatus = `o.status IN (${statuses.map(() => '?').join(',')})`
    statusSql += input.with_arrived ? ` AND (${inStatus} OR (o.status IN ('new','in_progress','ordered') AND EXISTS (
      SELECT 1 FROM customer_order_items ai WHERE ai.order_id = o.id AND ai.tenant_id = o.tenant_id AND ai.deleted_at IS NULL AND ai.item_status = 'arrived')))` : ` AND ${inStatus}`
    params.push(...statuses)
  }
  const day = orderListDateSql(input)
  statusSql += day.sql
  params.push(...day.params)

  if (raw) {
    // 11.12.2026: запит за словами в будь-якому порядку — orders/orderListSearch.ts.
    const search = orderListSearchSql(raw)
    searchSql = search.sql
    params.push(...search.params)
  }
  params.push(limit, offset)
  const sql = `
      SELECT o.*, EXISTS(SELECT 1 FROM app_meta m WHERE m.key = 'notebook-order:' || o.tenant_id || ':' || o.id) AS from_notebook,
             ${partialContactColumn}, c.id AS customer_id_join, c.phone AS customer_phone,
             c.full_name AS customer_full_name, c.card_barcode AS customer_card_barcode,
             COALESCE(c.bonus_balance, 0) AS customer_bonus_balance
      FROM customer_orders o
      LEFT JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
      WHERE o.tenant_id = ? AND o.deleted_at IS NULL ${statusSql} ${searchSql}
      ORDER BY ${orderListOrderBy(input.sort)}
      LIMIT ? OFFSET ?
    `
  return { sql, params }
}
