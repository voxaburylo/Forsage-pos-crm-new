import { assertPaymentSnapshot, type PaymentSnapshot } from './orders/paymentSnapshot'
import { createHash, randomUUID } from 'node:crypto'
import { assertOrderItemAmounts, assertOrderTotal } from './orderValidation'
import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../db/localTypes'
import type { DebtApproval } from './pos/debtGuard'
import { LocalPosRepository } from './posRepository'
import { syncOrderReserves } from './orders/orderReserves'
import { listSupplierOrderLines, type SupplierOrderLine } from './orders/supplierOrderLines'
import { hasInitialStatus, initialOrderStatus, isNotebookInitialStatus, REGISTERED_INITIAL_STATUS } from './orders/orderInitialStatus'
import { itemReadyToHandOver, orderStatusAfterSave, orderStatusFromItems, type ReadinessItem } from './orders/orderItemReadiness'
import { assertItemChange, assertPickedForIssue, hasPhysicalArrival, manualArrivalColumn, pickupCellState, recordArrivalSource, type PickLine } from './orders/orderPicking'
import { arrivalPrefix, carryPartialArrival, partialReceiptColumn } from './orders/partialReceipt'
import { clearPartialContact, partialContactColumn, readPartialContact, recipientChanged, recordPartialContact } from './orders/partialContact'
import { orderPhoneNeedle } from './orders/orderListSearch'
import { orderListQuery } from './orders/orderListQuery'
import { issueItems, checkIssuePayment, planOrderIssue } from './orders/orderIssuePlan'
import { addIssueDebt, accrueIssueCashback } from './orders/orderIssueCustomer'
import { checkOrderBonus, spendOrderBonus } from './orders/orderBonusPayment'
import { runPartialIssue, splitQuantities, type PartialRequest, type PartialPlan } from './orders/partialIssue'
import { readOrderSplit, rememberOrderSplit } from './orders/orderSplitLinks'
import { nextOrderNumber } from './orders/orderNumber'
import { checkedSupplierRows, rowsThatCanArrive, type ArrivalSnapshot, type BulkArrivalRow } from './orders/orderBulkArrival'
import { LocalStaffRepository } from './staffRepository'
import { stockQuantity, subtractStockQuantity } from './stockQuantity'
import { assertPaidFits } from './orders/paidOrderEdit'
import { assertPickingVersion } from './orders/orderPicking'
import { bindOrderProduct, protectReceivedLines, receivePackages, undoPackage, type LinkProduct } from './orders/orderPackages'

const skuKey = (value: unknown) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')

function nowIso(): string { return new Date().toISOString() }
function dayStamp(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
}
function num(value: unknown): number { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0 }
function boolInt(value: unknown): number { return value === true || value === 1 ? 1 : 0 }
function pageInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.trunc(parsed))) : fallback
}
function parseJson(value: string | null): any { if (!value) return null; try { return JSON.parse(value) } catch { return null } }

const ACTIVE_STATUSES = ['lead', 'quoted', 'new', 'in_progress', 'ordered', 'arrived', 'called', 'no_answer', 'ready']
const NON_ISSUEABLE = new Set(['lead', 'quoted', 'canceled', 'archived'])
const TERMINAL_STATUSES = new Set(['completed', 'canceled', 'archived'])
const MANUAL_ORDER_STATUSES = new Set(['lead', 'quoted', 'new', 'in_progress', 'ordered', 'arrived', 'called', 'no_answer', 'ready'])
const MANUAL_ITEM_STATUSES = new Set(['pending', 'ordered', 'arrived', 'canceled'])
const ORDER_STATUS_TRANSITIONS: Record<string, string[]> = {
  lead: ['new', 'in_progress', 'ordered'],
  quoted: ['new', 'in_progress', 'ordered'],
  new: ['in_progress', 'ordered'],
  in_progress: ['new', 'ordered'],
  ordered: ['new'],
  arrived: ['called', 'no_answer'],
  ready: ['called', 'no_answer'],
  called: ['no_answer', 'ready'],
  no_answer: ['called', 'ready'],
}

/**
 * 22.11.2026 (перенесення з блокнота): нове замовлення може одразу отримати стан із зошита —
 * «замовлено, чекаємо», «прибуло», «клієнту подзвонили» або «видано» (перекреслене → архів).
 * Лише при СТВОРЕННІ; гроші й залишки не зачіпаються: оплати приймає тільки каса.
 */
const notebookOrderKey = (tenantId: string, orderId: string) => `notebook-order:${tenantId}:${orderId}`
/**
 * 24.11.2026 (план C2): мініатюра позиції замовлення (вирізана зі скриншота кошика або взята з довідника за артикулом).
 * Живе лише на головному ПК (app_meta), без зміни схеми бази: відкат на попередню збірку лишається можливим,
 * а на сервер мініатюри не їдуть — веб бачить їх через головний ПК.
 */
const itemPhotoKey = (tenantId: string, itemId: string) => `order-item-photo:${tenantId}:${itemId}`
const ITEM_PHOTO_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/
const ITEM_PHOTO_MAX_CHARS = 80_000
const photoSkuKey = (value: unknown) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')

function canChangeOrderStatus(from: string, to: string): boolean {
  return from === to || (ORDER_STATUS_TRANSITIONS[from] ?? []).includes(to)
}

export interface OrderPartSuggestion { name: string; sku: string; buy_price: number; sell_price: number; supplier_id: string | null; supplier_name: string | null; last_used_at: string; photo?: string | null }
export interface InvoiceArrivalOrder { updated_at: string; order_id: string; order_number: number; customer_name: string | null; customer_phone: string | null; items: Array<{ name: string; qty: number }>; complete: boolean }
export interface InvoiceArrivalShortage { order_number: number; name: string; needed: number; available: number }
export type { SupplierOrderLine } from './orders/supplierOrderLines'
type LocalOrderItemState = { item_status: string; source_type: string | null; sell_price: number; qty: number; core_deposit_amount: number }


type PaymentMethod = 'cash' | 'card' | 'transfer' | 'account' | 'bonus'

function isUnpricedOrder(order: any): boolean {
  if (!['lead', 'quoted', 'new'].includes(order.status) || num(order.total_amount) !== 0) return false
  const active = order.items.filter((item: any) => !['canceled', 'returned'].includes(item.item_status))
  return (order.items.length === 0 || active.length > 0)
    && active.every((item: any) => num(item.sell_price) === 0 && num(item.core_deposit_amount) === 0)
}

/** 22.11.2026 (етап 6): однаковий платіж за те саме замовлення протягом 2 хв — питаємо, чи це не повтор. */
export const ORDER_PAYMENT_REPEAT_WINDOW_MS = 120_000
export const ORDER_PAYMENT_REPEAT_MARK = 'Такий самий платіж за це замовлення вже внесено щойно'

export class LocalOrderRepository {
  private readonly pos: LocalPosRepository

  constructor(private readonly db: LocalDatabase) {
    this.pos = new LocalPosRepository(db)
  }

  listOrders(input: { tenant_id?: string; offset?: number; limit?: number; search?: string; status?: string; customer_id?: string; chat_id?: string; exclude_ids?: string[]; date_from?: string; date_to?: string; sort?: string; with_arrived?: string } = {}): any[] {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const offset = pageInteger(input.offset ?? 0, 0, 0, Number.MAX_SAFE_INTEGER)
    const limit = pageInteger(input.limit ?? 200, 200, 1, 500)
    // 12.12.2026: вибірка (з днем і порядком) — orders/orderListQuery.ts.
    const query = orderListQuery(tenantId, input, limit, offset)
    const rows = this.db.prepare(query.sql).all(...query.params) as any[]
    return this.decorateOrders(rows, tenantId)
  }

  /**
   * `picking: true` — лічильник «Збірка замовлень» у меню: те саме правило, що й список збірки (inPickingQueue у вебі):
   * «нове» замовлення рахується, лише коли в ньому є що взяти зі складу; зібране замовлення з коміркою видачі — не рахується.
   * 30.11.2026: меню рахувало за самим статусом і показувало 5, коли в списку було 1.
   */
  countOrders(input: { tenant_id?: string; statuses?: string[]; picking?: boolean } = {}): number {
    const statuses = [...new Set(input.statuses ?? [])]
    if (!statuses.length) return 0
    if (statuses.length > 16 || statuses.some(status => !ACTIVE_STATUSES.includes(status) && !TERMINAL_STATUSES.has(status))) throw new Error('Некоректні статуси замовлень')
    const live = "i.order_id = o.id AND i.tenant_id = o.tenant_id AND i.deleted_at IS NULL AND COALESCE(i.item_type, 'product') <> 'service' AND COALESCE(i.item_status, 'pending') NOT IN ('canceled', 'returned')"
    const picking = input.picking !== true ? '' : `
        AND (o.status <> 'new' OR EXISTS (SELECT 1 FROM customer_order_items i WHERE ${live} AND i.source_type = 'warehouse'))
        AND NOT (TRIM(COALESCE(o.pickup_cell, '')) <> ''
          AND EXISTS (SELECT 1 FROM customer_order_items i WHERE ${live})
          AND NOT EXISTS (SELECT 1 FROM customer_order_items i WHERE ${live} AND COALESCE(i.item_status, 'pending') NOT IN ('arrived', 'handed')))`
    const row = this.db.prepare(`SELECT COUNT(*) AS total FROM customer_orders o
      WHERE o.tenant_id = ? AND o.deleted_at IS NULL AND o.status IN (${statuses.map(() => '?').join(',')})${picking}`)
      .get(input.tenant_id ?? DEFAULT_TENANT_ID, ...statuses) as { total: number }
    return Number(row.total)
  }

  saveOrder(input: any, orderId?: string): any {
    return this.db.transaction(() => this.saveOrderInTransaction(input, orderId))
  }

