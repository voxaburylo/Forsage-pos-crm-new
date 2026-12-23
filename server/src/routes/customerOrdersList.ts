import type { Request, Response, NextFunction } from 'express'
import { AppError } from '../middleware/errorHandler.js'
import { db } from '../db/supabase.js'
import { draftContactFilter } from './customerOrderVehicle.js'
import { orderListDay, orderListSortColumn } from './customerOrdersListOrder.js'
import { literalContainsFilter } from '../lib/postgrestLiteralSearch.js'

// PostgREST сприймає * як % у LIKE. Для запиту з реальною зірочкою — лише екранований літерал.
function contains(fields: string[], value: string): string {
  if (!value.includes('*')) return literalContainsFilter(fields, value)
  const literal = value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
  return fields.map(field => `${field}.imatch.${JSON.stringify(literal)}`).join(',')
}

function phonePattern(value: string): string | null {
  if (!/^[+()\d.\s-]+$/.test(value)) return null
  const digits = value.replace(/\D/g, '').replace(/^(?:0038|38|8)(?=0\d{9}$)/, '')
  return /^\d{3,15}$/.test(digits) ? JSON.stringify(digits.split('').join('[ ().-]*')) : null
}

// ->> дає JSON-текст масиву. Шукаємо лише в списку рядків, без ключів і сусідніх даних авто.
const textList = JSON.stringify(String.raw`^\["([^"\\]|\\.)*"(, "([^"\\]|\\.)*")*\]$`)

/** «До видачі» (23.12.2026): замовлення в роботі, де частина товару вже приїхала. Те саме правило — orderListQuery.ts каси. */
async function partlyArrivedOrderIds(tenantId: string): Promise<string[]> {
  const { data, error } = await db.from('customer_order_items')
    .select('order_id, order:customer_orders!inner(tenant_id,deleted_at,status)')
    .eq('order.tenant_id', tenantId)
    .is('order.deleted_at', null)
    .in('order.status', ['new', 'in_progress', 'ordered'])
    .eq('item_status', 'arrived')
    .limit(300)
  if (error) throw new AppError('DB_ERROR', 'Не вдалося завантажити замовлення.', 500)
  return [...new Set((data ?? []).map(row => row.order_id as string))]
}

/**
 * Список замовлень для вебу (винесено з customerOrders.ts 12.12.2026 — правило власника про великі файли: правка
 * «замовлення по днях» зачепила саме цей шматок). Додано день (date_from/date_to) і порядок (sort) — так само, як
 * у списку каси (apps/desktop/src/repositories/orders/orderListOrder.ts).
 */
// GET /api/v1/customer-orders — список замовлень
export async function listCustomerOrders(req: Request, res: Response, next: NextFunction) {
  try {
    const status     = req.query.status as string | undefined
    const customerId = req.query.customer_id as string | undefined
    const chatId     = req.query.chat_id as string | undefined
    const searchRaw  = String(req.query.search ?? '').replace(/[\u0000-\u001f]/g, ' ').trim()
    const perPage    = Math.min(parseInt(String(req.query.per_page ?? '200'), 10) || 200, 500)
    const offset     = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0)

    let query = db
      .from('customer_orders')
      .select('*, customer:customers(id, phone, full_name, card_barcode), items:customer_order_items(*)')
      .eq('tenant_id', req.user!.tenant_id)
      .is('deleted_at', null)
      .eq('customer.tenant_id', req.user!.tenant_id)
      .is('customer.deleted_at', null)

    if (customerId) query = query.eq('customer_id', customerId)
    // 12.12.2026: вибраний день (межі — моменти ISO від екрана).
    const day = orderListDay(req.query.date_from, req.query.date_to)
    if (day.from) query = query.gte('created_at', day.from)
    if (day.to) query = query.lt('created_at', day.to)
    if (chatId) query = query.eq('chat_id', chatId)
    if (status) {
      const statuses = status.split(',').map((s) => s.trim()).filter(Boolean)
      const partly = req.query.with_arrived ? await partlyArrivedOrderIds(req.user!.tenant_id) : []
      if (partly.length) query = query.or(`status.in.(${statuses.filter(s => /^[a-z_]+$/.test(s)).join(',')}),id.in.(${partly.join(',')})`)
      else if (statuses.length === 1) query = query.eq('status', statuses[0])
      else query = query.in('status', statuses)
    }
    if (searchRaw) {
      const phone = phonePattern(searchRaw)
      const customerFilters = [contains(['full_name', 'phone', 'card_barcode'], searchRaw)]
      if (phone) customerFilters.push(`phone.imatch.${phone}`)

      const [customers, items] = await Promise.all([
        db.from('customers')
          .select('id')
          .eq('tenant_id', req.user!.tenant_id)
          .is('deleted_at', null)
          .or(customerFilters.join(','))
          .limit(100),
        db.from('customer_order_items')
          .select('order_id, order:customer_orders!inner(tenant_id,deleted_at)')
          .eq('order.tenant_id', req.user!.tenant_id)
          .is('order.deleted_at', null)
          .or(contains(['name', 'sku'], searchRaw))
          .limit(200),
      ])
      if (customers.error || items.error) throw new AppError('DB_ERROR', 'Не вдалося виконати пошук замовлень.', 500)

      const contactPhone = 'vehicle_info->draft_contact->>phone'
      const contact = [contains(['vehicle_info->draft_contact->>name', contactPhone], searchRaw)]
      if (phone) contact.push(`${contactPhone}.imatch.${phone}`)
      const list = 'vehicle_info->>draft_list'
      const line = JSON.stringify(searchRaw).slice(1, -1)
      const orderFilters = [
        draftContactFilter(searchRaw),
        contains(['kp_number', 'vehicle_info->>vin', 'pickup_cell'], searchRaw),
        `and(customer_id.is.null,or(${contact.join(',')}))`,
        `and(status.in.(lead,quoted),${list}.match.${textList},${contains([list], line)})`,
      ]

      const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      if (uuidLike.test(searchRaw)) orderFilters.push(`id.eq.${searchRaw}`)
      const numericOrder = searchRaw.replace(/^(ORD-?|#)/i, '')
      if (/^\d{1,19}$/.test(numericOrder) && BigInt(numericOrder) <= 9223372036854775807n) {
        orderFilters.push(`order_number.eq.${BigInt(numericOrder)}`)
      }
      const customerIds = customers.data?.map(c => c.id).filter(id => uuidLike.test(id)) ?? []
      const itemOrderIds = [...new Set(items.data?.map(i => i.order_id).filter(id => uuidLike.test(id)))]
      if (customerIds.length) orderFilters.push(`customer_id.in.(${customerIds.join(',')})`)
      if (itemOrderIds.length) orderFilters.push(`id.in.(${itemOrderIds.join(',')})`)
      query = query.or(orderFilters.join(','))
    }

    const sort = orderListSortColumn(req.query.sort)
    const { data, error } = await query
      .order(sort.column, { ascending: sort.ascending })
      .order('id', { ascending: sort.ascending })
      .range(offset, offset + perPage)

    if (error) throw new AppError('DB_ERROR', 'Не вдалося завантажити замовлення.', 500)
    const rows = data ?? []
    res.json({ data: rows.slice(0, perPage), meta: { has_more: rows.length > perPage, offset, per_page: perPage } })
  } catch (err) { next(err) }
}
