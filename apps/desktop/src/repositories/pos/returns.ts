/**
 * Повернення: перевірка, створення, перелік.
 *
 * Частина каси, винесена з `posRepository.ts` (3431 рядок) — див.
 * `REFACTOR_PLAN.md`, ітерація 4. Клас поділено ланцюжком успадкування:
 * кожен шар кличе лише те, що лежить нижче, тому жоден виклик `this.` не
 * довелося переписувати. Методи перенесені рядок у рядок.
 */
import { DEFAULT_TENANT_ID } from '../../db/localTypes'
import { LocalStaffRepository } from '../staffRepository'
import type { ReturnableSaleItemRow } from './posShared'
import { allocateRefundPool, money, nowIso, operationId, payloadHash } from './posShared'
import { randomUUID } from 'node:crypto'
import { LocalPosSales } from './sales'
import { addStockQuantity, stockQuantity } from '../stockQuantity'
import { canonicalProductId } from '../canonicalProduct'
import { receiptDebt } from './debtReceipts'
import { assertCashWasPaid, cashRefundLeft } from './refundCashLimit'
import { bonusForQuantity, settlementNote, spentBonusShares, type BankMethod } from './returnSettlement'

export class LocalPosReturns extends LocalPosSales {
  listReturns(input: { tenant_id?: string; page?: number; per_page?: number } = {}): {
    data: any[]
    pagination: { page: number; per_page: number; total: number; total_pages: number }
  } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const page = Math.max(1, Number(input.page ?? 1) || 1)
    const perPage = Math.max(1, Math.min(100, Number(input.per_page ?? 20) || 20))
    const totalRow = this.db.prepare(`
      SELECT COUNT(*) AS total FROM customer_returns
      WHERE tenant_id = ? AND deleted_at IS NULL
    `).get(tenantId) as { total: number }
    const rows = this.db.prepare(`
      SELECT r.*, s.sale_number, s.total AS sale_total, c.phone AS customer_phone, c.full_name AS customer_name
      FROM customer_returns r
      JOIN sales s ON s.id = r.sale_id AND s.tenant_id = r.tenant_id
      LEFT JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.deleted_at IS NULL
      ORDER BY r.created_at DESC
      LIMIT ? OFFSET ?
    `).all(tenantId, perPage, (page - 1) * perPage) as any[]
    const total = Number(totalRow?.total ?? 0)
    return {
      data: rows.map((row) => this.decorateReturn(row, tenantId)),
      pagination: { page, per_page: perPage, total, total_pages: Math.max(1, Math.ceil(total / perPage)) },
    }
  }

  getReturn(returnId: string, tenantId = DEFAULT_TENANT_ID): any {
    const row = this.db.prepare(`
      SELECT r.*, s.sale_number, s.total AS sale_total, c.phone AS customer_phone, c.full_name AS customer_name
      FROM customer_returns r
      JOIN sales s ON s.id = r.sale_id AND s.tenant_id = r.tenant_id
      LEFT JOIN customers c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
      WHERE r.id = ? AND r.tenant_id = ? AND r.deleted_at IS NULL
      LIMIT 1
    `).get(returnId, tenantId) as any
    if (!row) throw new Error('Повернення не знайдено')
    const result = this.decorateReturn(row, tenantId)
    if (row.refund_method === 'debt_reduction') {
      const cash = this.db.prepare("SELECT amount FROM cash_operations WHERE tenant_id=? AND id=? AND type='cash_out' AND deleted_at IS NULL").get(tenantId, returnId) as { amount: number } | undefined
      if (cash) return { ...result, cash_remainder: cash.amount }
    }
    return result
  }

  /** Debt payments belong to the customer. Never offset more than this receipt originally left unpaid. */
  private refundDebt(sale: any, tenantId: string): { balance: number; limit: number; noncash?: boolean; bank_method?: BankMethod | null; bank_limit?: number } {
    if (!sale.customer_id || !(sale.debt_amount > 0)) return { balance: 0, limit: 0 }
    const balance = Math.max(0, Number(this.getCustomerForMoney(sale.customer_id, tenantId).debt_balance))
    return receiptDebt(this.db, tenantId, sale, balance)
  }

  getSaleForReturn(saleId: string, tenantId = DEFAULT_TENANT_ID): any {
    const sale = this.getSale(saleId, tenantId)
    if (!['completed', 'returned'].includes(sale.status)) {
      throw new Error('Цей чек не можна повернути')
    }
    const rows = this.db.prepare(`
      SELECT si.id, si.product_id, COALESCE(p.name, si.description, '') AS product_name,
             COALESCE(si.sku, p.sku, '') AS sku, COALESCE(p.unit, 'шт') AS unit,
             si.qty, si.unit_price, COALESCE(si.discount, 0) AS discount,
             si.total, COALESCE(si.core_deposit_amount, 0) AS core_deposit_amount,
             COALESCE(si.core_return_status, 'none') AS core_return_status,
             COALESCE((
               SELECT SUM(ri.quantity)
               FROM customer_return_items ri
               JOIN customer_returns r
                 ON r.id = ri.return_id
                AND r.tenant_id = si.tenant_id
                AND r.sale_id = si.sale_id
               WHERE ri.sale_item_id = si.id
                 AND ri.tenant_id = si.tenant_id
                 AND ri.deleted_at IS NULL
                 AND r.deleted_at IS NULL
             ), 0) AS already_returned_qty,
             COALESCE((
               SELECT SUM(ri.total_kopecks)
               FROM customer_return_items ri
               JOIN customer_returns r
                 ON r.id = ri.return_id
                AND r.tenant_id = si.tenant_id
                AND r.sale_id = si.sale_id
               WHERE ri.sale_item_id = si.id
                 AND ri.tenant_id = si.tenant_id
                 AND ri.deleted_at IS NULL
                 AND r.deleted_at IS NULL
             ), 0) AS already_refunded_kopecks
      FROM sale_items si
      LEFT JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
      WHERE si.sale_id = ? AND si.tenant_id = ? AND si.deleted_at IS NULL
      ORDER BY si.created_at ASC
    `).all(saleId, tenantId) as unknown as ReturnableSaleItemRow[]
    const allocation = allocateRefundPool(Number(sale.total), rows)
    const bonusShares = spentBonusShares(this.db, tenantId, sale, rows)
    // Receipt-wide discounts must include free-amount lines in their weights.
    // Those lines cannot be returned through this product-return workflow, but
    // omitting them would refund the product's undiscounted price instead.
    const returnableRows = rows.filter((item) => item.product_id !== null)
    const productRefundPool = returnableRows.reduce((sum, item) => sum + (allocation.lineRefunds.get(item.id) ?? 0), 0)
    const alreadyRefunded = returnableRows.reduce(
      (sum, item) => sum + money(Number(item.already_refunded_kopecks ?? 0)),
      0,
    )
    if (
      alreadyRefunded < 0
      || alreadyRefunded > productRefundPool
      || rows.some((item) => (
        Number(item.already_returned_qty) < 0
        || Math.round(Number(item.already_returned_qty) * 1000) > Math.round(Number(item.qty) * 1000)
        || Number(item.already_refunded_kopecks) < 0
        || Number(item.already_refunded_kopecks) > (allocation.lineRefunds.get(item.id) ?? 0)
      ))
    ) {
      throw new Error('У чеку є некоректні дані попереднього повернення')
    }
    const items = returnableRows.map((item) => {
      const refundableTotal = allocation.lineRefunds.get(item.id) ?? 0
      const alreadyReturnedQty = Math.round(Number(item.already_returned_qty) * 1000) / 1000
      const alreadyRefundedKopecks = money(Number(item.already_refunded_kopecks))
      return {
        id: item.id,
        product_id: item.product_id,
        product_name: item.product_name,
        sku: item.sku,
        unit: item.unit,
        qty: Number(item.qty),
        unit_price: Number(item.unit_price),
        total: Number(item.total),
        refundable_total: refundableTotal,
        bonus_total: bonusShares.get(item.id) ?? 0,
        already_returned_qty: alreadyReturnedQty,
        already_refunded_kopecks: alreadyRefundedKopecks,
        available_qty: Math.max(0, Math.round((Number(item.qty) - alreadyReturnedQty) * 1000) / 1000),
        // Public form contract; keep the older name for repository/report consumers.
        available_refund: Math.max(0, refundableTotal - alreadyRefundedKopecks),
        refundable_kopecks: Math.max(0, refundableTotal - alreadyRefundedKopecks),
        // Застава за стару деталь іде окремо від повернення товару.
        core_return_status: String((item as any).core_return_status ?? 'none'),
        core_deposit_total: money(Number(item.core_deposit_amount ?? 0) * Number(item.qty)),
      }
    })
    return {
      sale: {
        id: sale.id,
        sale_number: sale.sale_number,
        status: sale.status,
        customer_id: sale.customer_id,
        total: sale.total,
        completed_at: sale.completed_at,
        is_fiscal: sale.is_fiscal,
        fiscal_number: sale.fiscal_number,
        refund_debt: this.refundDebt(sale, tenantId),
        cash_refund_left: cashRefundLeft(this.db, tenantId, sale.id),
        product_refund_pool: productRefundPool,
        already_refunded_kopecks: alreadyRefunded,
        refundable_kopecks: Math.max(0, productRefundPool - alreadyRefunded),
        has_non_returnable_items: returnableRows.length !== rows.length,
      },
      items,
    }
  }

  /**
   * Клієнт приніс стару деталь: повертаємо заставу готівкою з каси.
   *
   * Одна дія на всю позицію чека. Гроші йдуть звичайною видачею з каси
   * (`cash_out`) з приміткою, фіскального чека повернення немає — так вирішив
   * власник. `refund_id` — це й номер касової операції: повтор того самого
   * запиту нічого не видає вдруге.
   */
  refundCoreDeposit(input: {
    tenant_id?: string
    sale_item_id: string
    refund_id: string
    user_id: string
  }): { data: { sale_id: string; sale_item_id: string; amount: number; replayed: boolean; debt_offset?: number } } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const refundId = operationId(input.refund_id)
    if (!refundId) throw new Error('Відсутній номер операції повернення застави')
    if (!input.user_id) throw new Error('Не вдалося визначити касира')
    return this.db.transaction(() => {
      const item = this.db.prepare(`
        SELECT si.id, si.sale_id, si.qty, COALESCE(si.core_deposit_amount, 0) AS core_deposit_amount,
               COALESCE(si.core_return_status, 'none') AS core_return_status,
               COALESCE(p.name, si.description, 'Товар') AS product_name,
               s.sale_number, s.status AS sale_status
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
        LEFT JOIN products p ON p.id = si.product_id AND p.tenant_id = si.tenant_id
        WHERE si.id = ? AND si.tenant_id = ? AND si.deleted_at IS NULL AND s.deleted_at IS NULL
        LIMIT 1
      `).get(input.sale_item_id, tenantId) as {
        id: string; sale_id: string; qty: number; core_deposit_amount: number; core_return_status: string
        product_name: string; sale_number: string; sale_status: string
      } | undefined
      if (!item) throw new Error('Позицію чека не знайдено')
      const amount = money(Number(item.core_deposit_amount) * Number(item.qty))
      const paid = this.db.prepare('SELECT tenant_id, type, amount, user_id FROM cash_operations WHERE id = ? LIMIT 1')
        .get(refundId) as { tenant_id: string; type: string; amount: number; user_id: string | null } | undefined
      if (paid) {
        if (paid.tenant_id !== tenantId || paid.type !== 'cash_out' || Number(paid.amount) !== amount
          || paid.user_id !== input.user_id || item.core_return_status !== 'refunded') {
          throw new Error('Цей номер операції вже використано для іншої видачі з каси')
        }
        return { data: { sale_id: item.sale_id, sale_item_id: item.id, amount, replayed: true } }
      }
      if (!['completed', 'returned'].includes(item.sale_status)) throw new Error('За цим чеком заставу повернути не можна')
      if (item.core_return_status === 'refunded') throw new Error('Заставу за цією позицією вже повернуто')
      if (amount <= 0 || !['pending', 'returned'].includes(item.core_return_status)) {
        throw new Error('За цією позицією немає застави до повернення')
      }
      const shiftId = this.findOpenShift(input.user_id, tenantId)
      if (!shiftId) throw new Error('Для повернення застави готівкою відкрийте касову зміну')

      const timestamp = nowIso()
      const note = `Повернення застави за стару деталь: ${item.product_name}, чек ${item.sale_number}`
      const changed = this.db.prepare(`
        UPDATE sale_items SET core_return_status = 'refunded', updated_at = ?
        WHERE id = ? AND tenant_id = ? AND core_return_status IN ('pending', 'returned')
      `).run(timestamp, item.id, tenantId) as { changes: number | bigint }
      if (Number(changed.changes) !== 1) throw new Error('Заставу за цією позицією вже повернуто')
      // Поки сервер не підтвердив зміну, чек лишається «брудним»: черговий
      // pull не поверне позиції старий статус і не дасть видати заставу вдруге.
      this.db.prepare('UPDATE sales SET dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
        .run(timestamp, timestamp, item.sale_id, tenantId)
      this.addCashOperation(tenantId, shiftId, input.user_id, 'cash_out', amount, note, timestamp, refundId)
      this.addOutbox(tenantId, 'cash_operation', refundId, 'cash_operation.created', {
        id: refundId, shift_id: shiftId, type: 'out', amount, note, source: 'cashbox', user_id: input.user_id,
      }, timestamp)
      this.addOutbox(tenantId, 'sale', item.sale_id, 'sale.core_deposit_refunded', {
        sale_id: item.sale_id, sale_item_id: item.id, amount, cash_operation_id: refundId,
        shift_id: shiftId, refunded_by: input.user_id, refunded_at: timestamp,
      }, timestamp)
      this.addAudit(tenantId, input.user_id, 'sale.core_deposit_refunded', 'sale', item.sale_id, {
        sale_item_id: item.id, amount, cash_operation_id: refundId,
      }, timestamp)
      // 21.12.2026 (рішення власника «зменшити борг»): якщо клієнт винен магазину, застава спершу гасить борг.
      // Проводимо звичайним погашенням готівкою в тій самій зміні: каса видає заставу і тут же приймає ці гроші
      // в рахунок боргу — у шухляді лишається різниця, у звіті видно обидві операції, борг зменшується за чеками.
      const debtOffset = this.coreDepositDebtOffset(tenantId, item.sale_id, amount)
      if (debtOffset > 0) {
        const debtor = this.db.prepare('SELECT customer_id FROM sales WHERE id = ? AND tenant_id = ?').get(item.sale_id, tenantId) as { customer_id: string }
        this.payDebt({ tenant_id: tenantId, customer_id: debtor.customer_id, amount: debtOffset, method: 'cash', shift_id: shiftId,
          user_id: input.user_id, notes: `Залік застави за стару деталь (чек ${item.sale_number}) у борг`, core_deposit_offset: true })
      }
      return { data: { sale_id: item.sale_id, sale_item_id: item.id, amount, replayed: false, debt_offset: debtOffset } }
    })
  }

  /** Скільки застави піде в рахунок боргу клієнта чека (0 — чек без клієнта або клієнт нічого не винен). */
  private coreDepositDebtOffset(tenantId: string, saleId: string, amount: number): number {
    const row = this.db.prepare(`SELECT COALESCE(c.debt_balance, 0) AS debt FROM sales s
      JOIN customers c ON c.id = s.customer_id AND c.tenant_id = s.tenant_id AND c.deleted_at IS NULL
      WHERE s.id = ? AND s.tenant_id = ?`).get(saleId, tenantId) as { debt: number } | undefined
    return Math.max(0, Math.min(amount, Number(row?.debt ?? 0)))
  }

  getReturnByOperation(id: string, cashierId: string, tenantId = DEFAULT_TENANT_ID): any | null {
    const key = operationId(id)
    if (!key) throw new Error('Відсутній номер операції повернення')
    const row = this.db.prepare('SELECT id, approved_by FROM customer_returns WHERE tenant_id=? AND client_operation_id=? AND deleted_at IS NULL')
      .get(tenantId, key) as { id: string; approved_by: string } | undefined
    if (!row) return null
    if (row.approved_by !== cashierId) throw new Error('Операція повернення належить іншому працівнику')
    return this.getReturn(row.id, tenantId)
  }

  createReturn(input: any): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const clientOperationId = operationId(input.client_operation_id)
    const returnHash = this.returnPayloadHash(input, tenantId)
    if (clientOperationId) {
      const existing = this.existingReturnResult(tenantId, clientOperationId, returnHash)
      if (existing) return existing
    }

    this.assertNoFiscalIntentDowngrade(clientOperationId, input.is_fiscal)
    if (input.is_fiscal === true) {
      if (!clientOperationId) throw new Error('FISCAL_OPERATION_ID_REQUIRED')
      this.assertReturnReady(input)
      this.assertFiscalIntentCanReturn(clientOperationId, returnHash, input.fiscal_number)
    }

    const returnId = randomUUID()
    const timestamp = nowIso()

    return this.db.transaction(() => {
      if (clientOperationId) {
        const existing = this.existingReturnResult(tenantId, clientOperationId, returnHash)
        if (existing) return existing
      }
      this.assertNoFiscalIntentDowngrade(clientOperationId, input.is_fiscal)
      if (input.is_fiscal === true && clientOperationId) {
        this.assertFiscalIntentCanReturn(clientOperationId, returnHash, input.fiscal_number)
      }
      const ready = this.assertReturnReady(input)
      const offset = ready.refund - ready.cashRemainder - ready.bankRemainder
      const splitNote = settlementNote(offset, ready.cashRemainder, ready.bankRemainder, ready.bankMethod, ready.bonusRefunded)
      const reasonNote = splitNote ? [input.reason_note, splitNote].filter(Boolean).join(' · ') : input.reason_note ?? null
      const normalized = ready.normalized.map((item) => ({ ...item, id: randomUUID() }))

      this.db.prepare(`
        INSERT INTO customer_returns (
          id, tenant_id, sale_id, customer_id, return_type, reason, reason_note,
          refund_method, refund_kopecks, stock_action, status, approved_by,
          fiscal_number, client_operation_id, client_payload_hash, shift_id, bank_remainder, bank_method, bonus_refunded,
          dirty_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'customer_return', ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        returnId,
        tenantId,
        ready.sale.id,
        ready.sale.customer_id ?? null,
        String(input.reason ?? 'other'),
        reasonNote,
        ready.refund_method,
        ready.refund,
        ready.stock_action,
        ready.approved_by,
        input.fiscal_number ?? null,
        clientOperationId,
        clientOperationId ? returnHash : null,
        ready.shift_id,
        ready.bankRemainder, ready.bankMethod, ready.bonusRefunded,
        timestamp,
        timestamp,
        timestamp,
      )

      for (const item of normalized) {
        this.db.prepare(`
          INSERT INTO customer_return_items (
            id, tenant_id, return_id, sale_item_id, product_id, quantity,
            unit_price_kopecks, total_kopecks, condition, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          item.id,
          tenantId,
          returnId,
          item.sale_item_id,
          item.product_id,
          item.quantity,
          item.unit_price,
          item.total,
          item.condition,
          timestamp,
          timestamp,
        )
        if (ready.stock_action === 'return_to_stock' && item.product_id) {
          const stockProductId = canonicalProductId(this.db, tenantId, item.product_id)
          if (!stockProductId) throw new Error('Основну картку для повернення не знайдено. Повернення не проведено.')
          const product = this.getProductForUpdate(stockProductId, tenantId)
          if (product && product.is_service !== 1) {
            const nextQty = addStockQuantity(Number(product.qty_on_hand ?? 0), item.quantity)
            this.db.prepare(`
              UPDATE products SET qty_on_hand = ?, dirty_at = ?, updated_at = ?
              WHERE id = ? AND tenant_id = ?
            `).run(nextQty, timestamp, timestamp, stockProductId, tenantId)
            this.db.prepare(`
              INSERT INTO inventory_movements (
                id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
                unit_cost, notes, dirty_at, created_at, updated_at
              ) VALUES (?, ?, ?, 'customer_return', ?, ?, ?,
                (SELECT COALESCE(purchase_price, 0) FROM sale_items
                 WHERE id = ? AND tenant_id = ? AND sale_id = ?), ?, ?, ?, ?)
            `).run(
              randomUUID(),
              tenantId,
              stockProductId,
              returnId,
              item.quantity,
              nextQty,
              // Cost is captured by the original sale, not today's purchase or refund price.
              item.sale_item_id,
              tenantId,
              ready.sale.id,
              `Повернення за чеком ${ready.sale.sale_number}`,
              timestamp,
              timestamp,
              timestamp,
            )
          }
        }
      }

      // Якщо чек створено під час видачі замовлення, відразу показуємо у його
      // картці лише ті позиції, які вже повернуті повністю.
      this.db.prepare(`
        UPDATE customer_order_items
        SET item_status = 'returned', dirty_at = ?, updated_at = ?
        WHERE tenant_id = ?
          AND deleted_at IS NULL
          AND order_id = (
            SELECT id FROM customer_orders
            WHERE sale_id = ? AND tenant_id = ? AND deleted_at IS NULL
            LIMIT 1
          )
          AND product_id IN (
            SELECT si.product_id
            FROM sale_items si
            LEFT JOIN (
              SELECT ri.sale_item_id, SUM(ri.quantity) AS qty
              FROM customer_return_items ri
              JOIN customer_returns r ON r.id = ri.return_id AND r.tenant_id = ri.tenant_id
              WHERE ri.tenant_id = ? AND r.sale_id = ?
                AND ri.deleted_at IS NULL AND r.deleted_at IS NULL
              GROUP BY ri.sale_item_id
            ) returned ON returned.sale_item_id = si.id
            WHERE si.sale_id = ? AND si.tenant_id = ? AND si.deleted_at IS NULL
            GROUP BY si.product_id
            HAVING ROUND(COALESCE(SUM(returned.qty), 0), 3) >= ROUND(SUM(si.qty), 3)
          )
      `).run(
        timestamp, timestamp, tenantId, ready.sale.id, tenantId,
        tenantId, ready.sale.id, ready.sale.id, tenantId,
      )

      let depositTransaction: { id: string; balance_after: number } | undefined
      if (ready.refund_method === 'cash' && ready.refund > 0) {
        this.addCashOperation(
          tenantId,
          ready.shift_id,
          ready.approved_by,
          'return_cash',
          ready.refund,
          `Повернення за чеком ${ready.sale.sale_number}`,
          timestamp,
          returnId,
        )
      } else if (ready.sale.customer_id && ready.refund_method === 'debt_reduction') {
        const updated = this.db.prepare(`
          UPDATE customers
          SET debt_balance = debt_balance - ?, dirty_at = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
            AND COALESCE(debt_balance, 0) >= ?
        `).run(
          offset,
          timestamp,
          timestamp,
          ready.sale.customer_id,
          tenantId,
          offset,
        ) as { changes: number | bigint }
        if (Number(updated.changes) !== 1) {
          throw new Error('Сума боргу клієнта менша за суму повернення')
        }
        if (ready.cashRemainder) {
          // One stock return and one cash movement. Their shared ID also links shift reporting after restore.
          const note = `Повернення за чеком ${ready.sale.sale_number} · ${splitNote}`
          const amount = ready.cashRemainder
          this.addCashOperation(tenantId, ready.shift_id, ready.approved_by, 'cash_out', amount, note, timestamp, returnId)
          this.addOutbox(tenantId, 'cash_operation', returnId, 'cash_operation.created', {
            id: returnId, shift_id: ready.shift_id, type: 'out', amount, note, source: 'cashbox', user_id: ready.approved_by,
          }, timestamp)
        }
      } else if (ready.sale.customer_id && ready.refund_method === 'credit') {
        const customer = this.getCustomerForMoney(ready.sale.customer_id, tenantId)
        const balanceAfter = Number(customer.deposit_balance ?? 0) + ready.refund
        const updated = this.db.prepare(`
          UPDATE customers SET deposit_balance = ?, dirty_at = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
        `).run(balanceAfter, timestamp, timestamp, ready.sale.customer_id, tenantId) as {
          changes: number | bigint
        }
        if (Number(updated.changes) !== 1) {
          throw new Error('Клієнта не знайдено')
        }
        depositTransaction = { id: randomUUID(), balance_after: balanceAfter }
        this.db.prepare(`
          INSERT INTO customer_deposit_transactions (
            id, tenant_id, customer_id, amount, balance_after, method, sale_id,
            shift_id, notes, created_by, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'return_credit', ?, ?, ?, ?, ?, ?, ?)
        `).run(
          depositTransaction.id,
          tenantId,
          ready.sale.customer_id,
          ready.refund,
          balanceAfter,
          ready.sale.id,
          ready.shift_id,
          `Повернення за чеком ${ready.sale.sale_number}`,
          ready.approved_by,
          timestamp,
          timestamp,
          timestamp,
        )
      }

      this.takeBackEarnedBonus(tenantId, ready.sale, ready.refund, returnId, ready.approved_by, timestamp)
      if (ready.bonusRefunded > 0) {
        const transactionId = randomUUID()
        const description = 'Відновлення бонусів за чеком ' + ready.sale.sale_number
        const customerId = ready.sale.customer_id
        const updated = this.db.prepare(`UPDATE customers SET bonus_balance = COALESCE(bonus_balance,0) + ?, dirty_at=?, updated_at=?
          WHERE tenant_id=? AND id=? AND deleted_at IS NULL`).run(ready.bonusRefunded, timestamp, timestamp, tenantId, customerId)
        if (Number(updated.changes) !== 1) throw new Error('Клієнта для відновлення бонусів не знайдено')
        this.db.prepare(`INSERT INTO bonus_transactions (id,tenant_id,customer_id,amount,transaction_type,source_sale_id,
          description,created_by,dirty_at,created_at,updated_at) VALUES (?,?,?,?,'refund',?,?,?,?,?,?)`)
          .run(transactionId,tenantId,customerId,ready.bonusRefunded,ready.sale.id,description,ready.approved_by,timestamp,timestamp,timestamp)
        this.addOutbox(tenantId, 'customer', customerId, 'customer.bonus_adjusted', {
          customer_id: customerId, transaction_id: transactionId, amount: ready.bonusRefunded, transaction_type: 'refund',
          sale_id: ready.sale.id, return_id: returnId, description, created_by: ready.approved_by, created_at: timestamp,
        }, timestamp)
      }

      const returnState = this.getSaleForReturn(ready.sale.id, tenantId)
      const remaining = returnState.items
        .reduce((sum: number, item: any) => sum + Number(item.available_qty ?? 0), 0)
      if (remaining <= 0 && !returnState.sale.has_non_returnable_items) {
        this.db.prepare(`
          UPDATE sales SET status = 'returned', dirty_at = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ?
        `).run(timestamp, timestamp, ready.sale.id, tenantId)
      }

      this.addOutbox(tenantId, 'customer_return', returnId, 'return.created', {
        id: returnId,
        client_operation_id: clientOperationId,
        sale_id: ready.sale.id,
        reason: input.reason,
        reason_note: reasonNote,
        refund_method: ready.refund_method,
        stock_action: ready.stock_action,
        fiscal_number: input.fiscal_number ?? null,
        refund_kopecks: ready.refund,
        bank_remainder: ready.bankRemainder, bank_method: ready.bankMethod, bonus_refunded: ready.bonusRefunded,
        shift_id: ready.shift_id,
        shift_link_recorded: true,
        approved_by: ready.approved_by,
        created_at: timestamp,
        deposit_transaction: depositTransaction,
        items: normalized,
      }, timestamp)
      this.addAudit(tenantId, ready.approved_by, 'return.created', 'customer_return', returnId, {
        sale_id: ready.sale.id,
        refund_kopecks: ready.refund,
      }, timestamp)

      new LocalStaffRepository(this.db).recordReturnCommissionReversals(
        returnId, ready.sale.id, normalized, tenantId, ready.approved_by,
      )

      const result = this.getReturn(returnId, tenantId)
      if (input.is_fiscal === true && clientOperationId) {
        const completed = this.db.prepare(`
          UPDATE fiscal_sale_intents
          SET state = 'completed', return_id = ?, checkout_result_json = ?,
              completed_at = ?, updated_at = ?
          WHERE operation_id = ? AND tenant_id = ?
            AND operation_kind = 'return' AND state = 'fiscalized'
        `).run(
          returnId,
          JSON.stringify(result),
          timestamp,
          timestamp,
          clientOperationId,
          tenantId,
        ) as { changes: number | bigint }
        if (Number(completed.changes) !== 1) throw new Error('FISCAL_INTENT_NOT_READY')
      }
      return result
    })
  }

  /**
   * Рішення власника 20.11.2026: при поверненні віднімається бонус, нарахований на повернену частину чека,
   * щоб власник не мав збитку. Частка — сума повернення / сума чека без застави. Разом не більше нарахованого;
   * якщо бонусів у клієнта вже менше — віднімаємо скільки є (баланс не стає від'ємним).
   */
  private takeBackEarnedBonus(tenantId: string, sale: any, refund: number, returnId: string, userId: string, timestamp: string): void {
    if (!sale?.customer_id || !(refund > 0)) return
    const earned = Number((this.db.prepare(`SELECT COALESCE(SUM(amount),0) AS n FROM bonus_transactions
      WHERE tenant_id=? AND source_sale_id=? AND transaction_type='earn' AND deleted_at IS NULL`).get(tenantId, sale.id) as { n: number }).n)
    if (earned <= 0) return
    const taken = -Number((this.db.prepare(`SELECT COALESCE(SUM(amount),0) AS n FROM bonus_transactions
      WHERE tenant_id=? AND source_sale_id=? AND transaction_type='manual' AND amount<0 AND description LIKE 'Повернення:%' AND deleted_at IS NULL`).get(tenantId, sale.id) as { n: number }).n)
    const base = Number(sale.total ?? 0) - Number((this.db.prepare(`SELECT COALESCE(SUM(core_deposit_amount * qty),0) AS n FROM sale_items
      WHERE tenant_id=? AND sale_id=?`).get(tenantId, sale.id) as { n: number }).n)
    if (base <= 0) return
    // The current return is already recorded in this transaction. Accumulate before rounding
    // so that splitting a return cannot leave a kopeck of cashback or take it back early.
    const refunded = (this.db.prepare(`SELECT COALESCE(SUM(refund_kopecks),0) AS n FROM customer_returns
      WHERE tenant_id=? AND sale_id=? AND status='completed' AND deleted_at IS NULL`).get(tenantId, sale.id) as { n: number }).n
    const due = Math.max(0, Math.round(earned * Math.min(refunded, base) / base) - taken)
    const customer = this.getCustomerForMoney(sale.customer_id, tenantId)
    const amount = Math.min(due, Math.max(0, Number((customer as any).bonus_balance ?? 0)))
    if (amount <= 0) return
    const transactionId = randomUUID()
    const description = 'Повернення: мінус бонуси за чек ' + (sale.sale_number ?? '')
    this.db.prepare('UPDATE customers SET bonus_balance = bonus_balance - ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
      .run(amount, timestamp, timestamp, sale.customer_id, tenantId)
    this.db.prepare(`INSERT INTO bonus_transactions (id, tenant_id, customer_id, amount, transaction_type, source_sale_id,
      description, created_by, dirty_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)`)
      .run(transactionId, tenantId, sale.customer_id, -amount, sale.id, description, userId, timestamp, timestamp, timestamp)
    this.addOutbox(tenantId, 'customer', sale.customer_id, 'customer.bonus_adjusted', {
      customer_id: sale.customer_id, transaction_id: transactionId, amount: -amount, transaction_type: 'manual',
      sale_id: sale.id, return_id: returnId, description, created_by: userId, created_at: timestamp,
    }, timestamp)
  }

  protected assertReturnReady(input: any): {
    tenant_id: string
    sale: any
    normalized: Array<{
      sale_item_id: string
      product_id: string
      quantity: number
      unit_price: number
      total: number
      condition: string
    }>
    refund: number
    cashRemainder: number
    bankRemainder: number
    bankMethod: BankMethod | null
    bonusRefunded: number
    refund_method: string
    stock_action: string
    approved_by: string
    shift_id: string | null
  } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const sale = this.getSale(input.sale_id, tenantId)
    const available = this.getSaleForReturn(input.sale_id, tenantId)
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new Error('Оберіть товар для повернення')
    }
    if (sale.status === 'returned' && !available.items.some((item: any) => item.available_qty > 0)) {
      throw new Error('Чек уже повністю повернуто')
    }
    const refundMethod = String(input.refund_method ?? 'cash')
    if (!['cash', 'terminal', 'debt_reduction', 'credit'].includes(refundMethod)) {
      throw new Error('Некоректний спосіб повернення')
    }
    if ((refundMethod === 'credit' || refundMethod === 'debt_reduction') && !sale.customer_id) {
      throw new Error('Цей спосіб повернення можливий лише для чека з клієнтом')
    }
    const stockAction = String(input.stock_action ?? 'return_to_stock')
    if (!['return_to_stock', 'write_off', 'send_to_supplier'].includes(stockAction)) {
      throw new Error('Некоректна дія з поверненим товаром')
    }
    const availableById = new Map(available.items.map((item: any) => [item.id, item]))
    const seen = new Set<string>()
    let bonusRefunded = 0
    const normalized = input.items.map((item: any) => {
      const saleItemId = String(item.sale_item_id ?? '').trim()
      if (!saleItemId || seen.has(saleItemId)) {
        throw new Error('Одна позиція чека не може бути вказана двічі')
      }
      seen.add(saleItemId)
      const source = availableById.get(saleItemId) as any
      const productId = String(item.product_id ?? '').trim()
      const quantity = Number(item.quantity ?? 0)
      if (!source) {
        throw new Error('Позицію чека не знайдено')
      }
      if (!productId || source.product_id !== productId) {
        throw new Error('Товар не відповідає позиції чека')
      }
      const stockProductId = stockAction === 'return_to_stock' ? canonicalProductId(this.db, tenantId, productId) : null
      if (stockAction === 'return_to_stock' && (!stockProductId || !this.getProductForUpdate(stockProductId, tenantId))) {
        throw new Error(`Товар «${source.product_name}» видалений або неактивний. Спочатку відновіть картку товару. Повернення не проведено.`)
      }
      if (
        !Number.isFinite(quantity)
        || quantity <= 0
        || quantity > Number.MAX_SAFE_INTEGER / 1000
        || Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 0.000001
        || quantity > Number(source.available_qty) + Number.EPSILON
      ) {
        throw new Error(`Для ${source.product_name} доступно до повернення: ${source.available_qty}`)
      }
      const condition = String(item.condition ?? 'good')
      if (input.reason === 'defective' && (condition !== 'defective' || stockAction === 'return_to_stock')) {
        throw new Error('Бракований товар не можна повернути у продаж. Перевірте стан і дію.')
      }
      if (
        !['good', 'damaged', 'opened_packaging', 'defective'].includes(condition)
        || (condition === 'defective' && stockAction === 'return_to_stock')
      ) {
        throw new Error('Стан товару не відповідає вибраній дії')
      }
      const remainingRefund = Math.max(
        0,
        Number(source.refundable_total) - Number(source.already_refunded_kopecks),
      )
      const isFinalQuantity = quantity >= Number(source.available_qty) - Number.EPSILON
      bonusRefunded += bonusForQuantity(source, quantity)
      const total = isFinalQuantity
        ? remainingRefund
        // 21.12.2026 (перевірка агентами, гроші п.2): округлюємо наростаючим підсумком, а не кожне повернення окремо —
        // 19 шт по одній дають ту саму суму, що 19 шт одним документом (раніше різниця до 9 коп.).
        : Math.max(0, Math.min(
            remainingRefund,
            money(Number(source.refundable_total) * (Number(source.already_returned_qty) + quantity) / Number(source.qty))
              - Number(source.already_refunded_kopecks),
          ))
      return {
        sale_item_id: source.id,
        product_id: source.product_id,
        quantity: stockQuantity(quantity),
        unit_price: Number(source.unit_price),
        total,
        condition,
      }
    })
    const refund = normalized.reduce((sum: number, item: any) => sum + item.total, 0)
    const approvedBy = input.approved_by ?? sale.cashier_id ?? 'local'
    const shiftId = input.shift_id ?? this.findOpenShift(approvedBy, tenantId) ?? null
    const debt = available.sale.refund_debt
    if (debt.adjusted_refund_limit !== undefined && refund > debt.adjusted_refund_limit)
      throw new Error('Повернення перевищує підтверджені оплати й доступний залік за чеком. Якщо борг коригували або погашали за кількома чеками, звірте розрахунки клієнта.')
    const cashRemainder = input.cash_remainder ?? 0
    const bankRemainder = input.bank_remainder ?? 0
    const directBank = refundMethod === 'terminal' && debt.bank_method && !debt.limit
    const bankMethod = bankRemainder || directBank ? debt.bank_method ?? null : null
    if (!debt.limit && debt.bank_method && refund > 0 && refundMethod !== 'credit') {
      if (!directBank || refund > debt.bank_limit || !shiftId ||
          input.bank_method !== bankMethod || input.bank_confirmed !== true || !operationId(input.client_operation_id)) {
        throw new Error('Звірте безготівкове повернення за цим чеком. Готівку не видавати.')
      }
    }
    const receiptOffset = Math.min(refund, debt.limit)
    if (!Number.isSafeInteger(bankRemainder) || bankRemainder < 0 || (bankRemainder > 0 &&
      (!bankMethod || input.bank_method !== bankMethod || cashRemainder !== 0 || !receiptOffset ||
       bankRemainder !== refund - receiptOffset || refundMethod !== 'debt_reduction' ||
       bankRemainder > debt.bank_limit ||
       sale.is_fiscal || sale.fiscal_number || input.is_fiscal || input.fiscal_number || !operationId(input.client_operation_id) ||
       !shiftId || input.bank_confirmed !== true))) {
      throw new Error('Звірте борг та підтвердьте безготівкове повернення на початковий спосіб оплати.')
    }
    if (receiptOffset > 0 && refundMethod !== 'debt_reduction') {
      throw new Error('За цим чеком є борг. Спочатку зарахуйте повернення в рахунок боргу клієнта.')
    }
    if (!Number.isSafeInteger(cashRemainder) || cashRemainder < 0 || (cashRemainder > 0 &&
        (refundMethod !== 'debt_reduction' || !receiptOffset || cashRemainder !== refund - receiptOffset ||
         debt.noncash || sale.is_fiscal || sale.fiscal_number || input.is_fiscal || !operationId(input.client_operation_id)))) {
      throw new Error('Сума повернення змінилась або каса не підтримує такий розподіл. Відкрийте чек повторно.')
    }
    if (refundMethod === 'credit' || refundMethod === 'debt_reduction') {
      const customer = this.getCustomerForMoney(sale.customer_id, tenantId)
      if (refundMethod === 'debt_reduction' && (Number(customer.debt_balance ?? 0) < refund - cashRemainder - bankRemainder ||
          (sale.debt_amount > 0 && refund - cashRemainder - bankRemainder !== receiptOffset))) {
        throw new Error('Сума боргу клієнта менша за суму повернення. Перевірте розподіл і відкрийте чек повторно.')
      }
    }
    if (shiftId !== null) {
      const openShift = this.db.prepare(`
        SELECT id FROM shifts
        WHERE id = ? AND tenant_id = ? AND cashier_id = ?
          AND status = 'open' AND deleted_at IS NULL
        LIMIT 1
      `).get(shiftId, tenantId, approvedBy)
      if (!openShift) throw new Error('Касова зміна для повернення вже закрита або належить іншому касиру')
    }
    if (refundMethod === 'cash' && !debt.limit && refund > 0) assertCashWasPaid(this.db, tenantId, sale.id, refund)
    if (refundMethod === 'cash' || cashRemainder > 0) {
      const cashDue = cashRemainder || refund
      if (!shiftId) throw new Error('Для повернення готівки потрібна відкрита касова зміна')
      const expectedCash = this.getExpectedCash(approvedBy, tenantId)?.expected_amount ?? 0
      if (expectedCash < cashDue) {
        throw new Error(`У касі недостатньо готівки. Доступно ${(expectedCash / 100).toFixed(2)} грн, потрібно ${(cashDue / 100).toFixed(2)} грн`)
      }
    }
    return {
      tenant_id: tenantId,
      sale,
      normalized,
      refund,
      cashRemainder,
      bankRemainder, bankMethod, bonusRefunded,
      refund_method: refundMethod,
      stock_action: stockAction,
      approved_by: approvedBy,
      shift_id: shiftId,
    }
  }

  protected returnIdentity(input: any, tenantId: string): Record<string, unknown> {
    return {
      tenant_id: tenantId,
      sale_id: String(input.sale_id ?? ''),
      approved_by: input.approved_by ?? null,
      shift_id: input.shift_id ?? null,
      reason: String(input.reason ?? 'other'),
      reason_note: input.reason_note ?? null,
      refund_method: String(input.refund_method ?? 'cash'),
      ...(input.cash_remainder ? { cash_remainder: input.cash_remainder } : {}),
      ...(input.bank_remainder || input.bank_method ? { bank_remainder: input.bank_remainder, bank_method: input.bank_method, bank_confirmed: input.bank_confirmed } : {}),
      stock_action: String(input.stock_action ?? 'return_to_stock'),
      is_fiscal: input.is_fiscal === true,
      items: Array.isArray(input.items)
        ? input.items.map((item: any) => ({
            sale_item_id: item.sale_item_id ?? null,
            product_id: item.product_id ?? null,
            quantity: Number(item.quantity),
            condition: String(item.condition ?? 'good'),
          }))
        : [],
    }
  }

  protected returnPayloadHash(input: any, tenantId: string): string {
    return payloadHash(this.returnIdentity(input, tenantId))
  }

  protected existingReturnResult(tenantId: string, id: string, expectedHash: string): any | null {
    const row = this.db.prepare(`
      SELECT id, client_payload_hash
      FROM customer_returns
      WHERE tenant_id = ? AND client_operation_id = ? AND deleted_at IS NULL
      LIMIT 1
    `).get(tenantId, id) as { id: string; client_payload_hash: string | null } | undefined
    if (!row) return null
    if (row.client_payload_hash !== expectedHash) {
      throw new Error('LOCAL_RETURN_OPERATION_CONFLICT|Цей номер операції вже використано для іншого повернення')
    }
    return this.getReturn(row.id, tenantId)
  }
}
