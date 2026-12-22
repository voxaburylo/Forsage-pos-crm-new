import { randomUUID } from 'node:crypto'
import { reviewReceiving } from './receivingReview'
import { isDeepStrictEqual } from 'node:util'
import { readSupplierMergeReceipt, supplierMergeReceiptKey, recordInvoiceSupplierChange, invoiceSupplierChangeCount } from './supplierMergeSafety'
import { advanceSupplyTerminalSupplier } from './supplyTerminalState'
import { moveDeletedSupplierHistory } from './deletedSupplierHistory'
import { prepareSupplierHistory, applySupplierHistory } from './supplierHistoryMerge'
import { readSupplierPaymentState, verifySupplierPaymentCash, verifySupplierPaymentRows, verifySupplierPaymentState, supplierPaymentConflict } from './supplierPaymentSafety'
import { rememberConfirmedSku, rememberInvoiceProductName, AiInvoiceMatcher, previewAiInvoiceRows } from './aiInvoiceIdentity'
import { addStockQuantity, stockQuantity, subtractStockQuantity } from './stockQuantity'
import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../db/localTypes'
import { LocalCatalogRepository } from './catalogRepository'
import { queueProductCatalogSnapshot } from './productCatalogSnapshot'
import { readOpenCashBalance } from './cashBalance'
import { idempotentMutation } from './idempotentMutation'
import { readSupplyWriteState, assertCleanDraft, assertPostedSupplyMovements, verifySupplyWrite, verifyDeletedSupplyWrite, supplyWriteConflict } from './supplyWriteSafety'
import { captureSupplyCreation, verifyCreatedSupply, supplyCreationConflict } from './supplyCreationSafety'
import { assertDocumentRevision, documentRevision } from './documentRevision'
import { readSupplyTerminalReceipt, saveSupplyTerminalReceipt, supplyTerminalFingerprint, supplyMovementFingerprint, assertSupplyTerminalMovements, assertDeletedSupplyAbsent, assertSupplyTerminalRetry, assertUnpaidSupplyTerminal } from './supplyTerminalState'
import { raisedRetailPrice, readRetailSettings } from './supply/retailAfterPurchaseRise'
import { reserveHolders } from './pos/reservedStock'
import { rememberSupplyPrices, supplyPriceRollback, type CardPrices } from './supply/priceRollback'
import { checkedSupplyMoney as checkedMoney, normalizeSupplyItem, checkedAiSupplyUnit, checkedAiSupplyQuantity, checkedAiSupplyPrice } from './supplyValidation'