  /** Read-only acknowledgment: never repeat a save just to find out whether it committed. */
  getSaveResult(operationId: string, managerId: string, tenantId = DEFAULT_TENANT_ID, orderId?: string): any {
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(operationId)) throw new Error('Некоректний номер операції замовлення')
    const key = orderId ? `order-update:${tenantId}:${orderId}:${operationId}` : `order-create:${tenantId}:${operationId}`
    const receipt = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(key) as { value_json: string } | undefined
    if (!receipt) return null
    const saved = JSON.parse(receipt.value_json)
    const order = this.getOrder(saved.id, tenantId)
    if ((saved.managerId ?? order?.manager_id) !== managerId) throw new Error('Операція замовлення належить іншому працівнику')
    if (!order) throw new Error('Раніше збережене замовлення видалене. Новий запис автоматично не створюється.')
    return order
  }

  /** Durable LAN acknowledgment. A lost response can be replayed without creating or reserving twice. */
  acceptOfflineOrder(envelope: any, session: { id: string; tenant_id: string }): any {
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(String(envelope?.operation_id ?? ''))) throw new Error('Некоректний номер операції замовлення')
    const tenantId = session.tenant_id
    const key = `lan-order-receipt:v1:${tenantId}:${session.id}:${envelope.operation_id}`
    const fingerprint = createHash('sha256').update(JSON.stringify(envelope)).digest('hex')
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(key) as { value_json: string } | undefined
      if (row) {
        const receipt = JSON.parse(row.value_json)
        if (receipt.fingerprint !== fingerprint) throw new Error('Повтор операції містить інші дані')
        return receipt.result
      }
      const body = envelope.input
      if (!body || !Array.isArray(body.items)) throw new Error('Немає позицій замовлення')
      if (body.tenant_id && body.tenant_id !== tenantId) throw new Error('Операція належить іншому магазину')
      if (Number(body.prepayment || 0) || body.prepayment_method || body.exchange_source_order_id) throw new Error('Оплати та обмін не приймаються через чергу замовлень')
      if (envelope.order_id && !envelope.expected_updated_at) throw new Error('Немає версії замовлення для безпечного редагування')
      const existing = envelope.order_id ? this.getOrder(String(envelope.order_id), tenantId) : null
      for (const item of body.items) {
        const before = existing?.items?.find((row: any) => row.id === item.id)
        if ((item.item_status ?? 'pending') !== (before?.item_status ?? 'pending')) throw new Error('Статус товару змінився на головному ПК. Перевірте замовлення.')
        if (item.product_id && !this.db.prepare('SELECT id FROM products WHERE id=? AND tenant_id=? AND deleted_at IS NULL').get(item.product_id, tenantId)) throw new Error('Товар замовлення не знайдений на головному ПК')
      }
      if (body.customer_id && !this.db.prepare('SELECT id FROM customers WHERE id=? AND tenant_id=? AND deleted_at IS NULL').get(body.customer_id, tenantId)) throw new Error('Клієнт замовлення не знайдений на головному ПК')
      let result = this.saveOrder({
        tenant_id: tenantId, manager_id: session.id,
        customer_id: body.customer_id, chat_id: body.chat_id, vehicle_info: body.vehicle_info,
        comment: body.comment, source: body.source, items: body.items,
        expected_updated_at: envelope.expected_updated_at,
        // 28.11.2026: «Оформити замовлення» без зв'язку — створюємо оформленим (з бронню); лише нове й лише 'new'.
        ...(!envelope.order_id && body.initial_status === REGISTERED_INITIAL_STATUS ? { initial_status: REGISTERED_INITIAL_STATUS } : {}),
      }, envelope.order_id || undefined)
      // The receipt must cover both the edited draft and registration. Replaying it cannot reserve twice.
      if (envelope.order_id && body.register_on_delivery === true && ['lead', 'quoted'].includes(result.status)) {
        result = this.updateOrderStatusInTransaction(result.id, 'new', tenantId)
      }
      this.db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)')
        .run(key, JSON.stringify({ fingerprint, result }), nowIso())
      return result
    })
  }

  private nextTimestamp(tenantId: string, orderId?: string): string {
    const prior = orderId ? this.db.prepare('SELECT updated_at FROM customer_orders WHERE id = ? AND tenant_id = ?')
      .get(orderId, tenantId) as { updated_at: string } | undefined : undefined
    const previous = prior ? Date.parse(prior.updated_at) : 0
    return new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString()
  }

  private saveOrderInTransaction(input: any, orderId?: string): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    if (input.operation_id && !/^[a-zA-Z0-9-]{16,80}$/.test(String(input.operation_id))) throw new Error('Некоректний номер операції замовлення')
    const receiptKey = input.operation_id ? (orderId ? `order-update:${tenantId}:${orderId}:${input.operation_id}` : `order-create:${tenantId}:${input.operation_id}`) : null
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    if (receiptKey) {
      const receipt = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(receiptKey) as { value_json: string } | undefined
      if (receipt) {
        const saved = JSON.parse(receipt.value_json)
        if (saved.fingerprint !== fingerprint) throw new Error('Повтор створення замовлення містить інші дані')
        const prior = this.getOrder(saved.id, tenantId)
        if (!prior) throw new Error('Раніше створене замовлення видалене. Повтор не створено.')
        return prior
      }
    }
    const timestamp = this.nextTimestamp(tenantId, orderId)
    const id = orderId ?? randomUUID()
    if (!orderId && input.exchange_source_order_id) {
      const prior = this.db.prepare(`
        SELECT id FROM customer_orders
        WHERE tenant_id = ? AND exchange_source_order_id = ? AND deleted_at IS NULL
        LIMIT 1
      `).get(tenantId, input.exchange_source_order_id) as { id: string } | undefined
      if (prior) return this.getOrder(prior.id, tenantId)
      const source = this.getOrder(input.exchange_source_order_id, tenantId)
      if (!source || source.status !== 'completed' || !source.sale_id) {
        throw new Error('Обмін можна створити тільки для виданого замовлення з чеком')
      }
    }
    const existing = orderId ? this.getOrder(orderId, tenantId) : null
    if (orderId && !existing) throw new Error('Замовлення не знайдено')
    if (existing && input.expected_updated_at && input.expected_updated_at !== existing.updated_at) {
      throw new Error('Замовлення вже змінено. Ваші правки не записано: відкрийте актуальне замовлення та повторіть зміни.')
    }
    if (existing && TERMINAL_STATUSES.has(String(existing.status))) {
      throw new Error('Завершене, скасоване або архівне замовлення не можна редагувати')
    }
    const rawItems = Array.isArray(input.items) ? input.items : existing?.items ?? []
    const items = rawItems.map((item: any) => {
      assertOrderItemAmounts(item)
      const product = item.product_id ? this.db.prepare(`
        SELECT requires_core_return, core_deposit_amount
        FROM products
        WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
        LIMIT 1
      `).get(item.product_id, tenantId) as {
        requires_core_return: number
        core_deposit_amount: number
      } | undefined : undefined
      const itemStatus = String(item.item_status ?? 'pending')
      if (!MANUAL_ITEM_STATUSES.has(itemStatus)) {
        throw new Error('Видача або повернення позиції виконується тільки через касу')
      }
      const savedCoreDeposit = Math.max(0, Math.round(num(item.core_deposit_amount)))
      const coreDepositAmount = savedCoreDeposit > 0
        ? savedCoreDeposit
        : product?.requires_core_return === 1
          ? Math.max(0, Math.round(num(product.core_deposit_amount)))
          : 0
      return {
        ...item,
        qty: stockQuantity(Number(item.qty)),
        item_status: itemStatus,
        core_deposit_amount: coreDepositAmount,
        core_return_status: item.core_return_status
          ?? (coreDepositAmount > 0 ? 'pending' : 'none'),
      }
    })
    if (existing) protectReceivedLines(this.db,tenantId,existing,items)
    const totalAmount = items.reduce((sum: number, item: any) => {
      if (item.item_status === 'canceled') return sum
      const qty = num(item.qty)
      return sum
        + Math.round(num(item.sell_price) * qty)
        + Math.round(num(item.core_deposit_amount) * qty)
    }, 0)
    assertOrderTotal(totalAmount)
    // Та сама сторінка блокнота, сфотографована вдруге: той самий клієнт і ті самі позиції → дубль не створюємо.
    if (!existing && isNotebookInitialStatus(input)) {
      const signature = (rows: any[]) => rows.filter(row => row.item_status !== 'canceled')
        .map(row => [String(row.name ?? '').trim().toLowerCase(), num(row.qty), Math.round(num(row.sell_price))].join('|')).sort().join('\n')
      const wanted = signature(items)
      const candidates = this.db.prepare(`SELECT id, order_number FROM customer_orders
        WHERE tenant_id = ? AND deleted_at IS NULL AND total_amount = ? AND COALESCE(customer_id, '') = ? AND COALESCE(comment, '') = ?`)
        .all(tenantId, totalAmount, input.customer_id ?? '', input.comment ?? '') as Array<{ id: string; order_number: number }>
      for (const candidate of candidates) {
        const rows = this.db.prepare('SELECT name, qty, sell_price, item_status FROM customer_order_items WHERE order_id = ? AND tenant_id = ? AND deleted_at IS NULL').all(candidate.id, tenantId) as any[]
        if (wanted && signature(rows) === wanted) throw new Error(`Таке замовлення вже є в програмі (№ ${candidate.order_number}). Дубль не створено.`)
      }
    }
    const orderNumber = existing?.order_number ?? this.nextOrderNumber(tenantId, timestamp)
    if (existing && hasInitialStatus(input)) throw new Error('Початковий стан задається лише при створенні замовлення')
    const customerId = input.customer_id !== undefined ? input.customer_id : existing?.customer_id ?? null
    const vehicleInfo = input.vehicle_info !== undefined ? input.vehicle_info : existing?.vehicle_info ?? null
    const resetNotice = existing && (existing.customer_id ?? null) !== customerId && ['called','no_answer'].includes(existing.status)
    const status = existing?.status ?? initialOrderStatus(input)
    // Payment totals are a ledger projection and may only be changed by POS operations.
    const totalPaid = existing?.total_paid ?? 0
    const prepayment = existing?.prepayment ?? 0
    if (existing) assertPaidFits(existing, totalAmount, input.customer_id)
    if (existing && totalPaid > 0 && totalAmount > 0) checkOrderBonus(this.db, tenantId, existing, items)

    this.db.transaction(() => {
      if (existing && recipientChanged(existing, customerId, vehicleInfo)) clearPartialContact(this.db, tenantId, id)
      this.db.prepare(`
        INSERT INTO customer_orders (
          id, tenant_id, order_number, kp_number, customer_id, chat_id, manager_id,
          vehicle_info_json, status, prepayment, prepayment_method,
          prepayment_is_fiscal, total_amount, total_paid, discount_amount,
          pickup_deadline_at, pickup_cell, comment, source, exchange_source_order_id, dirty_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          customer_id = excluded.customer_id,
          chat_id = excluded.chat_id,
          vehicle_info_json = excluded.vehicle_info_json,
          prepayment = excluded.prepayment,
          prepayment_method = excluded.prepayment_method,
          prepayment_is_fiscal = excluded.prepayment_is_fiscal,
          total_amount = excluded.total_amount,
          total_paid = excluded.total_paid,
          discount_amount = excluded.discount_amount,
          pickup_deadline_at = excluded.pickup_deadline_at,
          pickup_cell = excluded.pickup_cell,
          comment = excluded.comment,
          source = excluded.source,
          dirty_at = excluded.dirty_at,
          updated_at = excluded.updated_at,
          deleted_at = NULL
      `).run(
        id, tenantId, orderNumber, existing?.kp_number ?? null,
        customerId,
        input.chat_id !== undefined ? input.chat_id : existing?.chat_id ?? null,
        input.manager_id ?? existing?.manager_id ?? 'local',
        JSON.stringify(vehicleInfo),
        status, prepayment,
        input.prepayment_method !== undefined ? input.prepayment_method : existing?.prepayment_method ?? null,
        existing?.prepayment_is_fiscal ? 1 : 0,
        totalAmount, totalPaid, existing?.discount_amount ?? 0,
        input.pickup_deadline_at ?? existing?.pickup_deadline_at ?? null,
        input.pickup_cell ?? existing?.pickup_cell ?? null,
        input.comment !== undefined ? input.comment : existing?.comment ?? null,
        input.source ?? existing?.source ?? 'walk_in',
        input.exchange_source_order_id ?? existing?.exchange_source_order_id ?? null,
        timestamp, existing?.created_at ?? timestamp, timestamp,
      )

      const incomingIds = new Set<string>()
      for (const item of items) {
        const itemId = item.id ?? randomUUID()
        if (incomingIds.has(itemId)) throw new Error('Ідентифікатор рядка замовлення повторюється')
        const ownedItem = this.db.prepare('SELECT order_id, tenant_id FROM customer_order_items WHERE id = ?').get(itemId) as { order_id: string; tenant_id: string } | undefined
        if (ownedItem && (ownedItem.order_id !== id || ownedItem.tenant_id !== tenantId)) throw new Error('Рядок належить іншому замовленню')
        incomingIds.add(itemId)
        const prior = existing?.items.find((row:PickLine)=>row.id===itemId)
        if (prior?.source_type === 'supplier' && item.source_type === 'supplier' &&
            ['ordered','pending'].includes(prior.item_status) && prior.item_status === (item.item_status ?? 'pending') &&
            prior.item_type === (item.item_type ?? 'product') && prior.qty === num(item.qty) &&
            prior.product_id === (item.product_id ?? null) && prior.supplier_id === (item.supplier_id ?? null) &&
            skuKey(prior.sku) === skuKey(item.sku)) {
          carryPartialArrival(this.db, tenantId, id, itemId, timestamp)
        }
        this.db.prepare(`
          INSERT INTO customer_order_items (
            id, tenant_id, order_id, name, sku, product_id, supplier_id,
            source_type, item_type, item_status, buy_price, sell_price, qty,
            expected_date, core_deposit_amount, core_return_status,
            dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name, sku = excluded.sku, product_id = excluded.product_id,
            supplier_id = excluded.supplier_id, source_type = excluded.source_type,
            item_type = excluded.item_type, item_status = excluded.item_status,
            buy_price = excluded.buy_price, sell_price = excluded.sell_price,
            qty = excluded.qty, expected_date = excluded.expected_date,
            core_deposit_amount = excluded.core_deposit_amount,
            core_return_status = excluded.core_return_status,
            dirty_at = excluded.dirty_at, updated_at = excluded.updated_at, deleted_at = NULL
        `).run(
          itemId, tenantId, id, item.name, item.sku ?? null, item.product_id ?? null,
          item.supplier_id ?? null, item.source_type ?? 'warehouse', item.item_type ?? 'product',
          item.item_status ?? 'pending', num(item.buy_price), num(item.sell_price),
          num(item.qty) || 1, item.expected_date ?? null,
          item.core_deposit_amount, item.core_return_status, timestamp,
          item.created_at ?? timestamp, timestamp,
        )
        if (prior?.can_undo_arrival && item.item_status==='arrived' && item.product_id===prior.product_id &&
            item.qty===prior.qty && item.source_type===prior.source_type)
          recordArrivalSource(this.db,tenantId,id,{...prior,item_status:'ordered'},'arrived',timestamp,'manual')
        this.storeItemPhoto(tenantId, id, itemId, item.sku, item.photo_data_url)
      }
      if (orderId) {
        const currentItems = this.db.prepare(`
          SELECT id FROM customer_order_items
          WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL
        `).all(tenantId, id) as Array<{ id: string }>
        for (const current of currentItems) {
          if (!incomingIds.has(current.id)) {
            this.db.prepare(`
              UPDATE customer_order_items SET deleted_at = ?, dirty_at = ?, updated_at = ?
              WHERE id = ? AND tenant_id = ?
            `).run(timestamp, timestamp, timestamp, current.id, tenantId)
          }
        }
      }

      // 29.11.2026 (самоперевірка): мітка «з блокнота» — лише для станів блокнота. Оформлене одразу замовлення ('new',
      // 28.11.2026) нею не позначається: інакше його можна було б видаляти за правилами перенесених сторінок блокнота.
      if (!existing && isNotebookInitialStatus(input)) {
        this.db.prepare('INSERT OR IGNORE INTO app_meta(key, value_json, updated_at) VALUES (?, ?, ?)')
          .run(notebookOrderKey(tenantId, id), JSON.stringify({ initial_status: status }), timestamp)
      }
      // 30.11.2026 (план замовлень, пакет А): стан оформленого замовлення — з позицій. Усе готове (товар зі складу
      // з бронню, прибулі деталі) → «до видачі»; до готового додали деталь під замовлення → перерахунок.
      // Сторінку блокнота при створенні не чіпаємо: її стан задала людина в зошиті.
      if (existing || !isNotebookInitialStatus(input)) {
        const storedItems = this.db.prepare(`SELECT item_status, source_type FROM customer_order_items
          WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL`).all(tenantId, id) as ReadinessItem[]
        const derivedStatus = resetNotice
          ? orderStatusFromItems('new', storedItems)
          : orderStatusAfterSave(status, storedItems, existing?.items ?? [])
        if (derivedStatus !== status) {
          this.db.prepare('UPDATE customer_orders SET status = ? WHERE id = ? AND tenant_id = ?').run(derivedStatus, id, tenantId)
        }
      }
      const syncPayload = this.getOrder(id, tenantId)
      this.addOutbox(
        tenantId,
        'customer_order',
        id,
        orderId ? 'order.updated' : 'order.created',
        syncPayload ?? { id, ...input, order_number: orderNumber, total_amount: totalAmount },
        timestamp,
      )
      this.syncOrderReserves(id, tenantId)
      if (receiptKey) this.db.prepare('INSERT INTO app_meta(key, value_json, updated_at) VALUES (?, ?, ?)')
        .run(receiptKey, JSON.stringify({ id, fingerprint, managerId: input.manager_id }), timestamp)
    })
    return this.getOrder(id, tenantId)
  }

  private syncOrderReserves(orderId: string, tenantId: string): void {
    // Розрахунок броні — окремий модуль (чернетка не бронює; рішення власника 27.11.2026).
    syncOrderReserves(this.db, this.getOrder(orderId, tenantId), tenantId)
  }

  deleteOrder(orderId: string, tenantId = DEFAULT_TENANT_ID): { success: true } {
    const timestamp = this.nextTimestamp(tenantId, orderId)
    const order = this.getOrder(orderId, tenantId)
    if (!order) throw new Error('Замовлення не знайдено')
    const ledger = this.db.prepare(`
      SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS paid
      FROM order_payments
      WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL
    `).get(tenantId, orderId) as { count: number; paid: number } | undefined
    // Замовлення, перенесене з блокнота, одразу має стан «замовлено» / «архів». Помилкове перенесення
    // треба мати змогу прибрати — поки по ньому не було грошей, чека й виданих позицій.
    const fromNotebook = this.isNotebookOrder(orderId, tenantId)
      && order.items.every((item: any) => !['handed', 'returned'].includes(String(item.item_status)))
    if (!(['lead', 'quoted', 'new'].includes(String(order.status)) || fromNotebook)
      || num(order.prepayment) !== 0
      || num(order.total_paid) !== 0
      || num(ledger?.count) > 0
      || num(ledger?.paid) !== 0
      || order.sale_id) {
      throw new Error('Видалити можна лише неоплачену чернетку. Інше замовлення можна скасувати або архівувати.')
    }
    this.db.transaction(() => {
      this.db.prepare(`
        UPDATE customer_orders SET deleted_at = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(timestamp, timestamp, timestamp, orderId, tenantId)
      this.db.prepare(`
        UPDATE customer_order_items SET deleted_at = ?, dirty_at = ?, updated_at = ?
        WHERE order_id = ? AND tenant_id = ? AND deleted_at IS NULL
      `).run(timestamp, timestamp, timestamp, orderId, tenantId)
      this.db.prepare(`
        UPDATE stock_reserves SET released_at = ?, dirty_at = ?, updated_at = ?
        WHERE order_id = ? AND tenant_id = ? AND released_at IS NULL AND deleted_at IS NULL
      `).run(timestamp, timestamp, timestamp, orderId, tenantId)
      this.addOutbox(tenantId, 'customer_order', orderId, 'order.deleted', fromNotebook ? { id: orderId, from_notebook: true } : { id: orderId }, timestamp)
    })
    return { success: true }
  }

  /**
   * 24.11.2026 (план C2, рішення власника: «одне завантаження фото — одна пачка»): скасувати все, що створила одна
   * загрузка блокнота, — одним рухом і цілком або ніяк. Лише замовлення з блокнота, по яких не було грошей, чека
   * й виданих позицій (ті самі правила, що й для видалення одного). Клієнт, заведений цією загрузкою, прибирається
   * лише тоді, коли в нього не лишилось жодного замовлення, чека й грошей; інакше лишається, і це видно у відповіді.
   */
  cancelNotebookBatch(input: { order_ids?: unknown; customer_ids?: unknown }, tenantId = DEFAULT_TENANT_ID): { orders: number; customers: number; kept_customers: number } {
    const ids = (value: unknown, max: number, label: string): string[] => {
      if (value === undefined || value === null) return []
      if (!Array.isArray(value) || value.length > max) throw new Error(`Некоректний перелік: ${label}`)
      const list = [...new Set(value)]
      if (!list.every(id => typeof id === 'string' && /^[a-zA-Z0-9-]{1,128}$/.test(id))) throw new Error(`Некоректний перелік: ${label}`)
      return list as string[]
    }
    const orderIds = ids(input?.order_ids, 100, 'замовлення')
    const customerIds = ids(input?.customer_ids, 100, 'клієнти')
    if (orderIds.length === 0) throw new Error('У пачці немає замовлень')
    let customers = 0, kept = 0
    this.db.transaction(() => {
      for (const orderId of orderIds) {
        const order = this.getOrder(orderId, tenantId)
        if (!order) throw new Error('Замовлення з пачки не знайдено — можливо, його вже видалили. Нічого не змінено.')
        if (!this.isNotebookOrder(orderId, tenantId)) throw new Error(`Замовлення № ${order.order_number} не з блокнота — пачку не скасовано.`)
        try { this.deleteOrder(orderId, tenantId) } catch (error) {
          throw new Error(`Замовлення № ${order.order_number}: ${error instanceof Error ? error.message : 'не видаляється'} Пачку не скасовано, нічого не змінено.`)
        }
      }
      for (const customerId of customerIds) {
        const customer = this.db.prepare('SELECT * FROM customers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL').get(customerId, tenantId) as Record<string, unknown> | undefined
        if (!customer) continue
        const money = ['debt_balance', 'deposit_balance', 'bonus_balance'].some(column => Number(customer[column] ?? 0) !== 0)
        const orders = this.db.prepare('SELECT 1 FROM customer_orders WHERE customer_id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1').get(customerId, tenantId)
        const sales = this.db.prepare('SELECT 1 FROM sales WHERE customer_id = ? AND tenant_id = ? LIMIT 1').get(customerId, tenantId)
        if (money || orders || sales) { kept++; continue }
        const timestamp = nowIso()
        this.db.prepare('UPDATE customers SET deleted_at = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(timestamp, timestamp, timestamp, customerId, tenantId)
        this.db.prepare('UPDATE customer_vehicles SET deleted_at = ?, dirty_at = ?, updated_at = ? WHERE customer_id = ? AND tenant_id = ? AND deleted_at IS NULL').run(timestamp, timestamp, timestamp, customerId, tenantId)
        this.addOutbox(tenantId, 'customer', customerId, 'customer.deleted', { id: customerId }, timestamp)
        customers++
      }
    })
    return { orders: orderIds.length, customers, kept_customers: kept }
  }

  updateOrderStatus(orderId: string, status: string, tenantId = DEFAULT_TENANT_ID, expected?: string): any {
    return this.db.transaction(() => this.updateOrderStatusInTransaction(orderId, status, tenantId, expected))
  }

  private updateOrderStatusInTransaction(orderId: string, status: string, tenantId: string, expected?: string): any {
    const timestamp = this.nextTimestamp(tenantId, orderId)
    const order = this.getOrder(orderId, tenantId)
    if (!order) throw new Error('Замовлення не знайдено')
    if (TERMINAL_STATUSES.has(String(order.status))) {
      throw new Error('Статус завершеного, скасованого або архівного замовлення змінювати не можна')
    }
    if (expected !== undefined && order.updated_at !== expected) throw Error('Замовлення змінилося. Перевірте клієнта й позиції.')
    if (status === 'partial_called' || status === 'partial_no_answer') {
      recordPartialContact(this.db, tenantId, order, status === 'partial_called' ? 'called' : 'no_answer', expected, timestamp)
      return this.getOrder(orderId, tenantId)
    }
    if (status === 'called' || status === 'no_answer') {
      if (orderStatusFromItems('new',order.items) !== 'ready') throw Error('Не всі позиції готові. Перевірте прибуття товару.')
      clearPartialContact(this.db, tenantId, orderId)
    }
    if (!MANUAL_ORDER_STATUSES.has(status)) {
      throw new Error('Видача та скасування замовлення виконуються тільки окремою безпечною дією в касі')
    }
    if (!canChangeOrderStatus(String(order.status), status)) {
      throw new Error('Цей перехід статусу недоступний. Готовність визначається за позиціями, а видача виконується в касі.')
    }
    // 30.11.2026 (пакет А): «Оформити замовлення», у якому все зі складу, — одразу «до видачі», а не «Нове».
    const effective = status === 'new' ? orderStatusAfterSave('new', order.items ?? []) : status
    this.db.prepare(`
      UPDATE customer_orders SET status = ?, dirty_at = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ?
    `).run(effective, timestamp, timestamp, orderId, tenantId)
    // Чернетка → оформлене: тепер бронюємо; і навпаки.
    this.syncOrderReserves(orderId, tenantId)
    this.addOutbox(tenantId, 'customer_order', orderId, 'order.status_updated', { id: orderId, status, customer_id: order.customer_id ?? null }, timestamp)
    // Сервер перевіряє перехід стану («чернетка → до видачі» він не знає), тому готовність іде окремим знімком замовлення.
    if (effective !== status) this.addOutbox(tenantId, 'customer_order', orderId, 'order.updated', this.getOrder(orderId, tenantId), timestamp)
    return this.getOrder(orderId, tenantId)
  }

  setPickupCell(orderId: string, cell: string, expectedUpdatedAt: string, tenantId = DEFAULT_TENANT_ID): any {
    return this.db.transaction(() => {
      const order = this.getOrder(orderId, tenantId)
      if (!order) throw new Error('Замовлення не знайдено')
      const next = pickupCellState(order, cell, expectedUpdatedAt)
      if (order.pickup_cell === next.cell && order.status === next.status) return order
      const timestamp = this.nextTimestamp(tenantId, orderId)
      this.db.prepare(`UPDATE customer_orders SET pickup_cell = ?, status = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?`).run(next.cell, next.status, timestamp, timestamp, orderId, tenantId)
      const saved = this.getOrder(orderId, tenantId)
      this.addOutbox(tenantId, 'customer_order', orderId, 'order.updated', saved, timestamp)
      return saved
    })
  }

  private saveLinkedOrder(orderId:string, tenant:string, at:string) {
    const order=this.getOrder(orderId,tenant)
    const status=orderStatusFromItems(order.status,order.items)
    this.db.prepare('UPDATE customer_orders SET status=?, updated_at=?, dirty_at=? WHERE id=? AND tenant_id=?')
      .run(status,at,at,orderId,tenant)
    this.syncOrderReserves(orderId,tenant)
    const saved=this.getOrder(orderId,tenant)
    this.addOutbox(tenant,'customer_order',orderId,'order.updated',saved,at)
    return saved
  }

  linkProduct(orderId:string,itemId:string,input:LinkProduct,tenant=DEFAULT_TENANT_ID,canCreate=false) {
    return this.db.transaction(()=>{
      const order=this.getOrder(orderId,tenant)
      if(!order) throw Error('Замовлення не знайдено.')
      const at=this.nextTimestamp(tenant,orderId)
      const result=bindOrderProduct(this.db,tenant,order,itemId,input,canCreate,at)
      return {...result,order:this.saveLinkedOrder(orderId,tenant,at)}
    })
  }

  confirmPackages(orderId:string,expected:string,tenant=DEFAULT_TENANT_ID) {
    return this.db.transaction(()=>{
      const order=this.getOrder(orderId,tenant)
      if(!order) throw Error('Замовлення не знайдено.')
      assertPickingVersion(order,expected)
      const ids=new Set<string>(order.items.filter((i:PickLine)=>i.source_type==='supplier' &&
        i.item_type!=='service' && i.item_status==='arrived' && !i.product_id).map((i:PickLine)=>i.id))
      if(!ids.size) throw Error('Немає отриманих позицій без картки. Оновіть замовлення.')
      const at=this.nextTimestamp(tenant,orderId)
      receivePackages(this.db,tenant,order,ids,at,true)
      return this.saveLinkedOrder(orderId,tenant,at)
    })
  }

  updateOrderItemStatus(orderId: string, itemId: string, itemStatus: string, tenantId = DEFAULT_TENANT_ID, expectedUpdatedAt?: string, receive?: boolean): any {
    return this.db.transaction(() => this.changeItemStatus(orderId, itemId, itemStatus, tenantId, expectedUpdatedAt, 'manual', receive))
  }

  private changeItemStatus(orderId: string, itemId: string, itemStatus: string, tenantId: string, expectedUpdatedAt?: string,
    source: 'invoice' | 'manual' = 'manual', receive?:boolean): any {
    const order = this.getOrder(orderId, tenantId)
    if (!order) throw new Error('Замовлення не знайдено')
    if (TERMINAL_STATUSES.has(String(order.status))) {
      throw new Error('Позиції завершеного, скасованого або архівного замовлення змінювати не можна')
    }
    if (!MANUAL_ITEM_STATUSES.has(itemStatus)) {
      throw new Error('Видача або повернення позиції виконується тільки через касу')
    }
    const changedItem = assertItemChange(order, itemId, itemStatus, expectedUpdatedAt)
    if (!changedItem) return order
    return this.writeItemStates(order, [changedItem], itemStatus, tenantId, source, receive)
  }

  // Усі позиції одного замовлення мають спільну версію і один перерахунок броні.
  private writeItemStates(order: any, items: PickLine[], itemStatus: string, tenantId: string, source: 'invoice' | 'manual', receive?:boolean) {
    const orderId = order.id
    const timestamp = this.nextTimestamp(tenantId, orderId)
    const incoming = source==='manual' && itemStatus==='arrived' && receive!==undefined
      ? items.filter(item=>item.source_type==='supplier' && item.item_type!=='service' && item.item_status!=='arrived') : []
    let existing: Set<string> | undefined
    if (incoming.length) {
      if (!receive) throw Error('Для приймання потрібне право на прихід товару.')
      assertPickingVersion(order,order.updated_at)
      existing=receivePackages(this.db,tenantId,order,new Set(incoming.map(item=>item.id)),timestamp)
    }
    if (source==='manual' && itemStatus==='ordered') {
      for(const item of items) undoPackage(this.db,tenantId,order,item,timestamp,receive===true)
    }
    const update = this.db.prepare(`
      UPDATE customer_order_items SET item_status = ?, dirty_at = ?, updated_at = ?
      WHERE id = ? AND order_id = ? AND tenant_id = ? AND deleted_at IS NULL
    `)
    for (const item of items) {
      const result = update.run(itemStatus, timestamp, timestamp, item.id, orderId, tenantId)
      if (Number(result.changes) !== 1) throw new Error('Позицію не знайдено')
      const from = incoming.length && item.item_status==='pending' ? {...item,item_status:'ordered'} : item
      recordArrivalSource(this.db, tenantId, orderId, from, itemStatus, timestamp, existing?.has(item.id) ? 'invoice' : source)
    }
    this.syncOrderReserves(orderId, tenantId)
    const activeItems = this.db.prepare(`
      SELECT item_status, source_type, sell_price, qty, core_deposit_amount
      FROM customer_order_items
      WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL AND item_status <> 'canceled'
    `).all(tenantId, orderId) as LocalOrderItemState[]
    const totalAmount = activeItems.reduce((sum, item) => sum
      + Math.round(num(item.sell_price) * stockQuantity(item.qty))
      + Math.round(num(item.core_deposit_amount) * stockQuantity(item.qty)), 0)
    assertOrderTotal(totalAmount)
    assertPaidFits(order, totalAmount)
    if (order.total_paid > 0 && totalAmount > 0) checkOrderBonus(this.db, tenantId, order, activeItems)
    // 30.11.2026 (пакет А): стан замовлення — з позицій, одне правило з видачею (orderItemReadiness.ts).
    // Було: одна замовлена з двох → усе замовлення «Замовлено»; усе прибуло + товар зі складу → «Нове».
    const nextStatus = orderStatusFromItems(String(order.status), activeItems)
    this.db.prepare(`
      UPDATE customer_orders SET total_amount = ?, status = ?, dirty_at = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ?
    `).run(totalAmount, nextStatus, timestamp, timestamp, orderId, tenantId)
    if (incoming.length || (receive===true && itemStatus==='ordered' && items.some(i=>i.item_status==='arrived'))) {
      const saved=this.getOrder(orderId,tenantId)
      this.addOutbox(tenantId,'customer_order',orderId,'order.updated',saved,timestamp)
      return saved
    }
    // syncOrderReserves above already recalculated the complete active order.
    // Releasing by product here would also release another active line of that product.
    for (const item of items) this.addOutbox(tenantId, 'customer_order', orderId, 'order.item_status_updated', {
      order_id: orderId, item_id: item.id, item_status: itemStatus,
    }, timestamp)
    return this.getOrder(orderId, tenantId)
  }

  cancelOrder(orderId: string, input: { refund_prepayment?: boolean; keep_as_credit?: boolean; reason?: string | null; tenant_id?: string; user_id?: string | null } = {}): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const order = this.getOrder(orderId, tenantId)
    if (!order) throw new Error('Замовлення не знайдено')
    if (order.status === 'completed') throw new Error('Завершене замовлення не можна скасувати')
    if (order.status === 'canceled') return order

    const ledger = this.db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS paid,
             COALESCE(SUM(CASE WHEN method = 'bonus' THEN amount ELSE 0 END), 0) AS bonus
      FROM order_payments
      WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL
    `).get(tenantId, orderId) as { paid: number; bonus: number } | undefined
    const totalPaid = Math.max(num(order.total_paid), num(order.prepayment), num(ledger?.paid))
    // Рішення власника 20.11.2026: бонуси й передоплата — окремо. Оплачене бонусами повертається в бонуси.
    const bonusPaid = Math.min(totalPaid, Math.max(0, num(ledger?.bonus)))
    const paid = totalPaid - bonusPaid
    if (paid > 0 && input.refund_prepayment) {
      throw new Error('Менеджер скасовує замовлення із зарахуванням оплати на рахунок клієнта. Фактичну видачу грошей потім проводить касир.')
    }
    if (totalPaid > 0 && !order.customer_id) {
      throw new Error('До оплаченого замовлення не прив’язаний клієнт. Спочатку виберіть клієнта в замовленні.')
    }

    const timestamp = this.nextTimestamp(tenantId, orderId)
    const reason = String(input.reason ?? '').trim()
    const priorComment = String(order.comment ?? '').trim()
    const comment = reason ? `${priorComment ? `${priorComment}\n` : ''}Скасування: ${reason}` : priorComment || null
    const bonusRefundId = bonusPaid > 0 ? randomUUID() : null
    let bonusBalance: number | null = null
    this.db.transaction(() => {
      if (bonusPaid > 0 && order.customer_id && bonusRefundId) {
        const customer = this.db.prepare(`
          SELECT id, COALESCE(bonus_balance, 0) AS bonus_balance FROM customers
          WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1
        `).get(order.customer_id, tenantId) as { id: string; bonus_balance: number } | undefined
        if (!customer) throw new Error('Клієнта замовлення не знайдено')
        bonusBalance = Number(customer.bonus_balance ?? 0) + bonusPaid
        this.db.prepare(`
          UPDATE customers SET bonus_balance = ?, dirty_at = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ?
        `).run(bonusBalance, timestamp, timestamp, customer.id, tenantId)
        this.db.prepare(`
          INSERT INTO bonus_transactions (
            id, tenant_id, customer_id, amount, transaction_type, source_sale_id,
            description, created_by, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'refund', NULL, ?, ?, ?, ?, ?)
        `).run(
          bonusRefundId, tenantId, customer.id, bonusPaid,
          `Повернення бонусів: скасування замовлення №${String(order.order_number ?? orderId)}`,
          input.user_id ?? null, timestamp, timestamp, timestamp,
        )
      }
      let customerBalance: number | null = null
      if (paid > 0 && order.customer_id) {
        const existingCredit = this.db.prepare(`
          SELECT amount, balance_after
          FROM customer_deposit_transactions
          WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
          LIMIT 1
        `).get(orderId, tenantId) as { amount: number; balance_after: number } | undefined
        if (existingCredit) {
          customerBalance = Number(existingCredit.balance_after)
        } else {
          const customer = this.db.prepare(`
            SELECT id, COALESCE(deposit_balance, 0) AS deposit_balance
            FROM customers
            WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
            LIMIT 1
          `).get(order.customer_id, tenantId) as { id: string; deposit_balance: number } | undefined
          if (!customer) throw new Error('Клієнта замовлення не знайдено')
          customerBalance = Number(customer.deposit_balance ?? 0) + paid
          this.db.prepare(`
            UPDATE customers
            SET deposit_balance = ?, dirty_at = ?, updated_at = ?
            WHERE id = ? AND tenant_id = ?
          `).run(customerBalance, timestamp, timestamp, customer.id, tenantId)
          this.db.prepare(`
            INSERT INTO customer_deposit_transactions (
              id, tenant_id, customer_id, amount, balance_after, method, order_id,
              notes, created_by, dirty_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'account', ?, ?, ?, ?, ?, ?)
          `).run(
            orderId, tenantId, customer.id, paid, customerBalance, orderId,
            `Скасування замовлення №${String(order.order_number ?? orderId)}`,
            input.user_id ?? null, timestamp, timestamp, timestamp,
          )
          this.addOutbox(tenantId, 'customer', customer.id, 'customer.deposit_changed', {
            customer_id: customer.id,
            transaction_id: orderId,
            amount: paid,
            method: 'account',
            order_id: orderId,
            notes: `Скасування замовлення №${String(order.order_number ?? orderId)}`,
            created_by: input.user_id ?? null,
            created_at: timestamp,
          }, timestamp)
        }
      }
      this.db.prepare(`
        UPDATE customer_orders
        SET status = 'canceled', comment = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(comment, timestamp, timestamp, orderId, tenantId)
      this.db.prepare(`
        UPDATE customer_order_items
        SET item_status = 'canceled', dirty_at = ?, updated_at = ?
        WHERE order_id = ? AND tenant_id = ? AND item_status <> 'handed' AND deleted_at IS NULL
      `).run(timestamp, timestamp, orderId, tenantId)
      this.db.prepare(`
        UPDATE stock_reserves
        SET released_at = ?, dirty_at = ?, updated_at = ?
        WHERE order_id = ? AND tenant_id = ? AND released_at IS NULL AND deleted_at IS NULL
      `).run(timestamp, timestamp, timestamp, orderId, tenantId)
      this.addOutbox(tenantId, 'customer_order', orderId, 'order.canceled', {
        id: orderId,
        refund_prepayment: false,
        keep_as_credit: paid > 0,
        reason: input.reason ?? null,
        credited_amount: paid,
        customer_balance: customerBalance,
        bonus_refunded: bonusPaid,
        bonus_refund_transaction_id: bonusRefundId,
        bonus_balance: bonusBalance,
      }, timestamp)
    })
    return this.getOrder(orderId, tenantId)
  }
  /** Мініатюра позиції: лише картинка, не більша за 80 000 знаків; некоректна мовчки не зберігається (замовлення важливіше). */
  private storeItemPhoto(tenantId: string, orderId: string, itemId: string, sku: unknown, dataUrl: unknown): void {
    // null — людина прибрала мініатюру в бланку.
    if (dataUrl === null) { this.db.prepare('DELETE FROM app_meta WHERE key = ?').run(itemPhotoKey(tenantId, itemId)); return }
    if (typeof dataUrl !== 'string' || dataUrl.length > ITEM_PHOTO_MAX_CHARS || !ITEM_PHOTO_PATTERN.test(dataUrl)) return
    this.db.prepare(`INSERT INTO app_meta(key, value_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`)
      .run(itemPhotoKey(tenantId, itemId), JSON.stringify({ data_url: dataUrl, sku_key: photoSkuKey(sku), order_id: orderId }), nowIso())
  }

  /** Мініатюри позицій замовлення: { ідентифікатор позиції: картинка }. */
  listItemPhotos(orderId: string, tenantId = DEFAULT_TENANT_ID): Record<string, string> {
    if (typeof orderId !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(orderId)) throw new Error('Некоректне замовлення')
    const items = this.db.prepare('SELECT id FROM customer_order_items WHERE order_id = ? AND tenant_id = ? AND deleted_at IS NULL').all(orderId, tenantId) as Array<{ id: string }>
    const result: Record<string, string> = {}
    for (const item of items) {
      const row = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(itemPhotoKey(tenantId, item.id)) as { value_json: string } | undefined
      try { const value = row ? JSON.parse(row.value_json) as { data_url?: unknown } : null; if (typeof value?.data_url === 'string' && ITEM_PHOTO_PATTERN.test(value.data_url)) result[item.id] = value.data_url } catch { /* пропуск */ }
    }
    return result
  }

  /** Довідник запчастин: остання мініатюра, збережена для цього артикула (точний збіг, від 4 знаків). */
  partPhoto(sku: unknown, tenantId = DEFAULT_TENANT_ID): string | null {
    const key = photoSkuKey(sku)
    if (key.length < 4) return null
    const row = this.db.prepare(`SELECT value_json FROM app_meta WHERE key LIKE ? AND json_extract(value_json, '$.sku_key') = ?
      ORDER BY updated_at DESC, rowid DESC LIMIT 1`).get(`order-item-photo:${tenantId}:%`, key) as { value_json: string } | undefined
    try { const value = row ? JSON.parse(row.value_json) as { data_url?: unknown } : null; return typeof value?.data_url === 'string' && ITEM_PHOTO_PATTERN.test(value.data_url) ? value.data_url : null } catch { return null }
  }

  listPendingItems(supplierId: string, tenantId = DEFAULT_TENANT_ID): any[] {
    return this.db.prepare(`
      SELECT i.*, o.order_number, o.customer_id
      FROM customer_order_items i
      JOIN customer_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
      WHERE i.tenant_id = ? AND i.supplier_id = ? AND i.deleted_at IS NULL
        AND o.deleted_at IS NULL AND i.item_status IN ('pending', 'ordered')
      ORDER BY o.created_at ASC
    `).all(tenantId, supplierId) as any[]
  }

  /** «Замовити в постачальника» (план C3) — orders/supplierOrderLines.ts; чернетки туди не потрапляють (28.11.2026). */
  listSupplierOrderLines(tenantId = DEFAULT_TENANT_ID): SupplierOrderLine[] {
    return listSupplierOrderLines(this.db, tenantId)
  }

  /** 23.11.2026 (план C3): відмітити позиції «замовлено в постачальника» одним рухом — усе або нічого. */
  bulkOrdered(itemIds: string[], tenantId = DEFAULT_TENANT_ID): { updated: number } {
    const uniqueIds = [...new Set(Array.isArray(itemIds) ? itemIds : [])].filter(id => typeof id === 'string' && id.length <= 128)
    if (uniqueIds.length === 0) throw new Error('Оберіть хоча б одну позицію')
    if (uniqueIds.length > 500) throw new Error('Забагато позицій за раз')
    const placeholders = uniqueIds.map(() => '?').join(',')
    const rows = this.db.prepare(`
      SELECT id, order_id, item_status FROM customer_order_items
      WHERE tenant_id = ? AND deleted_at IS NULL AND id IN (${placeholders})
    `).all(tenantId, ...uniqueIds) as Array<{ id: string; order_id: string; item_status: string }>
    if (rows.length !== uniqueIds.length) throw new Error('Одна або кілька позицій не знайдені у вашому магазині')
    let updated = 0
    this.db.transaction(() => {
      for (const row of rows) {
        // Уже замовлене чи прибуле не чіпаємо: інший ПК міг відмітити раніше.
        if (row.item_status !== 'pending') continue
        this.updateOrderItemStatus(row.order_id, row.id, 'ordered', tenantId)
        updated++
      }
    })
    return { updated }
  }

  bulkArrival(itemIds: string[], tenantId = DEFAULT_TENANT_ID, snapshot?: ArrivalSnapshot, receive?:boolean): { updated: number } {
    return this.db.transaction(() => {
      if (!Array.isArray(itemIds) || !itemIds.length) throw new Error('Оберіть хоча б одну позицію')
      if (snapshot !== undefined) {
        if (!snapshot || typeof snapshot.order_id !== 'string') throw new Error('Перевірте номер замовлення.')
        const order = this.getOrder(snapshot.order_id, tenantId)
        const items = checkedSupplierRows(order, itemIds, snapshot)
        const saved = this.writeItemStates(order, items, 'arrived', tenantId, 'manual', receive)
        if (receive===undefined) this.addOutbox(tenantId, 'customer_order', order.id, 'order.items_arrived',
          { item_ids: items.map(item => item.id) }, saved.updated_at)
        return { updated: items.length }
      }
      const rows = this.arrivalRows(itemIds, tenantId)
      if (!rows.length) return { updated: 0 }
      const timestamp = nowIso()
      for (const row of rows) this.changeItemStatus(row.order_id, row.id, 'arrived', tenantId, undefined, 'manual', receive)
      if (receive===undefined) this.addOutbox(tenantId, 'customer_order', 'bulk', 'order.items_arrived',
        { item_ids: rows.map(row => row.id) }, timestamp)
      return { updated: rows.length }
    })
  }

  private arrivalRows(itemIds: string[], tenantId: string) {
    const uniqueIds = [...new Set(itemIds)]
    const placeholders = uniqueIds.map(() => '?').join(',')
    const ownedRows = this.db.prepare(`
      SELECT i.id, i.order_id, i.item_status, o.status AS order_status FROM customer_order_items i
      JOIN customer_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
      WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND o.deleted_at IS NULL AND i.id IN (${placeholders})
    `).all(tenantId, ...uniqueIds) as unknown as BulkArrivalRow[]
    if (ownedRows.length !== uniqueIds.length) {
      throw new Error('Одна або кілька позицій не знайдені у вашому магазині')
    }
    // 11.12.2026: уже видане, скасоване, повернене чи прибуле не чіпаємо (orders/orderBulkArrival.ts).
    return rowsThatCanArrive(ownedRows)
  }
  /**
   * 22.11.2026 (етап 3 плану): довідник запчастин «під замовлення» — те, що вже замовляли клієнтам і чого
   * немає на складі карткою. Окремої таблиці немає: довідник — це історія позицій замовлень без картки товару.
   * Повертає останній запис для кожної пари «назва + артикул»: закупка, ціна продажу, постачальник.
   */
  suggestOrderParts(query: string, tenantId = DEFAULT_TENANT_ID, limit = 8): OrderPartSuggestion[] {
    const needle = String(query ?? '').normalize('NFKC').trim().toLowerCase()
    if (needle.length < 2 || needle.length > 80) return []
    const compact = needle.replace(/[^\p{L}\p{N}]/gu, '')
    // SQLite не вміє порівнювати кирилицю без урахування регістру, тому відбір — у коді, по останніх позиціях.
    const rows = (this.db.prepare(`SELECT i.name, i.sku, i.buy_price, i.sell_price, i.supplier_id, s.name AS supplier_name, i.updated_at
      FROM customer_order_items i
      JOIN customer_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
      LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
      WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND o.deleted_at IS NULL AND i.product_id IS NULL
        AND i.item_type <> 'service' AND i.item_status <> 'canceled' AND trim(i.name) <> ''
      ORDER BY i.updated_at DESC, i.rowid DESC LIMIT 5000`).all(tenantId) as Array<{ name: string; sku: string | null; buy_price: number; sell_price: number; supplier_id: string | null; supplier_name: string | null; updated_at: string }>)
      .filter(row => {
        const name = row.name.normalize('NFKC').toLowerCase(), sku = String(row.sku ?? '').normalize('NFKC').toLowerCase()
        return name.includes(needle) || sku.includes(needle) || (compact.length >= 2 && sku.replace(/[^\p{L}\p{N}]/gu, '').includes(compact))
      })
    const seen = new Set<string>(), result: OrderPartSuggestion[] = []
    for (const row of rows) {
      const key = row.name.trim().toLowerCase() + '|' + String(row.sku ?? '').trim().toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      result.push({ name: row.name.trim(), sku: String(row.sku ?? '').trim(), buy_price: Math.round(num(row.buy_price)), sell_price: Math.round(num(row.sell_price)),
        supplier_id: row.supplier_id, supplier_name: row.supplier_name, last_used_at: row.updated_at, photo: this.partPhoto(row.sku, tenantId) })
      if (result.length >= Math.max(1, Math.min(20, limit))) break
    }
    return result
  }

  /**
   * 22.11.2026 (етап 10 плану): проведена накладна сама відмічає «прибуло» в замовленнях, які чекають цей товар,
   * і повертає список «кому подзвонити». Збіг лише точний: та сама картка товару або той самий артикул
   * (артикул картки чи її крос-номер). Розподіл — за чергою замовлень; якщо товару менше, ніж чекають,
   * позиція лишається «чекаємо» і потрапляє в «не вистачило». Повтор для тієї ж накладної нічого не змінює.
   */
  applyInvoiceArrival(invoiceId: string, tenantId = DEFAULT_TENANT_ID): { orders: InvoiceArrivalOrder[]; shortages: InvoiceArrivalShortage[]; already_applied: boolean } {
    if (typeof invoiceId !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(invoiceId)) throw new Error('Некоректна накладна')
    const key = `order-arrival:${tenantId}:${invoiceId}`
    return this.db.transaction(() => {
      const receipt = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(key) as { value_json: string } | undefined
      if (receipt) return { ...JSON.parse(receipt.value_json), already_applied: true }
      const invoice = this.db.prepare('SELECT status,supplier_id FROM supply_invoices WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL').get(invoiceId, tenantId) as { status: string; supplier_id: string | null } | undefined
      if (!invoice) throw new Error('Накладну не знайдено')
      if (invoice.status !== 'posted') throw new Error('Прибуття в замовленнях відмічається лише після проведення накладної')
      const received = this.db.prepare(`SELECT i.product_id, SUM(i.qty) AS qty, p.sku, p.name FROM supply_invoice_items i
        JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
        WHERE i.invoice_id = ? AND i.tenant_id = ? AND i.deleted_at IS NULL GROUP BY i.product_id`).all(invoiceId, tenantId) as Array<{ product_id: string; qty: number; sku: string; name: string }>
      const left = new Map<string, number>(), productBySku = new Map<string, string | null>()
      const remember = (code: string, productId: string) => { if (code.length >= 4) productBySku.set(code, productBySku.has(code) && productBySku.get(code) !== productId ? null : productId) }
      for (const row of received) {
        left.set(row.product_id, num(row.qty))
        remember(skuKey(row.sku), row.product_id)
        for (const cross of this.db.prepare('SELECT cross_number FROM product_cross_numbers WHERE product_id = ? AND tenant_id = ? AND deleted_at IS NULL').all(row.product_id, tenantId) as Array<{ cross_number: string }>) remember(skuKey(cross.cross_number), row.product_id)
      }
      const waiting = this.db.prepare(`SELECT i.id, i.order_id, i.name, i.sku, i.product_id, i.qty, i.updated_at, o.order_number
        FROM customer_order_items i JOIN customer_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
        WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND o.deleted_at IS NULL AND i.item_status IN ('pending', 'ordered')
          AND i.item_type <> 'service' AND i.source_type='supplier'
          AND o.status NOT IN ('lead','quoted','completed','canceled','archived')
          AND (i.item_status='ordered' OR (o.status='ordered' AND i.item_status='pending'))
          AND (i.supplier_id IS NULL OR ? IS NULL OR i.supplier_id=?)
        ORDER BY i.item_status='ordered' DESC,o.created_at, o.order_number, i.created_at, i.rowid`)
        .all(tenantId,invoice.supplier_id ?? null,invoice.supplier_id ?? null) as Array<{ updated_at:string; id: string; order_id: string; name: string; sku: string | null; product_id: string | null; qty: number; order_number: number }>
      const touched = new Map<string, Array<{ name: string; qty: number }>>(), shortages: InvoiceArrivalShortage[] = []
      for (const item of waiting) {
        const productId = item.product_id ?? productBySku.get(skuKey(item.sku))
        if (!productId || !left.has(productId)) continue
        // Only quantities from previous posted invoices for this unchanged
        // line may be carried forward. Reserving the actual stock is atomic.
        const partKey = arrivalPrefix(tenantId, item.order_id, item.id) + JSON.stringify(productId) + ']'
        const prior = this.db.prepare('SELECT value_json FROM app_meta WHERE key=?').get(partKey) as {value_json:string}|undefined
        const part = prior && JSON.parse(prior.value_json)
        const need = num(item.qty), receivedNow = left.get(productId) ?? 0
        const receipts: Record<string, number> = part?.version === item.updated_at ? part.receipts ?? {} : {}
        for (const id of Object.keys(receipts)) {
          const posted = this.db.prepare("SELECT 1 FROM supply_invoices WHERE id=? AND tenant_id=? AND status='posted' AND deleted_at IS NULL").get(id,tenantId)
          if (!posted) delete receipts[id]
        }
        const carried = Object.values(receipts).reduce((sum,qty)=>sum+qty,0)
        const available = Math.round((receivedNow + carried)*1000)/1000
        if (available < need) {
          if (receivedNow > 0) {
            // A partial delivery changes what a manager can tell the customer.
            // Invalidate stale snapshots without touching line versions or readiness.
            const at = this.nextTimestamp(tenantId, item.order_id)
            this.db.prepare('INSERT OR REPLACE INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)')
              .run(partKey,JSON.stringify({version:item.updated_at,receipts:{...receipts,[invoiceId]:receivedNow}}),at)
            this.db.prepare('UPDATE customer_orders SET updated_at=? WHERE tenant_id=? AND id=?').run(at,tenantId,item.order_id)
            left.set(productId,0)
          }
          shortages.push({ order_number: item.order_number, name: item.name, needed: need, available })
          continue
        }
        try {
          // Окрема вкладена транзакція на позицію: якщо резерв неможливий (залишок пішов у мінус раніше),
          // ця позиція лишається «чекаємо», а решта накладної відмічається як слід.
          this.db.transaction(() => {
            if (!item.product_id) {
              const timestamp = this.nextTimestamp(tenantId, item.order_id)
              this.db.prepare('UPDATE customer_order_items SET product_id = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(productId, timestamp, timestamp, item.id, tenantId)
            }
            this.changeItemStatus(item.order_id, item.id, 'arrived', tenantId, undefined, 'invoice')
          })
        } catch {
          shortages.push({ order_number: item.order_number, name: item.name, needed: need, available: 0 })
          continue
        }
        this.db.prepare('DELETE FROM app_meta WHERE key=?').run(partKey)
        left.set(productId, subtractStockQuantity(available, need))
        touched.set(item.order_id, [...(touched.get(item.order_id) ?? []), { name: item.name, qty: need }])
      }
      const orders: InvoiceArrivalOrder[] = [...touched].map(([orderId, items]) => {
        const order = this.getOrder(orderId, tenantId)
        this.addOutbox(tenantId, 'customer_order', orderId, 'order.updated', order, this.nextTimestamp(tenantId, orderId))
        const customer = order.customer_id ? this.db.prepare('SELECT full_name, phone FROM customers WHERE id = ? AND tenant_id = ?').get(order.customer_id, tenantId) as { full_name: string | null; phone: string | null } | undefined : undefined
        return { updated_at: order.updated_at, order_id: orderId, order_number: order.order_number, customer_name: customer?.full_name ?? null, customer_phone: customer?.phone ?? null,
          items, complete: order.status === 'ready' }
      })
      const result = { orders, shortages }
      this.db.prepare('INSERT INTO app_meta(key, value_json, updated_at) VALUES (?, ?, ?)').run(key, JSON.stringify(result), nowIso())
      return { ...result, already_applied: false }
    })
  }

  listReadyOrders(input: { tenant_id?: string; search?: string; customer_id?: string | null; limit?: number; offset?: number } = {}): any[] {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const search = String(input.search ?? '').trim().toLowerCase()
    const limit = pageInteger(input.limit ?? 80, 80, 1, 200)
    const statusPlaceholders = ACTIVE_STATUSES.map(() => '?').join(',')
    const params: any[] = [tenantId, ...ACTIVE_STATUSES]
    let where = `o.tenant_id = ? AND o.deleted_at IS NULL AND o.status IN (${statusPlaceholders})`
    if (input.customer_id) {
      where += ' AND o.customer_id = ?'
      params.push(input.customer_id)
    }
    const scanned = /^ord-?(\d+)$/i.exec(search)
    if (scanned) {
      where += ' AND o.order_number = ?'
      params.push(scanned[1])
    } else if (search) {
      const phone = orderPhoneNeedle(search)
      where += ` AND (
        instr(CAST(o.order_number AS TEXT), ?) > 0
        OR instr(forsage_lower(o.kp_number), ?) > 0
        OR instr(forsage_lower(o.pickup_cell), ?) > 0
        OR instr(COALESCE(c.phone, ''), ?) > 0
        ${phone ? 'OR instr(forsage_phone(c.phone), ?) > 0' : ''}
        OR instr(forsage_lower(c.full_name), ?) > 0
        OR instr(forsage_lower(c.card_barcode), ?) > 0
      )`
      const q = search
      params.push(q, q, q, q, ...(phone ? [phone] : []), q, q)
    }
    params.push(limit, pageInteger(input.offset, 0, 0, Number.MAX_SAFE_INTEGER))

    const rows = this.db.prepare(`
      SELECT o.*, EXISTS(SELECT 1 FROM app_meta m WHERE m.key = 'notebook-order:' || o.tenant_id || ':' || o.id) AS from_notebook,
             ${partialContactColumn},
             c.id AS customer_id_join, c.phone AS customer_phone,
             c.full_name AS customer_full_name, c.card_barcode AS customer_card_barcode,
             COALESCE(c.bonus_balance, 0) AS customer_bonus_balance,
             COALESCE(c.debt_balance, 0) AS customer_debt_balance
      FROM customer_orders o
      LEFT JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
      WHERE ${where}
      ORDER BY CASE o.status WHEN 'ready' THEN 0 WHEN 'arrived' THEN 1 ELSE 2 END,
               o.updated_at DESC, o.id
      LIMIT ? OFFSET ?
    `).all(...params) as any[]
    return this.decorateOrders(rows, tenantId)
  }

  getOrder(id: string, tenantId = DEFAULT_TENANT_ID): any | null {
    const row = this.db.prepare(`
      SELECT o.*, EXISTS(SELECT 1 FROM app_meta m WHERE m.key = 'notebook-order:' || o.tenant_id || ':' || o.id) AS from_notebook,
             ${partialContactColumn},
             c.id AS customer_id_join, c.phone AS customer_phone,
             c.full_name AS customer_full_name, c.card_barcode AS customer_card_barcode,
             COALESCE(c.bonus_balance, 0) AS customer_bonus_balance
      FROM customer_orders o
      LEFT JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
      WHERE o.id = ? AND o.tenant_id = ? AND o.deleted_at IS NULL
      LIMIT 1
    `).get(id, tenantId) as any | undefined
    return row ? { ...this.decorateOrder(row, tenantId), ...readOrderSplit(this.db,tenantId,row) } : null
  }

  listPayments(orderId: string, tenantId = DEFAULT_TENANT_ID): any[] {
    return this.db.prepare(`
      SELECT * FROM order_payments
      WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC
    `).all(tenantId, orderId) as any[]
  }

  listPaymentsByPeriod(input: {
    tenant_id?: string
    date_from?: string
    date_to?: string
    shift_id?: string
  } = {}): any[] {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const conditions = ['p.tenant_id = ?', 'p.deleted_at IS NULL']
    const params: any[] = [tenantId]
    if (input.date_from) {
      conditions.push('p.created_at >= ?')
      params.push(input.date_from)
    }
    if (input.date_to) {
      conditions.push('p.created_at <= ?')
      params.push(input.date_to)
    }
    if (input.shift_id) {
      conditions.push('p.shift_id = ?')
      params.push(input.shift_id)
    }
    return this.db.prepare(`
      SELECT p.*
      FROM order_payments p
      WHERE ${conditions.join(' AND ')}
      ORDER BY p.created_at ASC
    `).all(...params) as any[]
  }

  addPayment(orderId: string, input: {
    expected_order?: PaymentSnapshot
    issue_after_payment?: boolean
    expected_picked_at?: string
    debt_approval?: DebtApproval
    tenant_id?: string
    user_id?: string | null
    payment_id?: string
    amount: number
    method: PaymentMethod
    is_fiscal?: boolean
    shift_id?: string | null
    notes?: string | null
    /** 22.11.2026: людина підтвердила, що це ще один платіж, а не повтор щойно внесеного. */
    confirm_repeat?: boolean
  }): { data: any; order: any } {
    return this.db.transaction(() => this.addPaymentInTransaction(orderId, input))
  }

  private addPaymentInTransaction(orderId: string, input: Parameters<LocalOrderRepository['addPayment']>[1]): { data: any; order: any } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const amount = input.amount
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Некоректна сума')
    if (!['cash', 'card', 'transfer', 'account', 'bonus'].includes(input.method)) throw new Error('Невідомий спосіб оплати')
    if (input.method === 'bonus' && input.is_fiscal) throw new Error('Оплата бонусами не фіскалізується. Оплату не записано.')
    if (input.is_fiscal) throw new Error('Фіскалізація передоплати замовлення ще не підтримується цим каналом. Фіскальний чек не створено; оплату не записано.')
    const order = this.getOrder(orderId, tenantId)
    if (!order) throw new Error('Замовлення не знайдено')
    const paymentId = input.payment_id ?? randomUUID()
    const existingPayment = this.db.prepare(`
      SELECT * FROM order_payments WHERE id = ? LIMIT 1
    `).get(paymentId) as any | undefined
    if (existingPayment) {
      const sameRequest = existingPayment.tenant_id === tenantId
        && existingPayment.order_id === orderId
        && num(existingPayment.amount) === amount
        && existingPayment.method === input.method
        && existingPayment.shift_id === (input.shift_id ?? null)
        && existingPayment.created_by === (input.user_id ?? null)
        && existingPayment.is_fiscal === boolInt(input.is_fiscal)
        && existingPayment.notes === (input.notes ?? null)
        && !existingPayment.deleted_at
      if (!sameRequest) throw new Error('Цей ідентифікатор платежу вже використано для іншої оплати')
      // A retry must not authorize issuing an edit made after the saved payment.
      if (input.issue_after_payment && order.status !== 'completed' && order.updated_at !== existingPayment.created_at)
        throw Error('Замовлення або оплата змінилися. Платіж уже збережено. Звірте товар і повторіть лише видачу.')
      return { data: existingPayment, order }
    }
    if (order.status === 'completed') throw new Error('Замовлення вже видане')
    if (input.is_fiscal) throw new Error('Фіскалізація передоплати замовлення ще не підтримується цим каналом. Фіскальний чек не створено; оплату не записано.')
    if (['canceled', 'cancelled', 'archived'].includes(order.status)) throw new Error('Замовлення скасоване або архівоване. Оплату не прийнято.')
    const remaining = this.remainingDue(order)
    assertPaymentSnapshot(input.expected_order, order, remaining)
    const canAcceptOpenDraftDeposit = isUnpricedOrder(order)
    if (!canAcceptOpenDraftDeposit && amount > remaining) throw new Error('Сума перевищує залишок до сплати')
    if (input.method === 'account' && !order.customer_id) throw new Error('Замовлення без клієнта — оплата з рахунку неможлива')
    if (input.method === 'bonus' && !order.customer_id) throw new Error('Замовлення без клієнта — оплата бонусами неможлива')

    // Повтор збереженого платежу вже повернуто вище. Для нового платежу з видачею перевіряємо
    // поточні залишки та картки у тій самій транзакції ще до будь-якого списання.
    if (input.issue_after_payment !== undefined && typeof input.issue_after_payment !== 'boolean')
      throw Error('Оплату не записано. Перевірте спосіб видачі.')
    if (input.issue_after_payment)
      checkIssuePayment(this.db, tenantId, order, this.listPayments(orderId, tenantId), input)

    // 22.11.2026 (етап 6, два ПК): той самий платіж за те саме замовлення щойно вже внесено — найімовірніше,
    // задаток прийняли двічі (на касі й на ПК менеджера). Без явного підтвердження не записуємо.
    if (!input.confirm_repeat) {
      const since = new Date(Date.now() - ORDER_PAYMENT_REPEAT_WINDOW_MS).toISOString()
      const recent = this.db.prepare(`
        SELECT p.created_at, COALESCE(u.full_name, '') AS author FROM order_payments p
        LEFT JOIN staff_users u ON u.id = p.created_by AND u.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.order_id = ? AND p.amount = ? AND p.method = ? AND p.deleted_at IS NULL AND p.created_at >= ?
        ORDER BY p.created_at DESC LIMIT 1
      `).get(tenantId, orderId, amount, input.method, since) as { created_at: string; author: string } | undefined
      if (recent) throw new Error(`${ORDER_PAYMENT_REPEAT_MARK}: ${(amount / 100).toFixed(2)} грн${recent.author ? ' (' + recent.author + ')' : ''}. Якщо це справді ще один платіж — підтвердіть.`)
    }

    const shiftId = input.shift_id ?? null
    if (!shiftId) throw new Error('Спочатку відкрийте касову зміну')
    if (shiftId) {
      const openShift = this.db.prepare(`
        SELECT id FROM shifts
        WHERE id = ? AND tenant_id = ? AND cashier_id = ? AND status = 'open' AND deleted_at IS NULL
        LIMIT 1
      `).get(shiftId, tenantId, input.user_id ?? '')
      if (!openShift) throw new Error('Касову зміну не знайдено або вже закрито')
    }

    const timestamp = this.nextTimestamp(tenantId, orderId)
    const accountTransactionId = input.method === 'account' ? paymentId : null
    let bonusBalanceAfter: number | null = null
    const nextPaid = Math.max(num(order.total_paid), num(order.prepayment)) + amount
    if (!Number.isSafeInteger(nextPaid)) throw new Error('Сума оплат завелика')
    const nextStatus = !canAcceptOpenDraftDeposit && (order.status === 'lead' || order.status === 'quoted') && nextPaid > 0 ? 'new' : order.status

    this.db.transaction(() => {
      if (input.method === 'account') {
        const customer = this.db.prepare(`
          SELECT id, COALESCE(deposit_balance, 0) AS deposit_balance
          FROM customers
          WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
          LIMIT 1
        `).get(order.customer_id, tenantId) as { id: string; deposit_balance: number } | undefined
        if (!customer) throw new Error('Клієнта не знайдено')
        if (Number(customer.deposit_balance ?? 0) < amount) throw new Error('Недостатньо коштів на рахунку клієнта')
        const balanceAfter = Number(customer.deposit_balance ?? 0) - amount
        this.db.prepare(`
          UPDATE customers
          SET deposit_balance = ?, dirty_at = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ?
        `).run(balanceAfter, timestamp, timestamp, customer.id, tenantId)
        this.db.prepare(`
          INSERT INTO customer_deposit_transactions (
            id, tenant_id, customer_id, amount, balance_after, method, order_id,
            notes, created_by, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'account', ?, ?, ?, ?, ?, ?)
        `).run(
          accountTransactionId,
          tenantId,
          customer.id,
          -amount,
          balanceAfter,
          orderId,
          input.notes ?? `Оплата замовлення #${order.order_number ?? order.id.slice(0, 8)}`,
          input.user_id ?? null,
          timestamp,
          timestamp,
          timestamp,
        )
      }

      // Рішення власника 20.11.2026: бонуси — гроші клієнта, ними можна внести передоплату замовлення.
      if (input.method === 'bonus') {
        bonusBalanceAfter = spendOrderBonus(this.db, tenantId, order, {
          id: paymentId, amount, user_id: input.user_id, notes: input.notes, timestamp, unpriced: canAcceptOpenDraftDeposit,
        })
      }

      this.db.prepare(`
        INSERT INTO order_payments (
          id, tenant_id, order_id, amount, method, is_fiscal, shift_id, created_by,
          notes, dirty_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(paymentId, tenantId, orderId, amount, input.method, boolInt(input.is_fiscal), shiftId, input.user_id ?? null, input.notes ?? null, timestamp, timestamp, timestamp)

      this.db.prepare(`
        UPDATE customer_orders
        SET total_paid = ?, status = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(nextPaid, nextStatus, timestamp, timestamp, orderId, tenantId)
      // Передоплата оформлює чернетку — з цієї миті товар заброньовано.
      if (nextStatus !== order.status) this.syncOrderReserves(orderId, tenantId)

      if (input.method === 'cash' && shiftId) {
        this.db.prepare(`
          INSERT INTO cash_operations (
            id, tenant_id, shift_id, user_id, type, source, amount, notes,
            dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'cash_in', 'cashbox', ?, ?, ?, ?, ?)
        `).run(paymentId, tenantId, shiftId, input.user_id ?? null, amount, input.notes ?? `Передоплата замовлення #${order.order_number ?? order.id.slice(0, 8)}`, timestamp, timestamp, timestamp)
      }

      this.addOutbox(tenantId, 'customer_order', orderId, 'order.payment_added', {
        order_id: orderId,
        payment_id: paymentId,
        amount,
        method: input.method,
        is_fiscal: input.is_fiscal === true,
        shift_id: shiftId,
        notes: input.notes ?? null,
        created_by: input.user_id ?? null,
        created_at: timestamp,
        customer_id: order.customer_id ?? null,
        account_transaction_id: accountTransactionId,
        bonus_balance_after: bonusBalanceAfter,
      }, timestamp)
    })

    return { data: this.listPayments(orderId, tenantId).find((p) => p.id === paymentId), order: this.getOrder(orderId, tenantId) }
  }

  completeOrder(orderId: string, input: {
    tenant_id?: string
    user_id?: string | null
    shift_id?: string | null
    expected_picked_at?: string
    expected_updated_at?: string
    payment_method?: 'cash' | 'card' | 'mixed'
    is_fiscal?: boolean
    /**
     * 25.11.2026 (рішення власника: «менеджер видає товар, клієнт оплачує на касі»; неоплачене одразу — борг):
     * видача без прийому грошей. Внесене за замовлення зараховується, решта — борг клієнта в тому ж чеку.
     * Менеджер без своєї зміни видає в межах відкритої зміни каси.
     */
    on_debt?: boolean
    debt_approval?: DebtApproval
  } = {}): { data: { success: true; sale_id: string; sale_number: string; debt_amount?: number } } {
    return this.db.transaction(() => this.completeOrderInTransaction(orderId, {
      ...input, expected_updated_at: input.expected_updated_at ?? input.debt_approval?.expected_updated_at,
    }))
  }

  private verifyIssueVersion(order: {updated_at:string}, expected?:string) {
    if (expected !== undefined && order.updated_at !== expected)
      throw Error('Замовлення змінилося. Звірте товар, кількість та клієнта перед видачею.')
  }

  /**
   * 25.11.2026 (власник: «часть запчастей приехала, а часть нет, и клиент уже хочет забрать половину»):
   * часткова видача. Вибрані прибулі позиції лишаються в цьому замовленні й видаються (неоплачене — борг клієнта),
   * решта переходить у НОВЕ замовлення з тими самими позиціями (звʼязок із замовленням постачальнику й фото зберігаються).
   * Так у кожного замовлення, як і раніше, один чек видачі. Надлишок передоплати (внесли більше, ніж забирають) —
   * на рахунок клієнта (рішення власника: «или выдача с кассы, или остаться на счету по желанию клиента»).
   */
  handOverItems(orderId: string, input: { tenant_id?: string; user_id: string; item_ids: string[]; debt_approval?: DebtApproval }) {
    return this.issueLines(orderId, input)
  }

  partialIssue(orderId: string, userId: string, request: PartialRequest) {
    const tenant = DEFAULT_TENANT_ID
    return this.db.transaction(() => runPartialIssue(this.db, tenant, userId, orderId, request,
      () => this.getOrder(orderId, tenant), (plan, order) => {
        if (request.amount) this.addPaymentInTransaction(orderId, {
          tenant_id: tenant, user_id: userId, shift_id: request.shift_id,
          amount: request.amount, method: request.method!, confirm_repeat: request.confirm_repeat === true,
          notes: 'Часткова видача замовлення №' + (this.getOrder(orderId, tenant)?.order_number ?? orderId),
        })
        splitQuantities(this.db, tenant, order, request.lines, this.nextTimestamp(tenant, orderId))
        return this.issueLines(orderId, { user_id: userId, tenant_id: tenant, item_ids: request.lines.map(i => i.id),
          debt_approval: { customerId:order.customer_id, amount:plan.due - (request.amount ?? 0), balance:plan.currentDebt,
            limit:plan.debtLimit ?? undefined, confirmed:request.confirm_limit === true } },
          plan, request.shift_id).data
      }))
  }

  private issueLines(orderId: string, input: { tenant_id?: string; user_id: string; item_ids: string[]; debt_approval?: DebtApproval }, plan?: PartialPlan, shiftId?: string): {
    data: { success: true; sale_id: string; sale_number: string; debt_amount?: number; moved_to_account?: number; rest_order_id?: string; rest_order_number?: number }
  } {
    return this.db.transaction(() => {
      const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
      const order = this.getOrder(orderId, tenantId)
      if (!order) throw new Error('Замовлення не знайдено')
      this.verifyIssueVersion(order, input.debt_approval?.expected_updated_at)
      if (TERMINAL_STATUSES.has(String(order.status)) || NON_ISSUEABLE.has(order.status)) throw new Error('Це замовлення вже закрите — видачу не проведено')
      const wanted = new Set((Array.isArray(input.item_ids) ? input.item_ids : []).map(String))
      if (input.debt_approval?.expected_picked_at !== undefined)
        assertPickedForIssue(order, input.debt_approval.expected_picked_at, wanted)
      const open = order.items.filter((item: any) => !['canceled', 'handed', 'returned'].includes(String(item.item_status)))
      const selected = open.filter((item: any) => wanted.has(String(item.id)))
      if (!selected.length || selected.length !== wanted.size) throw new Error('Виберіть позиції для видачі (вибрану позицію не знайдено або її вже видано)')
      // 30.11.2026 (пакет А): товар зі складу з бронню видається разом із прибулим — раніше він «ще не прибув».
      const notArrived = selected.filter((item: any) => !itemReadyToHandOver(item, String(order.status)))
      if (notArrived.length) throw new Error(`Видати можна лише прибулі позиції й товар зі складу. Ще не прибуло: ${notArrived.slice(0, 3).map((item: any) => `«${item.name || 'Без назви'}»`).join(', ')}`)
      const rest = open.filter((item: any) => !wanted.has(String(item.id)))
      // Усе, що лишилось, видається — звичайна видача (неоплачене — борг).
      if (!rest.length) return this.completeOrderInTransaction(orderId, { tenant_id: tenantId, user_id: input.user_id, on_debt: true, debt_approval: input.debt_approval })

      if (!order.customer_id) throw new Error('Частково видати можна лише замовлення з клієнтом. Виберіть клієнта в замовленні.')
      if (!plan && num(order.discount_amount) > 0) throw new Error('Замовлення має знижку на все замовлення — його видають повністю. Частково видати не можна.')
      const ledger = this.db.prepare(`SELECT COALESCE(SUM(amount), 0) AS paid, COALESCE(SUM(CASE WHEN method = 'bonus' THEN amount ELSE 0 END), 0) AS bonus
        FROM order_payments WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL`).get(tenantId, orderId) as { paid: number; bonus: number }
      if (!plan && num(ledger.bonus) > 0) throw new Error('Замовлення частково оплачене бонусами — його видають повністю. Частково видати не можна.')
      // Видача записується в зміну каси — перевіряємо до розділення, щоб не розділити замовлення даремно.
      if (!this.handoverShift(input.user_id, tenantId)) throw new Error('Касова зміна не відкрита. Видача записується в зміну каси — спочатку відкрийте зміну на касі.')

      const timestamp = this.nextTimestamp(tenantId, orderId)
      const lineTotal = (item: any) => Math.round(num(item.sell_price) * stockQuantity(item.qty)) + Math.round(num(item.core_deposit_amount) * stockQuantity(item.qty))
      const handedTotal = selected.reduce((sum: number, item: any) => sum + lineTotal(item), 0)
      const restTotal = rest.reduce((sum: number, item: any) => sum + lineTotal(item), 0)
      assertOrderTotal(handedTotal); assertOrderTotal(restTotal)
      if (plan && (handedTotal !== plan.total + plan.discount || restTotal !== plan.rest + plan.restDiscount))
        throw new Error('Суми після поділу не збігаються з попереднім розрахунком.')

      // Нове замовлення для решти: той самий клієнт, менеджер, авто, коментар; грошей у ньому ще немає.
      const restId = randomUUID()
      const restNumber = this.nextOrderNumber(tenantId, timestamp)
      const restStatus = orderStatusFromItems('new', rest)
      const sourceNumber = order.order_number ?? orderId.slice(0, 8)
      const restComment = [String(order.comment ?? '').trim(), `Залишок замовлення №${sourceNumber} (частину видано ${timestamp.slice(0, 10)})`].filter(Boolean).join('\n')
      this.db.prepare(`
        INSERT INTO customer_orders (
          id, tenant_id, order_number, kp_number, customer_id, chat_id, manager_id,
          vehicle_info_json, status, prepayment, prepayment_method,
          prepayment_is_fiscal, total_amount, total_paid, discount_amount,
          pickup_deadline_at, pickup_cell, comment, source, dirty_at, created_at, updated_at
        )
        SELECT ?, tenant_id, ?, NULL, customer_id, chat_id, manager_id,
          vehicle_info_json, ?, 0, NULL,
          0, ?, 0, ?,
          pickup_deadline_at, CASE WHEN ? THEN pickup_cell ELSE NULL END, ?, source, ?, ?, ?
        FROM customer_orders WHERE id = ? AND tenant_id = ?
      `).run(restId, restNumber, restStatus, restTotal, plan?.restDiscount ?? 0, rest.some(hasPhysicalArrival) ? 1 : 0,
        restComment, timestamp, timestamp, timestamp, orderId, tenantId)
      const moveItem = this.db.prepare(`UPDATE customer_order_items SET order_id = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND order_id = ? AND tenant_id = ? AND deleted_at IS NULL`)
      for (const item of rest) {
        if (item.source_type === 'supplier' && ['ordered','pending'].includes(item.item_status))
          carryPartialArrival(this.db, tenantId, orderId, item.id, timestamp, restId)
        if (Number(moveItem.run(restId, timestamp, timestamp, item.id, orderId, tenantId).changes) !== 1) throw new Error('Позицію замовлення не перенесено — видачу скасовано')
        if (item.can_undo_arrival && item.item_status==='arrived') {
          recordArrivalSource(this.db,tenantId,restId,{...item,item_status:'ordered'},'arrived',timestamp,'manual')
        }
      }

      // Надлишок передоплати — на рахунок клієнта; у замовленні лишається рівно стільки, скільки коштує видане.
      const paid = Math.max(num(order.total_paid), num(order.prepayment), num(ledger.paid))
      const surplus = Math.max(0, paid - (plan?.total ?? handedTotal))
      this.db.prepare(`UPDATE customer_orders SET total_amount = ?, discount_amount = ?, status = 'ready', total_paid = ?, prepayment = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?`).run(handedTotal, plan?.discount ?? 0, paid - surplus, Math.min(num(order.prepayment), paid - surplus), timestamp, timestamp, orderId, tenantId)
      this.syncOrderReserves(orderId, tenantId)
      this.syncOrderReserves(restId, tenantId)

      // Спершу замовлення (сервер замінює позиції знімком: старе віддає перенесені позиції, нове їх приймає), потім гроші й видача.
      const issuedOrder = this.getOrder(orderId, tenantId)
      const remainder = this.getOrder(restId, tenantId)
      // Загальну знижку старого замовлення сервер розподіляє між обома частинами за одну транзакцію.
      if (plan && num(order.discount_amount) > 0) issuedOrder.partial_rest = remainder
      this.addOutbox(tenantId, 'customer_order', orderId, 'order.updated', issuedOrder, timestamp)
      this.addOutbox(tenantId, 'customer_order', restId, 'order.created', remainder, timestamp)
      if (surplus > 0) {
        const customer = this.db.prepare(`SELECT id, COALESCE(deposit_balance, 0) AS deposit_balance FROM customers
          WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1`).get(order.customer_id, tenantId) as { id: string; deposit_balance: number } | undefined
        if (!customer) throw new Error('Клієнта замовлення не знайдено — видачу не проведено')
        const balanceAfter = num(customer.deposit_balance) + surplus
        const transactionId = randomUUID()
        const notes = `Надлишок передоплати замовлення №${sourceNumber}: видано частину, решта — замовлення №${restNumber}`
        this.db.prepare('UPDATE customers SET deposit_balance = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
          .run(balanceAfter, timestamp, timestamp, customer.id, tenantId)
        this.db.prepare(`INSERT INTO customer_deposit_transactions (
            id, tenant_id, customer_id, amount, balance_after, method, order_id, notes, created_by, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'account', ?, ?, ?, ?, ?, ?)`)
          .run(transactionId, tenantId, customer.id, surplus, balanceAfter, orderId, notes, input.user_id, timestamp, timestamp, timestamp)
        this.addOutbox(tenantId, 'customer', customer.id, 'customer.deposit_changed', {
          customer_id: customer.id, transaction_id: transactionId, amount: surplus, method: 'account', order_id: orderId,
          notes, created_by: input.user_id, created_at: timestamp, balance_after: balanceAfter,
        }, timestamp)
      }
      const issued = this.completeOrderInTransaction(orderId, { tenant_id: tenantId, user_id: input.user_id, shift_id: shiftId, on_debt: true, debt_approval: input.debt_approval })
      rememberOrderSplit(this.db, tenantId, orderId, restId, timestamp)
      return { data: { ...issued.data, moved_to_account: surplus, rest_order_id: restId, rest_order_number: restNumber } }
    })
  }

  /** Відкрита зміна для видачі: своя, а якщо її немає (менеджер) — найсвіжіша відкрита зміна каси. */
  private handoverShift(userId: string, tenantId: string): string | null {
    const own = this.pos.findOpenShift(userId, tenantId)
    if (own) return own
    const row = this.db.prepare(`SELECT id FROM shifts WHERE tenant_id = ? AND status = 'open' AND deleted_at IS NULL
      ORDER BY opened_at DESC LIMIT 1`).get(tenantId) as { id: string } | undefined
    return row?.id ?? null
  }

  private completeOrderInTransaction(orderId: string, input: NonNullable<Parameters<LocalOrderRepository['completeOrder']>[1]>): { data: { success: true; sale_id: string; sale_number: string; debt_amount?: number } } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const order = this.getOrder(orderId, tenantId)
    if (!order) throw new Error('Замовлення не знайдено')
    if (order.status === 'completed' && order.sale_id) {
      const existingSale = this.db.prepare(`
        SELECT id, sale_number, COALESCE(debt_amount, 0) AS debt_amount
        FROM sales
        WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
        LIMIT 1
      `).get(order.sale_id, tenantId) as { id: string; sale_number: string; debt_amount: number } | undefined
      if (!existingSale) throw new Error('Замовлення позначене виданим, але пов’язаний чек відсутній')
      // Повтор того самого запиту відповідає так само, як перший раз (разом із боргом видачі).
      return {
        data: {
          success: true,
          sale_id: existingSale.id,
          sale_number: existingSale.sale_number,
          debt_amount: Number(existingSale.debt_amount),
        },
      }
    }
    this.verifyIssueVersion(order, input.expected_updated_at)
    if (NON_ISSUEABLE.has(order.status)) throw new Error('Це замовлення не можна видати через касу')
    if (input.expected_picked_at !== undefined) assertPickedForIssue(order, input.expected_picked_at)
    if (input.is_fiscal) throw new Error('Фіскалізація видачі замовлення ще не підтримується цим каналом. Фіскальний чек не створено; видачу не проведено.')
    const onDebt = input.on_debt === true
    const remaining = this.remainingDue(order)
    if (remaining > 0 && !onDebt) throw new Error('Не всі оплати проведено')
    if (remaining > 0 && !order.customer_id) {
      throw new Error('Неоплачене замовлення можна видати в борг лише клієнту. Виберіть клієнта в замовленні або прийміть оплату.')
    }

    const activeItems = issueItems(order)

    const cashierId = input.user_id ?? order.manager_id ?? 'local'
    const shiftId = input.shift_id ?? (onDebt ? this.handoverShift(cashierId, tenantId) : this.pos.findOpenShift(cashierId, tenantId))
    if (!shiftId) throw new Error(onDebt ? 'Касова зміна не відкрита. Видача записується в зміну каси — спочатку відкрийте зміну на касі.' : 'Спочатку відкрийте касову зміну')
    // Видача без грошей (менеджер) може йти в чужу відкриту зміну каси; гроші — лише у свою.
    if (!this.db.prepare(`SELECT id FROM shifts WHERE id = ? AND tenant_id = ?
      AND (cashier_id = ? OR ?) AND status = 'open' AND deleted_at IS NULL`).get(shiftId, tenantId, cashierId, onDebt ? 1 : 0)) {
      throw new Error('Касову зміну закрито або вона належить іншому касиру')
    }
    const timestamp = this.nextTimestamp(tenantId, orderId)
    const saleId = randomUUID()
    const orderPayments = this.listPayments(orderId, tenantId)
    // A fiscal prepayment is not a fiscal receipt for this issue operation.
    const isFiscal = false

    return this.db.transaction(() => {
      const { preparedItems: lines, paymentTotals, salePaymentMethod, subtotal, discount, total, bonusesSpent, debtAmount } =
        planOrderIssue(this.db, tenantId, order, activeItems, orderPayments, input)
      const preparedItems = lines.map(item => ({ id: randomUUID(), ...item }))
      const saleNumber = this.nextSaleNumber(tenantId, timestamp)
      const notes = `Видача замовлення #${order.order_number ?? order.id.slice(0, 8)}`
        + (debtAmount > 0 ? ` — у борг ${(debtAmount / 100).toFixed(2)} грн` : '')

      this.db.prepare(`
        INSERT INTO sales (
          id, tenant_id, sale_number, customer_id, cashier_id, manager_id, shift_id,
          status, subtotal, discount, total, payment_method, is_debt, is_fiscal,
          cash_amount, card_amount, transfer_amount, debt_amount, pickup_cell, notes,
          completed_at, dirty_at, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        saleId,
        tenantId,
        saleNumber,
        order.customer_id ?? null,
        cashierId,
        order.manager_id ?? cashierId,
        shiftId,
        subtotal,
        discount,
        total,
        salePaymentMethod,
        debtAmount > 0 ? 1 : 0,
        isFiscal ? 1 : 0,
        paymentTotals.cash,
        paymentTotals.card,
        paymentTotals.transfer,
        debtAmount,
        order.pickup_cell ?? null,
        notes,
        timestamp,
        timestamp,
        timestamp,
        timestamp,
      )

      for (const item of preparedItems) {
        this.db.prepare(`
          INSERT INTO sale_items (
            id, tenant_id, sale_id, product_id, description, sku, qty, unit_price,
            purchase_price, discount, total, core_deposit_amount, core_return_status,
            created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          item.id,
          tenantId,
          saleId,
          item.product_id,
          item.description,
          item.sku,
          item.qty,
          item.unit_price,
          item.purchase_price,
          item.discount,
          item.total,
          item.core_deposit_amount,
          item.core_return_status,
          timestamp,
          timestamp,
        )

        if (!item.is_service) {
          const current = this.db.prepare('SELECT qty_on_hand FROM products WHERE id = ? AND tenant_id = ?')
            .get(item.product_id, tenantId) as { qty_on_hand: number }
          const qtyAfter = subtractStockQuantity(current.qty_on_hand, item.qty)
          this.db.prepare(`
            UPDATE products
            SET qty_on_hand = ?, dirty_at = ?, updated_at = ?
            WHERE id = ? AND tenant_id = ?
          `).run(qtyAfter, timestamp, timestamp, item.product_id, tenantId)
          this.db.prepare(`
            INSERT INTO inventory_movements (
              id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
              unit_cost, notes, dirty_at, created_at, updated_at
            )
            VALUES (?, ?, ?, 'order', ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            randomUUID(),
            tenantId,
            item.product_id,
            orderId,
            -item.qty,
            qtyAfter,
            item.purchase_price,
            notes,
            timestamp,
            timestamp,
            timestamp,
          )
        }
      }

      this.db.prepare(`
        UPDATE stock_reserves
        SET released_at = ?, dirty_at = ?, updated_at = ?
        WHERE tenant_id = ? AND order_id = ? AND released_at IS NULL AND deleted_at IS NULL
      `).run(timestamp, timestamp, timestamp, tenantId, orderId)

      this.db.prepare(`
        UPDATE customer_order_items
        SET item_status = 'handed', dirty_at = ?, updated_at = ?
        WHERE tenant_id = ? AND order_id = ? AND deleted_at IS NULL
          AND item_status NOT IN ('canceled', 'handed')
      `).run(timestamp, timestamp, tenantId, orderId)

      this.db.prepare(`
        UPDATE customer_orders
        SET status = 'completed', sale_id = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(saleId, timestamp, timestamp, orderId, tenantId)

      addIssueDebt(this.db, tenantId, order.customer_id, debtAmount, timestamp)

      const syncItems = preparedItems.map(({ qty_on_hand: _qtyOnHand, ...item }: any) => item)
      this.addOutbox(tenantId, 'customer_order', orderId, 'order.completed', {
        order_id: orderId,
        sale_id: saleId,
        sale_number: saleNumber,
        shift_id: shiftId,
        cashier_id: cashierId,
        customer_id: order.customer_id ?? null,
        manager_id: order.manager_id ?? cashierId,
        payment_method: salePaymentMethod,
        is_fiscal: isFiscal,
        subtotal,
        discount,
        total,
        cash_amount: paymentTotals.cash,
        card_amount: paymentTotals.card,
        transfer_amount: paymentTotals.transfer,
        bonuses_spent: bonusesSpent,
        debt_amount: debtAmount,
        is_debt: debtAmount > 0,
        pickup_cell: order.pickup_cell ?? null,
        notes,
        completed_at: timestamp,
        order_payment_ids: orderPayments.map((payment) => payment.id),
        items: syncItems,
        sale: {
          id: saleId,
          sale_number: saleNumber,
          shift_id: shiftId,
          cashier_id: cashierId,
          customer_id: order.customer_id ?? null,
          manager_id: order.manager_id ?? cashierId,
          payment_method: salePaymentMethod,
          is_fiscal: isFiscal,
          subtotal,
          discount,
          total,
          cash_amount: paymentTotals.cash,
          card_amount: paymentTotals.card,
          transfer_amount: paymentTotals.transfer,
          bonuses_spent: bonusesSpent,
          debt_amount: debtAmount,
        is_debt: debtAmount > 0,
          pickup_cell: order.pickup_cell ?? null,
          notes,
          completed_at: timestamp,
          items: syncItems,
        },
      }, timestamp)

      // 21.12.2026 (рішення власника «нараховувати і за замовлення»): бонуси «Накопичення» — як у чеку.
      accrueIssueCashback(this.db, (...args) => this.addOutbox(...args), {
        tenantId, customerId: order.customer_id, saleId, saleNumber, total, debt: debtAmount, userId: cashierId, timestamp,
        coreDepositTotal: preparedItems.reduce((sum: number, item: any) => sum + Math.round(Number(item.core_deposit_amount ?? 0) * Number(item.qty ?? 0)), 0),
      })
      // The issue, stock movement and payroll accrual must commit together.
      new LocalStaffRepository(this.db).recordOrderCommissions(orderId, tenantId, cashierId)
      return { data: { success: true as const, sale_id: saleId, sale_number: saleNumber, debt_amount: debtAmount } }
    })
  }

  private nextSaleNumber(tenantId: string, timestamp: string): string {
    const date = dayStamp(new Date(timestamp))
    const device = this.db.deviceId.replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase().padEnd(4, '0')
    const scope = `${tenantId}:sale:${date}:${device}`
    const row = this.db.prepare(`
      INSERT INTO local_sequences(scope, value, updated_at)
      VALUES (?, 1, ?)
      ON CONFLICT(scope) DO UPDATE SET value = value + 1, updated_at = excluded.updated_at
      RETURNING value
    `).get(scope, timestamp) as { value: number } | undefined
    return `L-${date.slice(2)}-${device}-${String(row?.value ?? 1).padStart(4, '0')}`
  }

  private nextOrderNumber(tenantId: string, timestamp: string): number {
    return nextOrderNumber(this.db, tenantId, timestamp)
  }
  private decorateOrders(rows: any[], tenantId: string): any[] {
    if (!rows.length) return []
    const items = this.db.prepare(`
      SELECT i.*, ${manualArrivalColumn}, ${partialReceiptColumn} FROM customer_order_items i
      WHERE i.tenant_id = ? AND i.order_id IN (${rows.map(() => '?').join(',')}) AND i.deleted_at IS NULL
      ORDER BY i.created_at ASC, i.rowid ASC
    `).all(tenantId, ...rows.map((row) => row.id)) as any[]
    const byOrder = new Map<string, any[]>()
    for (const item of items) {
      const group = byOrder.get(item.order_id) ?? []
      group.push(item)
      byOrder.set(item.order_id, group)
    }
    return rows.map((row) => this.decorateOrder(row, tenantId, byOrder.get(row.id) ?? []))
  }

  private isNotebookOrder(orderId: string, tenantId: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(notebookOrderKey(tenantId, orderId)))
  }

  private decorateOrder(row: any, tenantId: string, loadedItems?: any[]): any {
    const items = loadedItems ?? this.db.prepare(`
      SELECT i.*, ${manualArrivalColumn}, ${partialReceiptColumn} FROM customer_order_items i
      WHERE i.tenant_id = ? AND i.order_id = ? AND i.deleted_at IS NULL
      ORDER BY i.created_at ASC, i.rowid ASC
    `).all(tenantId, row.id) as any[]
    // Read only on the detail page. Old receipts have no order-line key, so never guess between repeated products.
    const returned = new Map<string, { returned_qty: number; refunded_amount: number }>()
    if (row.sale_id && !loadedItems) {
      const totals = this.db.prepare(`
        SELECT ri.product_id, ROUND(SUM(ri.quantity), 3) AS qty, SUM(ri.total_kopecks) AS amount
        FROM customer_returns r JOIN customer_return_items ri ON ri.return_id = r.id AND ri.tenant_id = r.tenant_id
        WHERE r.tenant_id = ? AND r.sale_id = ? AND r.status = 'completed'
          AND r.deleted_at IS NULL AND ri.deleted_at IS NULL GROUP BY ri.product_id
      `).all(tenantId, row.sale_id) as { product_id: string; qty: number; amount: number }[]
      for (const result of totals) {
        const matches = items.filter(item => item.product_id === result.product_id && item.item_status !== 'canceled')
        if (matches.length === 1 && result.qty <= num(matches[0].qty)) {
          returned.set(matches[0].id, { returned_qty: result.qty, refunded_amount: result.amount })
        }
      }
    }
    const vehicle_info = parseJson(row.vehicle_info_json)
    return {
      id: row.id,
      ...readPartialContact(row.partial_call_json, {status:row.status,customer_id:row.customer_id,customer:{phone:row.customer_phone},vehicle_info}, items),
      // Список бере позначку тим самим запитом (без окремого читання на кожне замовлення).
      from_notebook: row.from_notebook !== undefined ? Number(row.from_notebook) === 1 : this.isNotebookOrder(row.id, tenantId),
      order_number: row.order_number,
      kp_number: row.kp_number,
      customer_id: row.customer_id,
      chat_id: row.chat_id,
      manager_id: row.manager_id,
      vehicle_info,
      status: row.status,
      prepayment: num(row.prepayment),
      prepayment_method: row.prepayment_method,
      prepayment_is_fiscal: row.prepayment_is_fiscal === 1,
      total_amount: num(row.total_amount),
      total_paid: num(row.total_paid),
      // 22.12.2026 (слово власника «роби»): скільки внесено бонусами — «Видати частину» попереджає до натискання
      // (таке замовлення видають повністю), а не відмовою після.
      bonus_paid: num(row.total_paid) > 0 ? num((this.db.prepare("SELECT COALESCE(SUM(amount), 0) AS bonus FROM order_payments WHERE tenant_id = ? AND order_id = ? AND method = 'bonus' AND deleted_at IS NULL").get(tenantId, row.id) as { bonus: number }).bonus) : 0,
      discount_amount: num(row.discount_amount),
      sale_id: row.sale_id ?? null,
      pickup_deadline_at: row.pickup_deadline_at,
      pickup_cell: row.pickup_cell,
      comment: row.comment,
      source: row.source,
      created_at: row.created_at,
      updated_at: row.updated_at,
      sent_to_telegram_at: row.sent_to_telegram_at,
      customer: row.customer_id_join ? {
        id: row.customer_id_join,
        phone: row.customer_phone,
        full_name: row.customer_full_name,
        card_barcode: row.customer_card_barcode,
        bonus_balance: num(row.customer_bonus_balance),
        ...(row.customer_debt_balance == null ? {} : { debt_balance: num(row.customer_debt_balance) }),
      } : null,
      items: items.map((item) => ({
        ...returned.get(item.id),
        ...(item.partial_received_qty > 0 ? { partial_received_qty: item.partial_received_qty } : {}),
        id: item.id,
        order_id: item.order_id,
        name: item.name,
        sku: item.sku,
        product_id: item.product_id,
        supplier_id: item.supplier_id,
        source_type: item.source_type,
        item_type: item.item_type,
        item_status: item.item_status,
        ...(item.source_type === 'supplier' && item.item_type !== 'service' && item.item_status === 'arrived'
          ? { can_undo_arrival: !TERMINAL_STATUSES.has(row.status) && !row.sale_id && item.manual_arrival === 1 } : {}),
        buy_price: num(item.buy_price),
        sell_price: num(item.sell_price),
        qty: num(item.qty),
        expected_date: item.expected_date,
        core_deposit_amount: num(item.core_deposit_amount),
        core_return_status: item.core_return_status,
      })),
    }
  }

  private remainingDue(order: any): number {
    return Math.max(0, num(order.total_amount) - num(order.discount_amount) - Math.max(num(order.total_paid), num(order.prepayment)))
  }

  private addOutbox(tenantId: string, aggregateType: string, aggregateId: string, operationType: string, payload: unknown, timestamp: string): number | bigint {
    const result = this.db.prepare(`
      INSERT INTO sync_outbox (
        operation_id, tenant_id, device_id, aggregate_type, aggregate_id,
        operation_type, payload_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(randomUUID(), tenantId, this.db.deviceId, aggregateType, aggregateId, operationType, JSON.stringify(payload), timestamp)
    return result.lastInsertRowid
  }
}
