import type { Request, Response, NextFunction } from 'express'
import { AppError } from '../middleware/errorHandler.js'
import { db } from '../db/supabase.js'
import { literalContainsFilter } from '../lib/postgrestLiteralSearch.js'
import { draftContactFilter, orderPhonePattern } from './customerOrderVehicle.js'
import { orderListDay, orderListSortColumn } from './customerOrdersListOrder.js'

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
    const searchRaw  = String(req.query.search ?? '').trim()
    const perPage    = Math.min(parseInt(String(req.query.per_page ?? '200'), 10) || 200, 500)
    const offset     = Math.max(parseInt(String(req.query.offset ?? '0'), 10) || 0, 0)

    let query = db
      .from('customer_orders')
      .select('*, customer:customers(id, phone, full_name, card_barcode), items:customer_order_items(*)')
      .eq('tenant_id', req.user!.tenant_id)
      .is('deleted_at', null)

    if (customerId) query = query.eq('customer_id', customerId)
    // 12.12.2026: вибраний день (межі — моменти ISO від екрана).
    const day = orderListDay(req.query.date_from, req.query.date_to)
    if (day.from) query = query.gte('created_at', day.from)
    if (day.to) query = query.lt('created_at', day.to)
    if (chatId) query = query.eq('chat_id', chatId)
    if (status) {
      const statuses = status.split(',').map((s) => s.trim()).filter(Boolean)
      if (statuses.length === 1) query = query.eq('status', statuses[0])
      else query = query.in('status', statuses)
    }
    if (searchRaw) {
      const digits = searchRaw.replace(/\D/g, '')
      const numericOrder = searchRaw.replace(/^(ORD-?|#)/i, '')
      const phone = orderPhonePattern(searchRaw)
      const customerOr = [literalContainsFilter(['full_name', 'phone', 'card_barcode'], searchRaw)]
      if (digits && digits !== searchRaw) customerOr.push(literalContainsFilter(['phone', 'card_barcode'], digits))
      if (phone) customerOr.push(`phone.match."${phone}"`)

      const { data: customers, error: customersError } = await db
        .from('customers')
        .select('id')
        .eq('tenant_id', req.user!.tenant_id)
        .is('deleted_at', null)
        .or(customerOr.join(','))
        .limit(100)
      if (customersError) throw new AppError('DB_ERROR', customersError.message, 500)
      const customerIds = (customers ?? []).map(c => c.id)

      const { data: matchedItems, error: itemSearchError } = await db
        .from('customer_order_items')
        .select('order_id, order:customer_orders!inner(tenant_id,deleted_at)')
        .eq('order.tenant_id', req.user!.tenant_id)
        .is('order.deleted_at', null)
        .or(literalContainsFilter(['name', 'sku'], searchRaw))
        .limit(200)
      if (itemSearchError) throw new AppError('DB_ERROR', itemSearchError.message, 500)
      const itemOrderIds = [...new Set((matchedItems ?? []).map(item => item.order_id))]

      const orderFilters = [
        literalContainsFilter(['kp_number', 'comment', 'vehicle_info->>vin', 'vehicle_info->>make', 'vehicle_info->>model'], searchRaw),
        draftContactFilter(searchRaw),
      ]
      const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      if (uuidLike.test(searchRaw)) orderFilters.push(`id.eq.${searchRaw}`)
      if (/^\d+$/.test(numericOrder) && Number.isSafeInteger(Number(numericOrder))) orderFilters.push(`order_number.eq.${Number(numericOrder)}`)
      if (customerIds.length > 0) orderFilters.push(`customer_id.in.(${customerIds.join(',')})`)
      if (itemOrderIds.length > 0) orderFilters.push(`id.in.(${itemOrderIds.join(',')})`)
      query = query.or(orderFilters.join(','))
    }

    const sort = orderListSortColumn(req.query.sort)
    const { data, error } = await query
      .order(sort.column, { ascending: sort.ascending })
      .order('id', { ascending: sort.ascending })
      .range(offset, offset + perPage)

    if (error) throw new AppError('DB_ERROR', error.message, 500)
    const rows = data ?? []
    res.json({ data: rows.slice(0, perPage), meta: { has_more: rows.length > perPage, offset, per_page: perPage } })
  } catch (err) { next(err) }
}