// Immutable document contents captured with the local transaction, never from
// a newer invoice at send time. Payment/status changes are separate operations.
function invoiceCopySnapshot(invoice: any) {
  return {
    supplier_id: invoice.supplier_id ?? null, invoice_number: invoice.invoice_number ?? null,
    notes: invoice.notes ?? null, total: Number(invoice.total), created_at: invoice.created_at,
    items: invoice.items.map((item: any) => ({
      id: item.id, product_id: item.product_id, qty: Number(item.qty),
      purchase_price: Number(item.purchase_price), total: Number(item.total), created_at: item.created_at,
    })),
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function text(value: unknown): string | null {
  if (value === undefined || value === null) return null
  const trimmed = String(value).trim()
  return trimmed ? trimmed : null
}

interface SupplyInvoiceItemInput {
  id?: string
  product_id: string
  qty: number
  purchase_price: number
  total?: number
}

interface CreateSupplyInvoiceInput {
  operation_id?: string
  id?: string
  tenant_id?: string
  supplier_id?: string | null
  invoice_number?: string | null
  notes?: string | null
  paid_amount?: number
  payment_method?: 'cash' | 'card' | 'transfer' | null
  fund_source?: 'cashbox' | 'owner_funds' | 'bank_account' | 'business_card' | null
  shift_id?: string | null
  user_id?: string | null
  items: SupplyInvoiceItemInput[]
}

interface UpdateSupplyInvoiceInput {
  expected_revision?: string
  tenant_id?: string
  supplier_id?: string | null
  invoice_number?: string | null
  notes?: string | null
  user_id?: string | null
  items?: SupplyInvoiceItemInput[]
}

interface PaymentInput {
  expected_revision?: string
  tenant_id?: string
  amount: number
  payment_method: 'cash' | 'card' | 'transfer'
  fund_source: 'cashbox' | 'owner_funds' | 'bank_account' | 'business_card'
  shift_id?: string | null
  note?: string | null
  user_id?: string | null
  payment_id?: string
}

export class LocalSupplyRepository {
  constructor(private readonly db: LocalDatabase, private readonly policy: { requireSupplier: boolean } = { requireSupplier: false }) {}

  private checkInvoiceSupplier(id: string | null, tenant: string) {
    // Internal replay of old unassigned documents is allowed. A non-null
    // reference must always resolve, including on an existing draft.
    if (id) this.getSupplier(id, tenant)
    else if (this.policy.requireSupplier) throw new Error('Виберіть постачальника в накладній перед проведенням або оплатою.')
  }

  listSuppliers(filters: { tenant_id?: string; search?: string; is_active?: string; page?: number; per_page?: number } = {}): { data: any[]; pagination: { page: number; per_page: number; total: number; total_pages: number } } {
    const tenantId = filters.tenant_id ?? DEFAULT_TENANT_ID
    const page = Math.max(1, Number(filters.page ?? 1))
    const perPage = Math.max(1, Math.min(200, Number(filters.per_page ?? 50)))
    const offset = (page - 1) * perPage
    const where = ['tenant_id = ?', 'deleted_at IS NULL']
    const params: any[] = [tenantId]
    if (filters.is_active === 'true') where.push('is_active = 1')
    if (filters.is_active === 'false') where.push('is_active = 0')
    const search = text(filters.search)
    if (search) {
      where.push(`(instr(forsage_lower(name), ?) > 0 OR instr(forsage_lower(contact_name), ?) > 0 OR instr(COALESCE(phone, ''), ?) > 0)`)
      const normalized = search.toLocaleLowerCase('uk-UA')
      params.push(normalized, normalized, search)
    }
    const whereSql = where.join(' AND ')
    const totalRow = this.db.prepare(`SELECT count(*) AS count FROM suppliers WHERE ${whereSql}`).get(...params) as { count: number }
    const rows = this.db.prepare(`
      SELECT id, name, phone, email, contact_name, notes, is_active, created_at, updated_at, deleted_at
      FROM suppliers
      WHERE ${whereSql}
      ORDER BY name ASC, id ASC
      LIMIT ? OFFSET ?
    `).all(...params, perPage, offset) as any[]
    return {
      data: rows.map((row) => ({ ...row, is_active: Boolean(row.is_active) })),
      pagination: {
        page,
        per_page: perPage,
        total: Number(totalRow?.count ?? 0),
        total_pages: Math.ceil(Number(totalRow?.count ?? 0) / perPage),
      },
    }
  }

  getSupplier(id: string, tenantId = DEFAULT_TENANT_ID): any {
    const row = this.db.prepare(`
      SELECT id, name, phone, email, contact_name, notes, is_active, created_at, updated_at, deleted_at
      FROM suppliers
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
      LIMIT 1
    `).get(id, tenantId) as any | undefined
    if (!row) throw new Error('Постачальника не знайдено')
    return { ...row, is_active: Boolean(row.is_active) }
  }

  saveSupplier(input: any, supplierId?: string): any {
    return this.db.transaction(() => this.saveSupplierInTransaction(input, supplierId))
  }

  private saveSupplierInTransaction(input: any, supplierId?: string): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const timestamp = nowIso()
    const id = supplierId ?? randomUUID()
    const name = String(input.name ?? '').trim()
    if (!supplierId && !name) throw new Error('Вкажіть назву постачальника')
    const existing = supplierId ? this.getSupplier(supplierId, tenantId) : null
    const next = {
      id,
      name: name || existing?.name,
      phone: input.phone !== undefined ? text(input.phone) : existing?.phone ?? null,
      email: input.email !== undefined ? text(input.email) : existing?.email ?? null,
      contact_name: input.contact_name !== undefined ? text(input.contact_name) : existing?.contact_name ?? null,
      notes: input.notes !== undefined ? text(input.notes) : existing?.notes ?? null,
      is_active: input.is_active !== undefined ? Boolean(input.is_active) : existing?.is_active ?? true,
    }
    this.db.prepare(`
      INSERT INTO suppliers (
        id, tenant_id, name, phone, email, contact_name, notes, is_active,
        dirty_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, phone = excluded.phone, email = excluded.email,
        contact_name = excluded.contact_name, notes = excluded.notes,
        is_active = excluded.is_active, dirty_at = excluded.dirty_at,
        updated_at = excluded.updated_at, deleted_at = NULL
    `).run(
      id, tenantId, next.name, next.phone, next.email, next.contact_name, next.notes,
      next.is_active ? 1 : 0, timestamp, existing?.created_at ?? timestamp, timestamp,
    )
    this.addOutbox(tenantId, 'supplier', id, supplierId ? 'supplier.updated' : 'supplier.created', next, timestamp)
    return this.getSupplier(id, tenantId)
  }

  deleteSupplier(id: string, tenantId = DEFAULT_TENANT_ID): { ok: true } {
    return this.db.transaction(() => {
      this.getSupplier(id, tenantId)
      const open = this.db.prepare(`
        SELECT invoice_number, status, paid_amount FROM supply_invoices
        WHERE tenant_id=? AND supplier_id=? AND deleted_at IS NULL
          AND (status='draft' OR (status='posted' AND total<>paid_amount))
        ORDER BY status='posted' DESC, paid_amount DESC, created_at DESC LIMIT 1
      `).get(tenantId, id) as { invoice_number: string | null; status: string; paid_amount: number } | undefined
      if (open) {
        const reason = open.status === 'posted' ? 'незакритий розрахунок' : open.paid_amount ? 'чернетка з оплатою' : 'відкрита чернетка'
        throw new Error(`Постачальника не видалено. Є ${reason}${open.invoice_number ? ' №' + open.invoice_number : ''}. Перевірте накладну.`)
      }
      const order = this.db.prepare(`
        SELECT o.order_number FROM customer_order_items i
        JOIN customer_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
        WHERE i.tenant_id=? AND i.supplier_id=? AND i.deleted_at IS NULL
          AND o.deleted_at IS NULL AND o.status NOT IN ('completed','canceled','cancelled','archived') LIMIT 1
      `).get(tenantId, id) as { order_number: number } | undefined
      if (order) throw new Error(`Постачальника не видалено. Перевірте активне замовлення${order.order_number ? ' №' + order.order_number : ''}.`)
      const timestamp = nowIso()
      const changed = this.db.prepare(`
        UPDATE suppliers SET deleted_at = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
      `).run(timestamp, timestamp, timestamp, id, tenantId)
      if (changed.changes !== 1) throw new Error('Не вдалося видалити постачальника. Оновіть список.')
      this.addOutbox(tenantId, 'supplier', id, 'supplier.deleted', { id }, timestamp)
      return { ok: true }
    })
  }

  mergeSuppliers(primaryId: string, duplicateId: string, tenantId = DEFAULT_TENANT_ID): any {
    if (!primaryId || !duplicateId || primaryId === duplicateId)
      throw new Error('Не можна об’єднати постачальника із самим собою')
    return this.db.transaction(() => {
      const receipt = readSupplierMergeReceipt(this.db, tenantId, duplicateId, primaryId, id => this.getInvoice(id, tenantId))
      if (receipt) return receipt
      const primary = this.getSupplier(primaryId, tenantId)
      this.getSupplier(duplicateId, tenantId)
      const originalSource = this.db.prepare('SELECT * FROM suppliers WHERE id=? AND tenant_id=?').get(duplicateId, tenantId) as any
      const originalTarget = this.db.prepare('SELECT * FROM suppliers WHERE id=? AND tenant_id=?').get(primaryId, tenantId)
      if (!primary.is_active) throw new Error('Основний постачальник має бути активним')
      // 17.12.2026 (слово власника «Роби» — злити «Технікс» і «Автотехнікс»): позиції замовлень клієнтів — лише вказівник
      // «у кого брати», грошей у них немає; переводимо їх на основного (сервер робить те саме при отриманні злиття).
      // Лише вказівник: дата зміни рядка не чіпається. Решта перевірок історії нижче — як і була.
      this.db.prepare('UPDATE customer_order_items SET supplier_id=? WHERE tenant_id=? AND supplier_id=?').run(primaryId, tenantId, duplicateId)
      // 22.12.2026 (QA Є1): правило автозакупівлі — теж лише вказівник «у кого брати» (живе тільки на касі). Навіть видалене
      // правило тримало злиття відмовою «прив'язані документи або прайси»; переводимо правила на основного.
      this.db.prepare('UPDATE auto_purchase_rules SET supplier_id=? WHERE tenant_id=? AND supplier_id=?').run(primaryId, tenantId, duplicateId)
      const history = prepareSupplierHistory(this.db, tenantId, duplicateId, primaryId)
      const writesBefore = Number((this.db.prepare('SELECT total_changes() n').get() as any).n)
      let plannedWrites = 3 + (history?.payload.invoices.length ?? 0)
        + (history?.payload.invoices.reduce((n,i)=>n+i.payments.length,0) ?? 0) + (history?.cash.length ?? 0)
        + (history?.catalog?.payload.items.length ?? 0) + (history?.catalog?.payload.imports.length ?? 0)
      const timestamp = nowIso()
      let verifyHistory: (() => void) | undefined
      let verifyCatalog: (() => void) | undefined
      if (history) {
        const cancelled = history.payload.invoices.filter(i => i.status === 'cancelled').map(i => this.getInvoice(i.id, tenantId))
        for (const invoice of cancelled) {
          const terminal = readSupplyTerminalReceipt(this.db, tenantId, invoice.id)
          if (terminal) {
            plannedWrites++
            assertSupplyTerminalRetry(terminal, 'cancelled', undefined, invoice)
            assertSupplyTerminalMovements(this.db, invoice.id, terminal)
          }
        }
        verifyHistory = applySupplierHistory(this.db, tenantId, duplicateId, primaryId, timestamp)
        verifyCatalog = history.catalog?.apply(timestamp)
        for (const invoice of history.payload.invoices.filter(i=>i.status==='deleted'))
          moveDeletedSupplierHistory(this.db,tenantId,invoice.id,duplicateId,primaryId,timestamp)
        for (const invoice of cancelled)
          advanceSupplyTerminalSupplier(this.db, tenantId, invoice, this.getInvoice(invoice.id, tenantId), timestamp)
      }
      const archived = this.db.prepare(`UPDATE suppliers SET deleted_at=?,is_active=0,dirty_at=?,updated_at=?
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL`).run(timestamp, timestamp, timestamp, duplicateId, tenantId)
      if (archived.changes !== 1) throw new Error('Не вдалося завершити об’єднання постачальників. Нічого не змінено.')
      const payload = history?.payload ?? { primary_supplier_id: primaryId, duplicate_supplier_id: duplicateId }
      const operationId = this.addOutbox(tenantId, 'supplier', primaryId, 'supplier.merged', payload, timestamp)
      const receiptKey = supplierMergeReceiptKey(tenantId, duplicateId)
      const receiptValue = JSON.stringify({ source: duplicateId, target: primaryId, result: primary,
        ...(history ? { history_payload: history.payload, previous_cash: history.cash,
          ...(history.catalog ? { catalog_supplier_change_offsets: history.catalog.offsets } : {}),
          invoice_supplier_change_offsets: Object.fromEntries(history.payload.invoices.map(i => [i.id, invoiceSupplierChangeCount(this.db,tenantId,i.id)])) } : {}) })
      const saved = this.db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES(?,?,?)')
        .run(receiptKey, receiptValue, timestamp)
      const storedReceipt = this.db.prepare('SELECT value_json,updated_at FROM app_meta WHERE key=?').get(receiptKey) as any
      const queued = this.db.prepare('SELECT * FROM sync_outbox WHERE operation_id=?').get(operationId) as any
      const source = this.db.prepare('SELECT * FROM suppliers WHERE id=? AND tenant_id=?').get(duplicateId, tenantId) as any
      if (saved.changes !== 1 || storedReceipt?.value_json !== receiptValue || storedReceipt?.updated_at !== timestamp
        || !queued || queued.tenant_id !== tenantId || queued.device_id !== this.db.deviceId
        || queued.aggregate_type !== 'supplier' || queued.aggregate_id !== primaryId || queued.operation_type !== 'supplier.merged'
        || queued.payload_json !== JSON.stringify(payload) || queued.status !== 'pending' || queued.created_at !== timestamp
        || source?.deleted_at !== timestamp || source?.is_active !== 0 || source?.dirty_at !== timestamp || source?.updated_at !== timestamp)
        throw new Error('Не вдалося завершити об’єднання постачальників. Нічого не змінено.')
      if (!isDeepStrictEqual({ ...source }, { ...originalSource, deleted_at: timestamp, is_active: 0, dirty_at: timestamp, updated_at: timestamp })
        || !isDeepStrictEqual(this.db.prepare('SELECT * FROM suppliers WHERE id=? AND tenant_id=?').get(primaryId, tenantId), originalTarget))
        throw new Error('Стан постачальників змінився під час об’єднання. Нічого не змінено.')
      verifyHistory?.()
      verifyCatalog?.()
      if (history?.catalog && Number((this.db.prepare('SELECT total_changes() n').get() as any).n) - writesBefore !== plannedWrites)
        throw new Error('Неочікувані зміни під час злиття прайсів. Усі зміни цієї спроби скасовано.')
      if (!readSupplierMergeReceipt(this.db, tenantId, duplicateId, primaryId, id => this.getInvoice(id, tenantId)))
        throw new Error('Не вдалося підтвердити об’єднання постачальників. Нічого не змінено.')
      return primary
    })
  }

  getSupplierDebts(tenantId = DEFAULT_TENANT_ID): any {
    const rows = this.db.prepare(`
      SELECT COALESCE(i.supplier_id,'none') AS supplier_id,
             COALESCE(s.name,'Без постачальника') AS supplier_name, s.phone AS supplier_phone,
             SUM(i.total) AS total, SUM(i.paid_amount) AS paid, COUNT(*) AS invoices
      FROM supply_invoices i
      LEFT JOIN suppliers s ON i.supplier_id = s.id AND i.tenant_id = s.tenant_id
      WHERE i.tenant_id = ? AND i.status = 'posted' AND i.deleted_at IS NULL
      GROUP BY i.supplier_id, s.name, s.phone
      HAVING SUM(i.total - i.paid_amount) <> 0
      ORDER BY SUM(i.total - i.paid_amount) DESC
    `).all(tenantId) as any[]
    const suppliers = rows.map((row) => ({
      ...row,
      total: Number(row.total),
      paid: Number(row.paid),
      balance: Number(row.total) - Number(row.paid),
      invoices: Number(row.invoices),
    }))
    return {
      suppliers,
      total_debt: suppliers.reduce((sum, row) => sum + Math.max(0, row.balance), 0),
      total_credit: suppliers.reduce((sum, row) => sum + Math.max(0, -row.balance), 0),
    }
  }
  listInvoices(filters: {
    tenant_id?: string
    search?: string
    exclude_ids?: string[]
    status?: string
    supplier_id?: string
    page?: number
    per_page?: number
  } = {}): { data: any[]; pagination: { page: number; per_page: number; total: number; total_pages: number } } {
    const tenantId = filters.tenant_id ?? DEFAULT_TENANT_ID
    const page = Math.max(1, Number(filters.page ?? 1))
    const perPage = Math.max(1, Math.min(100, Number(filters.per_page ?? 20)))
    const offset = (page - 1) * perPage
    const where = ['i.tenant_id = ?', 'i.deleted_at IS NULL']
    const params: any[] = [tenantId]
    if (filters.status) {
      where.push('i.status = ?')
      params.push(filters.status)
    }
    if (filters.supplier_id) {
      where.push('i.supplier_id = ?')
      params.push(filters.supplier_id)
    }
    if (filters.exclude_ids?.length) {
      where.push('i.id NOT IN (SELECT value FROM json_each(?))')
      params.push(JSON.stringify(filters.exclude_ids))
    }
    const search = (text(filters.search)?.slice(0, 200) || '').toLocaleLowerCase('uk-UA').trim()
    const tokens = search.split(/\s+/).filter(Boolean)
    const ranking: string[] = []
    let rank = ''
    if (tokens.length) {
      const productMatch = tokens.map(() => '(instr(forsage_lower(p.name), ?) > 0 OR instr(forsage_lower(p.sku), ?) > 0 OR instr(forsage_lower(p.barcode), ?) > 0)').join(' AND ')
      const number = search.replace(/^[ №#]+/, '')
      const numeric = /^\d+$/.test(number)
      const digits = "ltrim(trim(i.invoice_number),' №#')"
      const equivalent = numeric ? ` OR (${digits} NOT GLOB '*[^0-9]*' AND length(${digits})>0 AND ltrim(${digits},'0')=ltrim(?,'0'))` : ''
      where.push(`(instr(forsage_lower(i.invoice_number), ?) > 0 OR instr(forsage_lower(s.name), ?) > 0 ${equivalent} OR EXISTS (
        SELECT 1 FROM supply_invoice_items item JOIN products p ON p.id = item.product_id AND p.tenant_id = item.tenant_id
        WHERE item.invoice_id = i.id AND item.tenant_id = i.tenant_id AND item.deleted_at IS NULL AND ${productMatch}
      ))`)
      params.push(search, search, ...(numeric ? [number] : []), ...tokens.flatMap(token => [token, token, token]))
      rank = `CASE WHEN forsage_lower(trim(i.invoice_number))=? THEN 0 WHEN (0 ${equivalent}) THEN 1 ELSE 2 END, `
      ranking.push(search, ...(numeric ? [number] : []))
    }
    const whereSql = where.join(' AND ')
    const from = 'FROM supply_invoices i LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id WHERE ' + whereSql
    const totalRow = this.db.prepare('SELECT count(*) AS count ' + from).get(...params) as { count: number }
    const rows = this.db.prepare(`
      SELECT i.*, s.name AS supplier_name
      ${from}
      ORDER BY ${rank}i.created_at DESC, i.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, ...ranking, perPage, offset) as any[]
    return {
      data: rows.map((row) => this.mapInvoiceRow(row)),
      pagination: {
        page,
        per_page: perPage,
        total: Number(totalRow?.count ?? 0),
        total_pages: Math.ceil(Number(totalRow?.count ?? 0) / perPage),
      },
    }
  }

  getInvoice(id: string, tenantId = DEFAULT_TENANT_ID): any {
    const row = this.db.prepare(`
      SELECT i.*, s.name AS supplier_name
      FROM supply_invoices i
      LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
      WHERE i.id = ? AND i.tenant_id = ? AND i.deleted_at IS NULL
      LIMIT 1
    `).get(id, tenantId) as any | undefined
    if (!row) throw new Error('Накладну не знайдено')
    const invoice = this.mapInvoiceRow(row)
    invoice.items = this.listItems(id, tenantId)
    invoice.payments = this.listPayments(id, tenantId)
    if (invoice.status === 'cancelled') {
      const review = readSupplyTerminalReceipt(this.db, tenantId, id)?.price_review
      if (review?.length) invoice.price_review = review
    }
    invoice.edit_revision = documentRevision([
      invoice.id, invoice.supplier_id, invoice.invoice_number, invoice.status, invoice.notes,
      invoice.total, invoice.paid_amount, invoice.payment_method, invoice.updated_at,
      invoice.items.map((item: any) => [item.id, item.product_id, item.qty, item.purchase_price, item.total]).sort((a: any[], b: any[]) => String(a[0]).localeCompare(String(b[0]))),
      invoice.payments.map((payment: any) => [payment.id, payment.amount, payment.payment_method, payment.fund_source]).sort((a: any[], b: any[]) => String(a[0]).localeCompare(String(b[0]))),
    ])
    return invoice
  }

  previewInvoiceFromAiRows(input: { tenant_id?: string; operation_id?: string; rows: Array<Record<string, unknown>> }) {
    if (!Array.isArray(input?.rows) || !input.rows.length || input.rows.length > 2000) throw new Error('Перевірте таблицю товарів (до 2000 рядків).')
    return this.db.readSnapshot(() => {
      return previewAiInvoiceRows(this.db, input.tenant_id ?? DEFAULT_TENANT_ID, input.rows, input.operation_id)
    })
  }

  /**
   * Створює локальну чернетку приходу з розпізнаних AI-рядків.
   * Існуючі картки шукаються за штрихкодом, артикулом або точною назвою;
   * нові картки створюються без штрихкоду; папку вибираємо або створюємо з пропозиції AI.
   */
  createInvoiceFromAiRows(input: {
    operation_id?: string
    tenant_id?: string
    supplier_id?: string | null
    supplier_name?: string | null
    invoice_number?: string | null
    notes?: string | null
    user_id?: string | null
    rows: Array<Record<string, unknown>>
  }): {
    invoice: any
    matched: number
    created: number
    unresolved: Array<{ name: string; sku: string; needs_barcode: true; needs_category: boolean }>
    draft_items: Array<Record<string, unknown>>
  } {
    if (input.operation_id) return idempotentMutation(this.db, 'ai-invoice:' + (input.tenant_id ?? DEFAULT_TENANT_ID), input.operation_id, input,
      () => this.createInvoiceFromAiRows({ ...input, operation_id: undefined }),
      result => captureSupplyCreation(this.db, result.invoice.id, input.tenant_id ?? DEFAULT_TENANT_ID))
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    if (!Array.isArray(input.rows) || input.rows.length === 0 || input.rows.length > 2000) throw new Error('AI не повернув таблицю товарів (до 2000 рядків).')
    const catalog = new LocalCatalogRepository(this.db)
    const settings = catalog.getSettings()
    const normalize = (value: unknown) => String(value ?? '').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    const moneyUah = checkedAiSupplyPrice
    const categories = this.db.prepare(`
      SELECT id, name FROM categories
      WHERE tenant_id = ? AND deleted_at IS NULL
    `).all(tenantId) as Array<{ id: string; name: string }>
    const normalizedCategories = categories.map((category) => ({ ...category, normalized: normalize(category.name) }))
    const resolveCategoryId = (suggested: unknown, productName: string): string | null => {
      const wanted = normalize(suggested)
      if (wanted) {
        const exact = normalizedCategories.find((category) => category.normalized === wanted)
        if (exact) return exact.id
        const related = normalizedCategories
          .filter((category) => category.normalized.length >= 3 && (
            wanted.includes(category.normalized) || category.normalized.includes(wanted)
          ))
          .sort((a, b) => b.normalized.length - a.normalized.length)[0]
        if (related) return related.id
      }
      const normalizedName = normalize(productName)
      const byName = normalizedCategories
        .filter((category) => category.normalized.length >= 3 && (' ' + normalizedName + ' ').includes(' ' + category.normalized + ' '))
        .sort((a, b) => b.normalized.length - a.normalized.length)[0]
      if (byName) return byName.id
      const cleanName = String(suggested ?? '').trim().replace(/\s+/g, ' ')
      if (!wanted || cleanName.length > 120 || ['без папки', 'без категорії', 'без категории', 'невідомо', 'unknown', 'null'].includes(wanted)) return null
      const createdCategory = catalog.createCategory(cleanName, 0, tenantId)
      normalizedCategories.push({ ...createdCategory, normalized: wanted })
      return createdCategory.id
    }
    const retailFromGrid = (purchasePrice: number, categoryId: string | null): number => {
      if (purchasePrice <= 0) return 0
      const categoryMarkup = (Array.isArray(settings?.category_markups) ? settings.category_markups : [])
        .find((row: any) => row.category_id === categoryId)
      const rule = (Array.isArray(settings?.markup_rules) ? settings.markup_rules : [])
        .find((row: any) => purchasePrice >= Number(row.minPrice) && purchasePrice < Number(row.maxPrice))
      const markupPct = Number(categoryMarkup?.markup_pct ?? rule?.markupPct ?? 30)
      const retail = Math.round(purchasePrice * (1 + (Number.isFinite(markupPct) ? markupPct : 30) / 100))
      const rawStep = settings?.price_rounding_enabled === true ? Number(settings.price_rounding_step) : 100
      const step = Math.max(50, Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 100)
      const scaled = retail / step
      if (settings?.price_rounding_dir === 'up') return Math.ceil(scaled) * step
      if (settings?.price_rounding_dir === 'down') return Math.floor(scaled) * step
      return Math.round(scaled) * step
    }

    let supplierId = input.supplier_id ?? null
    if (!supplierId && input.supplier_name?.trim()) {
      const supplier = this.db.prepare(`
        SELECT id FROM suppliers
        WHERE tenant_id = ? AND deleted_at IS NULL AND lower(trim(name)) = lower(trim(?))
        LIMIT 1
      `).get(tenantId, input.supplier_name.trim()) as { id: string } | undefined
      supplierId = supplier?.id ?? null
    }
    let matched = 0
    let created = 0
    const unresolved: Array<{ name: string; sku: string; needs_barcode: true; needs_category: boolean }> = []
    const items: SupplyInvoiceItemInput[] = []
    const draftItems: Array<Record<string, unknown>> = []

    const invoice = this.db.transaction(() => catalog.withSkuLookupIndex(tenantId, () => {
      const matcher = new AiInvoiceMatcher(this.db, tenantId)
      const previews = matcher.previewRows(input.rows)
      const invalid = previews.findIndex(row => row.validation_errors?.length)
      if (invalid >= 0) throw new Error(`Рядок ${invalid + 1}: ${previews[invalid].validation_errors!.join(' ')}`)
      for (const raw of input.rows) {
        const recognizedName = String(raw.name ?? raw.title ?? raw.description ?? '').trim()
        if (!recognizedName) throw new Error(`Рядок ${items.length + 1}: відсутня назва товару. Перевірте розпізнавання.`)
        const recognizedSku = String(raw.sku ?? raw.article ?? raw.part_number ?? raw.oem_number ?? '').trim()
        const rowQty = checkedAiSupplyQuantity(raw.qty ?? raw.quantity ?? raw.qty_on_hand)
        const purchasePrice = moneyUah(raw.purchase_price_uah ?? raw.purchase_price ?? raw.cost_price)

        const review = matcher.resolve(raw)
        let product = review.product_id ? catalog.findById(review.product_id, tenantId) : null

        const rowUnit = checkedAiSupplyUnit(raw.unit, product ? (product.unit ?? 'шт') : undefined, `«${recognizedName}»`, product ? matcher.unitEquivalences.get(product.id) : undefined)
        const wasCreated = !product
        let categoryId = product?.category_id ?? resolveCategoryId(
          raw.category_name ?? raw.category ?? raw.folder_name ?? raw.folder,
          recognizedName,
        )
        const retailPrice = retailFromGrid(purchasePrice, categoryId)

        if (!product) {
          const productId = randomUUID()
          const productSku = recognizedSku || `AI-${productId.slice(0, 8).toUpperCase()}`
          const brandName = review.brand
          let brandId: string | null = null
          if (brandName) {
            const storedBrand = this.db.prepare(`
              SELECT id FROM brands
              WHERE tenant_id = ? AND deleted_at IS NULL AND lower(trim(name)) = lower(trim(?))
              LIMIT 1
            `).get(tenantId, brandName) as { id: string } | undefined
            brandId = storedBrand?.id ?? catalog.createBrand(brandName, null, tenantId).id
          }
          product = catalog.saveProduct({
            id: productId,
            tenant_id: tenantId,
            sku: productSku,
            name: review.name,
            notes: `Назва у джерелі: ${review.source_name}${brandName ? `\nБренд у джерелі: ${brandName}` : ''}`,
            barcode: null,
            purchase_price: purchasePrice,
            retail_price: retailPrice,
            qty_on_hand: 0,
            unit: rowUnit ?? 'шт',
            is_active: true,
            is_service: false,
            category_id: categoryId,
            brand_id: brandId,
          }, { restoreArchivedSku: false })
          created++
          matcher.add({ id: product.id, name: product.name, sku: product.sku, barcode: product.barcode ?? null, brand: brandName || null, unit: product.unit }, review.source_name)
          unresolved.push({ name: product.name, sku: productSku, needs_barcode: true, needs_category: !categoryId })
        } else {
          matched++
          categoryId = product.category_id ?? categoryId
        }

        if (String(raw.match_choice ?? '') === product.id) { rememberInvoiceProductName(this.db, tenantId, product.id, raw); rememberConfirmedSku(this.db, tenantId, product.id, raw) }
        items.push({ product_id: product.id, qty: rowQty, purchase_price: purchasePrice })
        draftItems.push({
          product_id: product.id,
          product_name: product.name,
          sku: product.sku,
          barcode: product.barcode ?? '',
          unit: product.unit ?? rowUnit ?? 'шт',
          qty: rowQty,
          purchase_price: purchasePrice,
          retail_price: retailFromGrid(purchasePrice, categoryId),
          category_id: categoryId,
          total: Math.round(rowQty * purchasePrice),
          storage_bin: product.storage_bin ?? null,
          photo_url: (product as any).photo_url ?? null,
          is_new: wasCreated,
        })
      }
      if (items.length === 0) throw new Error('AI не знайшов позицій у накладній')
      return this.createInvoice({
        tenant_id: tenantId,
        supplier_id: supplierId,
        invoice_number: input.invoice_number ?? null,
        notes: input.notes ?? 'Створено з фото накладної через AI. Перевірте нові товари та проскануйте їх штрихкоди.',
        user_id: input.user_id ?? null,
        items,
      })
    }))
    return { invoice, matched, created, unresolved, draft_items: draftItems }
  }
  createInvoice(input: CreateSupplyInvoiceInput): any {
    return this.db.transaction(() => this.createInvoiceInTransaction(input))
  }

  private createInvoiceInTransaction(input: CreateSupplyInvoiceInput): any {
    if (input.operation_id) return idempotentMutation(this.db, 'supply-create:' + (input.tenant_id ?? DEFAULT_TENANT_ID), input.operation_id, input,
      () => this.createInvoice({ ...input, operation_id: undefined }),
      result => captureSupplyCreation(this.db, result.id, input.tenant_id ?? DEFAULT_TENANT_ID))
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new Error('Додайте хоча б один товар у накладну')
    }
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const timestamp = nowIso()
    const invoiceId = input.id ?? randomUUID()
    if (readSupplyTerminalReceipt(this.db, tenantId, invoiceId)) throw new Error('Цей документ уже завершено. Створіть нову накладну.')

    const normalizedItems = input.items.map((item) => {
      const product = this.findProduct(item.product_id, tenantId)
      if (!product) throw new Error('Товар у накладній не знайдено в локальній базі')
      return normalizeSupplyItem({
        id: item.id ?? randomUUID(),
        product_id: item.product_id,
        qty: item.qty,
        purchase_price: item.purchase_price,
        total: item.total,
      })
    })
    const total = checkedMoney(
      normalizedItems.reduce((sum, item) => sum + item.total, 0),
      'Сума накладної',
    )
    const paidAmount = checkedMoney(input.paid_amount ?? 0, 'Сума оплати')
    if (paidAmount > total) throw new Error('Сума оплати перевищує суму накладної')
    const paymentMethod = paidAmount > 0 ? (input.payment_method ?? 'cash') : null
    const fundSource = input.fund_source ?? (paymentMethod === 'cash' ? 'cashbox' : 'bank_account')
    const userId = input.user_id ?? null
    let initialPaymentId: string | null = null
    let verifyInitialPayment: (() => void) | null = null

    this.db.transaction(() => {
      if (paidAmount || input.supplier_id) this.checkInvoiceSupplier(input.supplier_id ?? null, tenantId)
      const inserted = this.db.prepare(`
        INSERT INTO supply_invoices (
          id, tenant_id, supplier_id, invoice_number, status, total, paid_amount,
          payment_method, notes, dirty_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoiceId,
        tenantId,
        input.supplier_id ?? null,
        text(input.invoice_number),
        total,
        paidAmount,
        paymentMethod,
        input.notes ?? null,
        timestamp,
        timestamp,
        timestamp,
      )
      if (inserted.changes !== 1) throw supplyCreationConflict()
      for (const item of normalizedItems) {
        this.insertItem(invoiceId, tenantId, item, timestamp)
      }
      if (paidAmount > 0 && paymentMethod) {
        initialPaymentId = randomUUID()
        verifyInitialPayment = this.insertPayment(invoiceId, tenantId, {
          amount: paidAmount,
          payment_method: paymentMethod,
          fund_source: fundSource,
          shift_id: input.shift_id ?? null,
          note: 'Оплата під час створення накладної',
          user_id: userId,
          payment_id: initialPaymentId,
        }, input.supplier_id ?? null, timestamp)
      }
      const payload = {
        id: invoiceId,
        supplier_id: input.supplier_id ?? null,
        invoice_number: text(input.invoice_number),
        notes: input.notes ?? null,
        paid_amount: paidAmount,
        payment_id: initialPaymentId,
        payment_method: paymentMethod,
        fund_source: fundSource,
        shift_id: input.shift_id ?? null,
        items: normalizedItems.map(item => ({ ...item, created_at: timestamp })),
        total,
        user_id: userId,
        created_at: timestamp,
      }
      const operationId = this.addOutbox(tenantId, 'supply_invoice', invoiceId, 'supplier_invoice.created', payload, timestamp)
      verifyInitialPayment?.()
      verifyCreatedSupply(this.db, {
        header: {
          id: invoiceId, tenant_id: tenantId, supplier_id: input.supplier_id ?? null,
          invoice_number: text(input.invoice_number), status: 'draft', total, paid_amount: paidAmount,
          payment_method: paymentMethod, notes: input.notes ?? null, posted_by: null, posted_at: null,
          remote_updated_at: null, dirty_at: timestamp, created_at: timestamp, updated_at: timestamp, deleted_at: null,
        },
        lines: normalizedItems.map(item => ({
          ...item, tenant_id: tenantId, invoice_id: invoiceId, remote_updated_at: null,
          dirty_at: timestamp, created_at: timestamp, updated_at: timestamp, deleted_at: null,
        })),
        paymentId: initialPaymentId, operationId, payload,
      })
    })
    return this.getInvoice(invoiceId, tenantId)
  }

  updateInvoice(id: string, input: UpdateSupplyInvoiceInput): any {
    return this.db.transaction(() => this.updateInvoiceInTransaction(id, input))
  }

  private updateInvoiceInTransaction(id: string, input: UpdateSupplyInvoiceInput): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const invoice = this.getInvoice(id, tenantId)
    assertDocumentRevision(invoice.edit_revision, input.expected_revision, 'Накладна')
    if (invoice.status !== 'draft') {
      throw new Error('Проведену накладну не можна редагувати напряму. Натисніть «Редагувати» в проведеній накладній — програма скасує її і відкриє копію для правок.')
    }
    const timestamp = nowIso()
    const normalizedItems = input.items === undefined ? null : input.items.map((item) => {
      const product = this.findProduct(item.product_id, tenantId)
      if (!product) throw new Error('Товар у накладній не знайдено в локальній базі')
      return normalizeSupplyItem({
        id: item.id ?? randomUUID(), product_id: item.product_id,
        qty: item.qty, purchase_price: item.purchase_price, total: item.total,
      })
    })
    if (normalizedItems && normalizedItems.length === 0) throw new Error('Додайте хоча б один товар у накладну')
    const total = checkedMoney(normalizedItems
      ? normalizedItems.reduce((sum, item) => sum + item.total, 0) : Number(invoice.total ?? 0), 'Сума накладної')
    const supplierId = input.supplier_id !== undefined ? input.supplier_id : invoice.supplier_id ?? null
    if (supplierId && supplierId !== invoice.supplier_id) this.getSupplier(supplierId, tenantId)
    if (total < Number(invoice.paid_amount ?? 0)) throw new Error('Сума накладної менша за вже внесену оплату. Спочатку звірте оплату.')
    if (Number(invoice.paid_amount ?? 0) > 0 && supplierId !== (invoice.supplier_id ?? null))
      throw new Error('Не можна змінити постачальника накладної з оплатою. Спочатку звірте оплату.')
    const invoiceNumber = input.invoice_number !== undefined ? text(input.invoice_number) : invoice.invoice_number ?? null
    const notes = input.notes !== undefined ? input.notes ?? null : invoice.notes ?? null
    const productIds = [...new Set<string>([...invoice.items.map((row: any) => row.product_id),
      ...(normalizedItems ?? []).map(row => row.product_id)])]
    const before = readSupplyWriteState(this.db, id, tenantId, productIds)
    assertCleanDraft(before, productIds)
    if (before.lines.length !== invoice.items.length) throw supplyWriteConflict()

    const updated = this.db.prepare(`
      UPDATE supply_invoices
      SET supplier_id = ?, invoice_number = ?, notes = ?, total = ?, dirty_at = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ?
    `).run(supplierId, invoiceNumber, notes, total, timestamp, timestamp, id, tenantId)
    if (updated.changes !== 1) throw supplyWriteConflict()
    if (normalizedItems) {
      const removed = this.db.prepare('DELETE FROM supply_invoice_items WHERE invoice_id = ? AND tenant_id = ?').run(id, tenantId)
      if (removed.changes !== before.lines.length) throw supplyWriteConflict()
      for (const item of normalizedItems) this.insertItem(id, tenantId, item, timestamp)
    }
    let verifySupplierChange: (() => void) | undefined
    if (supplierId !== invoice.supplier_id)
      verifySupplierChange = recordInvoiceSupplierChange(this.db, tenantId, invoice, this.getInvoice(id, tenantId), timestamp)
    const payload = {
      id, supplier_id: supplierId, invoice_number: invoiceNumber, notes, total,
      items: normalizedItems ? normalizedItems.map(item => ({...item, created_at: timestamp})) : invoiceCopySnapshot(invoice).items,
      previous_invoice: invoiceCopySnapshot(invoice), created_at: timestamp,
    }
    const expected = {
      ...before,
      header: {...before.header, supplier_id: supplierId, invoice_number: invoiceNumber, notes, total, dirty_at: timestamp, updated_at: timestamp},
      lines: normalizedItems ? normalizedItems.map(item => ({
        ...item, tenant_id: tenantId, invoice_id: id, remote_updated_at: null,
        dirty_at: timestamp, created_at: timestamp, updated_at: timestamp, deleted_at: null,
      })).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : before.lines,
      supplierChanges: verifySupplierChange
        ? this.db.prepare('SELECT * FROM app_meta WHERE key=?').get('invoice-supplier-changes:' + tenantId + ':' + id) : before.supplierChanges,
    }
    const operationId = this.addOutbox(tenantId, 'supply_invoice', id, 'supplier_invoice.updated', payload, timestamp)
    verifySupplierChange?.()
    verifySupplyWrite(this.db, expected, {operationId, type: 'supplier_invoice.updated', payload, timestamp}, productIds)
    return this.getInvoice(id, tenantId)
  }

  postInvoice(id: string, input: { tenant_id?: string; user_id?: string | null; expected_revision?: string; repeat_confirmation?: string } = {}, source?: unknown, pricesBeforeReceiving?: ReadonlyMap<string, CardPrices>): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const timestamp = nowIso()
    this.db.transaction(() => {
      const invoice = this.getInvoice(id, tenantId)
      assertDocumentRevision(invoice.edit_revision, input.expected_revision, 'Накладна')
      if (invoice.status !== 'draft') throw new Error('Накладну вже проведено або скасовано')
      this.checkInvoiceSupplier(invoice.supplier_id, tenantId)
      const items = this.db.prepare(`
        SELECT ii.id, ii.product_id, ii.qty, ii.purchase_price, ii.total,
               p.id AS product_exists, p.name AS product_name, p.deleted_at AS product_deleted_at
        FROM supply_invoice_items ii
        LEFT JOIN products p ON p.id = ii.product_id AND p.tenant_id = ii.tenant_id
        WHERE ii.invoice_id = ? AND ii.tenant_id = ? AND ii.deleted_at IS NULL
        ORDER BY ii.created_at ASC, ii.rowid ASC
      `).all(id, tenantId) as any[]
      if (items.length === 0) throw new Error('Додайте хоча б один товар у накладну')
      const missing = items.find(item => !item.product_exists || item.product_deleted_at)
      if (missing) throw new Error(`Неможливо провести накладну: товар ${missing.product_name || missing.product_id} відсутній або видалений`)
      for (const item of items) Object.assign(item, normalizeSupplyItem(item))
      const total = checkedMoney(items.reduce((sum, item) => sum + Number(item.total), 0), 'Сума накладної')
      if (Number(invoice.paid_amount ?? 0) > total) throw new Error('Сума накладної менша за вже внесену оплату. Спочатку звірте оплату.')
      const productIds = [...new Set<string>(items.map(row => row.product_id))]
      const before = readSupplyWriteState(this.db, id, tenantId, productIds)
      assertCleanDraft(before, productIds)
      if (before.lines.length !== items.length) throw supplyWriteConflict()
      reviewReceiving(this.db, tenantId, { ...invoice, total }, items, input.repeat_confirmation, source)
      const products = new Map<string, any>(before.products.map(row => [row.id, row]))
      const movements: any[] = []
      const retailSettings = readRetailSettings(this.db)

      for (const item of items) {
        const product = products.get(item.product_id)
        const newQty = addStockQuantity(Number(product.qty_on_hand), item.qty)
        // 05.12.2026: закупка стала вищою за ціну продажу — ціна піднімається за сіткою (supply/retailAfterPurchaseRise.ts).
        const retail = raisedRetailPrice({ retail: Number(product.retail_price), purchase: item.purchase_price, categoryId: product.category_id ?? null }, retailSettings)
          ?? product.retail_price
        const changed = this.db.prepare(`
          UPDATE products SET qty_on_hand = ?, purchase_price = ?, retail_price = ?, dirty_at = ?, updated_at = ?
          WHERE id = ? AND tenant_id = ?
        `).run(newQty, item.purchase_price, retail, timestamp, timestamp, item.product_id, tenantId)
        if (changed.changes !== 1) throw supplyWriteConflict()
        products.set(item.product_id, {...product, qty_on_hand: newQty, purchase_price: item.purchase_price, retail_price: retail, dirty_at: timestamp, updated_at: timestamp})
        const movement = {
          id: randomUUID(), tenant_id: tenantId, product_id: item.product_id,
          source_type: 'supply_invoice', source_id: id, qty_delta: item.qty, qty_after: newQty,
          unit_cost: item.purchase_price, notes: `Прихідна накладна ${invoice.invoice_number ?? id}`,
          remote_updated_at: null, dirty_at: timestamp, created_at: timestamp, updated_at: timestamp, deleted_at: null,
        }
        const inserted = this.db.prepare(`
          INSERT INTO inventory_movements (
            id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
            unit_cost, notes, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, 'supply_invoice', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(movement.id, tenantId, item.product_id, id, item.qty, newQty,
          item.purchase_price, movement.notes, timestamp, timestamp, timestamp)
        if (inserted.changes !== 1) throw supplyWriteConflict()
        movements.push(movement)
      }
      const updated = this.db.prepare(`
        UPDATE supply_invoices SET status = 'posted', total = ?, posted_by = ?, posted_at = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(total, input.user_id ?? null, timestamp, timestamp, timestamp, id, tenantId)
      if (updated.changes !== 1) throw supplyWriteConflict()
      const payload = {
        id, user_id: input.user_id ?? null,
        items: items.map(item => ({product_id: item.product_id, qty: item.qty, purchase_price: item.purchase_price})),
        invoice_snapshot: invoiceCopySnapshot(invoice), created_at: timestamp,
      }
      const operationId = this.addOutbox(tenantId, 'supply_invoice', id, 'supplier_invoice.posted', payload, timestamp)
      // Posting changes the card's current purchase price as well as stock.
      // The document mirror deliberately does not replay catalog mutations.
      // Queue one full card per product after all repeated invoice rows, in
      // this same transaction, so cancellation/retry cannot duplicate stock.
      const productCopies = productIds.map(productId => queueProductCatalogSnapshot(this.db, productId, tenantId, timestamp))
      rememberSupplyPrices(this.db, tenantId, id, before.products, products, timestamp, pricesBeforeReceiving)
      verifySupplyWrite(this.db, {
        ...before,
        productQueue: [...before.productQueue, ...productCopies],
        header: {...before.header, status: 'posted', total, posted_by: input.user_id ?? null, posted_at: timestamp, dirty_at: timestamp, updated_at: timestamp},
        products: before.products.map(row => products.get(row.id)),
        movements: movements.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      }, {operationId, type: 'supplier_invoice.posted', payload, timestamp}, productIds)
    })
    return this.getInvoice(id, tenantId)
  }
  payInvoice(id: string, input: PaymentInput): any {
    return this.db.transaction(() => this.payInvoiceInTransaction(id, input))
  }

  private payInvoiceInTransaction(id: string, input: PaymentInput): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    if (input.payment_id) {
      const existing = this.db.prepare('SELECT * FROM supplier_payments WHERE id = ?').get(input.payment_id) as any
      if (existing) {
        if (existing.tenant_id !== tenantId || existing.invoice_id !== id || existing.deleted_at
          || existing.amount !== checkedMoney(input.amount, 'Сума оплати')
          || existing.payment_method !== input.payment_method || existing.fund_source !== input.fund_source
          || (existing.shift_id ?? null) !== (input.shift_id ?? null)
          || (existing.note ?? null) !== (input.note ?? null)
          || (existing.created_by ?? null) !== (input.user_id ?? null)) {
          throw new Error('Ідентифікатор оплати вже використано іншою операцією')
        }
        readSupplierPaymentState(this.db,id,tenantId)
        verifySupplierPaymentCash(this.db,tenantId,existing)
        return this.getInvoice(id, tenantId)
      }
    }
    const before = readSupplierPaymentState(this.db,id,tenantId)
    const invoice = this.getInvoice(id, tenantId)
    assertDocumentRevision(invoice.edit_revision, input.expected_revision, 'Накладна')
    if (invoice.status === 'cancelled') throw new Error('Не можна оплатити скасовану накладну')
    this.checkInvoiceSupplier(invoice.supplier_id, tenantId)
    const remaining = Number(invoice.total ?? 0) - Number(invoice.paid_amount ?? 0)
    const amount = checkedMoney(input.amount, 'Сума оплати')
    if (amount <= 0) throw new Error('Сума оплати має бути більше нуля')
    if (amount > remaining) throw new Error('Сума перевищує борг за накладною')
    const timestamp = nowIso()
    const paymentId = input.payment_id ?? randomUUID()
    this.db.transaction(() => {
      const verifyPayment = this.insertPayment(id, tenantId, { ...input, payment_id: paymentId }, invoice.supplier_id ?? null, timestamp)
      const updated = this.db.prepare(`
        UPDATE supply_invoices
        SET paid_amount = paid_amount + ?, payment_method = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(amount, input.payment_method, timestamp, timestamp, id, tenantId)
      if (updated.changes !== 1) throw supplierPaymentConflict()
      const payload = {
        id,
        payment_id: paymentId,
        supplier_id: invoice.supplier_id ?? null,
        created_at: timestamp,
        amount,
        payment_method: input.payment_method,
        fund_source: input.fund_source,
        shift_id: input.shift_id ?? null,
        note: input.note ?? null,
        user_id: input.user_id ?? null,
      }
      const operationId = this.addOutbox(tenantId, 'supply_invoice', id, 'supplier_invoice.payment_added', payload, timestamp)
      const queued = this.db.prepare('SELECT * FROM sync_outbox WHERE operation_id=?').get(operationId) as any
      if (!queued || queued.tenant_id !== tenantId || queued.device_id !== this.db.deviceId
        || queued.aggregate_type !== 'supply_invoice' || queued.aggregate_id !== id || queued.operation_type !== 'supplier_invoice.payment_added'
        || queued.status !== 'pending' || queued.created_at !== timestamp || queued.payload_json !== JSON.stringify(payload)) throw supplierPaymentConflict()
      verifyPayment()
      verifySupplierPaymentState(before,readSupplierPaymentState(this.db,id,tenantId),paymentId,amount,input.payment_method,timestamp)
    })
    return this.getInvoice(id, tenantId)
  }

  cancelInvoice(id: string, tenantId = DEFAULT_TENANT_ID, expectedRevision?: string): any {
    const timestamp = nowIso()
    this.db.transaction(() => {
      const invoice = this.getInvoice(id, tenantId)
      const receipt = readSupplyTerminalReceipt(this.db, tenantId, id)
      assertUnpaidSupplyTerminal(this.db, tenantId, invoice)
      if (receipt) {
        assertSupplyTerminalRetry(receipt, 'cancelled', expectedRevision, invoice)
        assertSupplyTerminalMovements(this.db, id, receipt)
        return
      }
      assertDocumentRevision(invoice.edit_revision, expectedRevision, 'Накладна')
      if (invoice.status === 'cancelled') return // Legacy cancellation: only the current revision may be acknowledged.
      if (!['draft', 'posted'].includes(invoice.status)) throw new Error('Некоректний стан накладної')
      const before = readSupplyWriteState(this.db, id, tenantId)
      const productIds = [...new Set<string>(before.lines.map(row => row.product_id))]
      if (invoice.status === 'draft') assertCleanDraft(before, productIds)
      else assertPostedSupplyMovements(before)
      const products = new Map<string, any>(before.products.map(row => [row.id, row]))
      const reversals: any[] = []
      const productCopies: ReturnType<typeof queueProductCatalogSnapshot>[] = []
      let priceReview: string[] = []
      const payload = { id, created_at: timestamp, previous_invoice: invoiceCopySnapshot(invoice),
        previous_status: invoice.status, posted_by: invoice.posted_by, posted_at: invoice.posted_at }
      const items = this.db.prepare(`
        SELECT ii.product_id, ii.qty, ii.purchase_price,
               p.id AS product_exists, p.name AS product_name, p.deleted_at AS product_deleted_at
        FROM supply_invoice_items ii
        LEFT JOIN products p ON p.id = ii.product_id AND p.tenant_id = ii.tenant_id
        WHERE ii.invoice_id = ? AND ii.tenant_id = ? AND ii.deleted_at IS NULL
        ORDER BY ii.created_at ASC, ii.rowid ASC
      `).all(id, tenantId) as any[]
      if (invoice.status === 'posted') {
        const requiredByProduct = new Map<string, number>()
        for (const item of items) {
          if (!item.product_exists || item.product_deleted_at) {
            throw new Error(`Неможливо скасувати накладну: товар ${item.product_name || item.product_id} відсутній або видалений`)
          }
          item.qty = stockQuantity(item.qty)
          if (item.qty <= 0) throw new Error('Некоректна кількість у накладній. Скасування зупинено.')
          requiredByProduct.set(item.product_id, addStockQuantity(requiredByProduct.get(item.product_id) ?? 0, item.qty))
        }
        for (const [productId, requiredQty] of requiredByProduct) {
          const product = products.get(productId)
          if (!product || stockQuantity(Number(product.qty_on_hand)) < requiredQty) {
            throw new Error('Неможливо скасувати накладну: частину товару вже продано або списано')
          }
          const holders = reserveHolders(this.db, tenantId, productId)
          const reserved = holders.reduce((sum, h) => addStockQuantity(sum, h.qty), 0)
          const free = subtractStockQuantity(Number(product.qty_on_hand), reserved)
          if (requiredQty > free) {
            const orders = holders.filter(h => h.order_number).map(h => '№' + h.order_number)
            const linked = orders.length ? ' Замовлення ' + orders.slice(0, 5).join(', ') + (orders.length > 5 ? '…' : '.') : ''
            throw new Error(`Накладну не скасовано. «${product.name}»: вільно ${Math.max(0, free)}, потрібно ${requiredQty}, у резерві ${reserved}.${linked} Перевірте резерви товару.`)
          }
        }
        const rollback = supplyPriceRollback(this.db, tenantId, id, before.products)
        priceReview = rollback.review
        for (const item of items) {
          const product = products.get(item.product_id)
          const newQty = subtractStockQuantity(Number(product.qty_on_hand), item.qty)
          const changed = this.db.prepare(`
            UPDATE products SET qty_on_hand = ?, dirty_at = ?, updated_at = ?
            WHERE id = ? AND tenant_id = ?
          `).run(newQty, timestamp, timestamp, item.product_id, tenantId)
          if (changed.changes !== 1) throw supplyWriteConflict()
          products.set(item.product_id, {...product, qty_on_hand: newQty, dirty_at: timestamp, updated_at: timestamp})
          const movement = {
            id: randomUUID(), tenant_id: tenantId, product_id: item.product_id,
            source_type: 'supply_invoice_cancel', source_id: id, qty_delta: -item.qty, qty_after: newQty,
            unit_cost: item.purchase_price, notes: `Скасування приходної накладної ${invoice.invoice_number ?? id}`,
            remote_updated_at: null, dirty_at: timestamp, created_at: timestamp, updated_at: timestamp, deleted_at: null,
          }
          const inserted = this.db.prepare(`
            INSERT INTO inventory_movements (
              id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
              unit_cost, notes, dirty_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'supply_invoice_cancel', ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(movement.id, tenantId, item.product_id, id, movement.qty_delta, newQty,
            item.purchase_price, movement.notes, timestamp, timestamp, timestamp)
          if (inserted.changes !== 1) throw supplyWriteConflict()
          reversals.push(movement)
        }
        for (const [productId, restored] of rollback.restore) {
          const changed = this.db.prepare(`
            UPDATE products SET purchase_price=?, retail_price=? WHERE id=? AND tenant_id=? AND deleted_at IS NULL
          `).run(restored.purchase_price, restored.retail_price, productId, tenantId)
          if (changed.changes !== 1) throw supplyWriteConflict()
          products.set(productId, { ...products.get(productId), ...restored })
          productCopies.push(queueProductCatalogSnapshot(this.db, productId, tenantId, timestamp))
        }
      }
      const changed = this.db.prepare(`
        UPDATE supply_invoices SET status = 'cancelled', dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(timestamp, timestamp, id, tenantId)
      if (changed.changes !== 1) throw supplyWriteConflict()
      const expected = {
        ...before,
        productQueue: [...before.productQueue, ...productCopies],
        header: {...before.header, status: 'cancelled', dirty_at: timestamp, updated_at: timestamp},
        products: before.products.map(row => products.get(row.id)),
        movements: [...before.movements, ...reversals].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      }
      const operationId = this.addOutbox(tenantId, 'supply_invoice', id, 'supplier_invoice.cancelled', payload, timestamp)
      saveSupplyTerminalReceipt(this.db, tenantId, id, { kind: 'cancelled', before_revision: invoice.edit_revision,
        ...(priceReview.length ? { price_review: priceReview } : {}),
        after_fingerprint: supplyTerminalFingerprint(this.getInvoice(id, tenantId)),
        movement_fingerprint: supplyMovementFingerprint(expected.movements), payload }, timestamp)
      verifySupplyWrite(this.db, expected, {operationId, type: 'supplier_invoice.cancelled', payload, timestamp}, productIds)
    })
    return this.getInvoice(id, tenantId)
  }
  deleteInvoice(id: string, tenantId = DEFAULT_TENANT_ID, expectedRevision?: string): void {
    return this.db.transaction(() => this.deleteInvoiceInTransaction(id, tenantId, expectedRevision))
  }

  private deleteInvoiceInTransaction(id: string, tenantId: string, expectedRevision?: string): void {
    const receipt = readSupplyTerminalReceipt(this.db, tenantId, id)
    const exists = this.db.prepare('SELECT id FROM supply_invoices WHERE id = ?').get(id)
    if (receipt) {
      if (exists) throw new Error('Видалену накладну було змінено. Потрібна звірка документа.')
      assertSupplyTerminalRetry(receipt, 'deleted', expectedRevision)
      assertDeletedSupplyAbsent(this.db, id)
      return
    }
    const invoice = this.getInvoice(id, tenantId)
    assertDocumentRevision(invoice.edit_revision, expectedRevision, 'Накладна')
    if (invoice.status !== 'draft') {
      throw new Error('Видалити можна лише неоплачену чернетку накладної. Проведені, скасовані та оплачені документи залишаються в історії.')
    }
    assertUnpaidSupplyTerminal(this.db, tenantId, invoice)
    const before = readSupplyWriteState(this.db, id, tenantId)
    const productIds = [...new Set<string>(before.lines.map(row => row.product_id))]
    assertCleanDraft(before, productIds)
    const timestamp = nowIso()
    const payload = { id, created_at: timestamp, previous_invoice: invoiceCopySnapshot(invoice),
      previous_status: invoice.status, posted_by: invoice.posted_by, posted_at: invoice.posted_at }
    const removed = this.db.prepare('DELETE FROM supply_invoice_items WHERE invoice_id = ? AND tenant_id = ?').run(id, tenantId)
    if (removed.changes !== before.lines.length) throw supplyWriteConflict()
    const deleted = this.db.prepare('DELETE FROM supply_invoices WHERE id = ? AND tenant_id = ?').run(id, tenantId)
    if (deleted.changes !== 1) throw supplyWriteConflict()
    const operationId = this.addOutbox(tenantId, 'supply_invoice', id, 'supplier_invoice.deleted', payload, timestamp)
    saveSupplyTerminalReceipt(this.db, tenantId, id, { kind: 'deleted', before_revision: invoice.edit_revision,
      after_fingerprint: null, payload }, timestamp)
    verifyDeletedSupplyWrite(this.db, before, {operationId, type: 'supplier_invoice.deleted', payload, timestamp}, productIds)
  }

  private mapInvoiceRow(row: any): any {
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      supplier_id: row.supplier_id ?? null,
      invoice_number: row.invoice_number ?? null,
      status: row.status,
      total: Number(row.total ?? 0),
      paid_amount: Number(row.paid_amount ?? 0),
      payment_method: row.payment_method ?? null,
      notes: row.notes ?? null,
      posted_by: row.posted_by ?? null,
      posted_at: row.posted_at ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      supplier: row.supplier_id ? { id: row.supplier_id, name: row.supplier_name ?? 'Постачальник' } : null,
    }
  }

  private listItems(invoiceId: string, tenantId: string): any[] {
    const rows = this.db.prepare(`
      SELECT ii.*, p.sku, p.name, p.unit, p.retail_price, p.barcode, p.storage_bin, p.category_id, p.photo_url
      FROM supply_invoice_items ii
      JOIN products p ON p.id = ii.product_id
      WHERE ii.invoice_id = ? AND ii.tenant_id = ? AND ii.deleted_at IS NULL
      ORDER BY ii.created_at ASC
    `).all(invoiceId, tenantId) as any[]
    return rows.map((row) => ({
      id: row.id,
      invoice_id: row.invoice_id,
      product_id: row.product_id,
      qty: Number(row.qty ?? 0),
      purchase_price: Number(row.purchase_price ?? 0),
      total: Number(row.total ?? 0),
      created_at: row.created_at,
      product: {
        id: row.product_id,
        sku: row.sku,
        name: row.name,
        unit: row.unit,
        purchase_price: row.purchase_price,
        retail_price: row.retail_price,
        barcode: row.barcode,
        storage_bin: row.storage_bin,
        category_id: row.category_id,
        photo_url: row.photo_url,
      },
    }))
  }

  private listPayments(invoiceId: string, tenantId: string): any[] {
    return this.db.prepare(`
      SELECT *
      FROM supplier_payments
      WHERE invoice_id = ? AND tenant_id = ? AND deleted_at IS NULL
      ORDER BY created_at DESC
    `).all(invoiceId, tenantId) as any[]
  }

  private insertItem(invoiceId: string, tenantId: string, item: Required<SupplyInvoiceItemInput>, timestamp: string): void {
    this.db.prepare(`
      INSERT INTO supply_invoice_items (
        id, tenant_id, invoice_id, product_id, qty, purchase_price, total,
        dirty_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(item.id, tenantId, invoiceId, item.product_id, item.qty, item.purchase_price, item.total, timestamp, timestamp, timestamp)
  }

  private getCashboxAvailable(tenantId: string, shiftId: string | null | undefined): number {
    return readOpenCashBalance(this.db, tenantId, shiftId)
  }

  private ensureCashboxPaymentAllowed(tenantId: string, input: PaymentInput, amount: number): void {
    if (input.fund_source !== 'cashbox' || amount <= 0) return
    if (input.payment_method !== 'cash') throw new Error('Оплата з каси можлива лише готівкою. Для картки або переказу виберіть відповідне джерело коштів.')
    const available = this.getCashboxAvailable(tenantId, input.shift_id)
    if (available < amount) {
      throw new Error(`У касі недостатньо грошей. Доступно ${(available / 100).toFixed(2)} грн, потрібно ${(amount / 100).toFixed(2)} грн. Оплатіть частину власними коштами.`)
    }
  }

  private insertPayment(invoiceId: string, tenantId: string, input: PaymentInput & { payment_id?: string }, supplierId: string | null, timestamp: string): () => void {
    const paymentId = input.payment_id ?? randomUUID()
    const amount = checkedMoney(input.amount, 'Сума оплати')
    if (amount <= 0 || !['cash','card','transfer'].includes(input.payment_method)
      || !['cashbox','owner_funds','bank_account','business_card'].includes(input.fund_source)) throw supplierPaymentConflict()
    this.ensureCashboxPaymentAllowed(tenantId, input, amount)
    const payment = {
      id: paymentId, tenant_id: tenantId, invoice_id: invoiceId, supplier_id: supplierId,
      amount, payment_method: input.payment_method, fund_source: input.fund_source,
      shift_id: input.shift_id ?? null, note: input.note ?? null, created_by: input.user_id ?? null,
      dirty_at: timestamp, created_at: timestamp, updated_at: timestamp, deleted_at: null, remote_updated_at: null,
    }
    const inserted = this.db.prepare(`
      INSERT INTO supplier_payments (
        id, tenant_id, invoice_id, supplier_id, amount, payment_method, fund_source,
        shift_id, note, created_by, dirty_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(paymentId,tenantId,invoiceId,supplierId,amount,input.payment_method,input.fund_source,
      payment.shift_id,payment.note,payment.created_by,timestamp,timestamp,timestamp)
    if (inserted.changes !== 1) throw supplierPaymentConflict()
    let cash: Record<string, unknown> | null = null
    if (input.fund_source === 'cashbox') {
      const cashId = randomUUID()
      cash = {
        id: cashId, tenant_id: tenantId, shift_id: input.shift_id ?? null, user_id: input.user_id ?? null,
        type: 'supplier_payment', source: 'cashbox', amount, supplier_id: supplierId,
        notes: input.note ?? 'Оплата постачальнику', dirty_at: timestamp, created_at: timestamp, updated_at: timestamp,
        deleted_at: null, remote_updated_at: null, sale_id: null, employee_id: null,
      }
      const insertedCash = this.db.prepare(`
        INSERT INTO cash_operations (
          id, tenant_id, shift_id, user_id, type, source, amount, supplier_id,
          notes, dirty_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'supplier_payment', 'cashbox', ?, ?, ?, ?, ?, ?)
      `).run(cashId,tenantId,payment.shift_id,payment.created_by,amount,supplierId,cash.notes as string,timestamp,timestamp,timestamp)
      if (insertedCash.changes !== 1) throw supplierPaymentConflict()
    }
    const verify = () => verifySupplierPaymentRows(this.db,payment,cash)
    verify()
    return verify
  }

  private findProduct(productId: string, tenantId: string): { id: string; qty_on_hand: number } | null {
    const row = this.db.prepare(`
      SELECT id, qty_on_hand
      FROM products
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
      LIMIT 1
    `).get(productId, tenantId) as { id: string; qty_on_hand: number } | undefined
    return row ?? null
  }

  private addOutbox(
    tenantId: string,
    aggregateType: string,
    aggregateId: string,
    operationType: string,
    payload: unknown,
    createdAt: string,
  ): string {
    const operationId = randomUUID()
    this.db.prepare(`
      INSERT INTO sync_outbox (
        operation_id, tenant_id, device_id, aggregate_type, aggregate_id,
        operation_type, payload_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      operationId,
      tenantId,
      this.db.deviceId,
      aggregateType,
      aggregateId,
      operationType,
      JSON.stringify(payload),
      createdAt,
    )
    return operationId
  }
}
