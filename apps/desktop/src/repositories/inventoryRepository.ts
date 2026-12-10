import { createHash, randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID, type LocalProductUpsert } from '../db/localTypes'
import { LocalCatalogRepository } from './catalogRepository'
import { inventoryRecounts } from './inventoryRecounts'
import { addStockQuantity, stockQuantity, subtractStockQuantity } from './stockQuantity'
import { assertDocumentRevision, documentRevision } from './documentRevision'
import { applyInventoryProductEdits, type InventoryProductEdit } from './inventoryProductEdits'

function itemRevision(item: any, qty: number | null, lastMovement: number | null): string {
  return documentRevision([item.id, item.product_id, item.expected_stock, item.counted_stock,
    Boolean(item.was_counted), Boolean(item.price_checked), item.observed_retail_price, item.updated_at, qty, lastMovement])
}

function sessionRevision(session: any, items: any[]): string {
  return documentRevision([session.id, session.name, session.status,
    [...items].sort((a, b) => String(a.id).localeCompare(String(b.id), 'en')).map(item =>
      [item.id, item.edit_revision, item.product?.id ?? null, item.product?.name ?? null,
        item.product?.sku ?? null, item.product?.qty_on_hand ?? null,
        item.product?.retail_price ?? null, item.product?.purchase_price ?? null])])
}

function checkedNonnegative(value: unknown): number {
  const parsed = Number(value)
  if (value === null || value === undefined || typeof value === 'boolean'
    || String(value).trim() === '' || !Number.isFinite(parsed) || parsed < 0) {
    throw new Error('Некоректна кількість або ціна')
  }
  return parsed
}

function nowIso(): string {
  return new Date().toISOString()
}

function num(value: unknown): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function boolInt(value: unknown): number {
  return value === true || value === 1 ? 1 : 0
}

interface InventoryCountInput {
  tenant_id?: string
  user_id?: string
  product_id: string
  qty: number
  price_checked?: boolean
  observed_retail_price?: number | null
}

interface InventoryScanInput {
  tenant_id?: string
  user_id?: string
  barcode?: string
  product_id?: string
  qty?: number
  operation_id?: string
}

export class LocalInventoryRepository {
  constructor(private readonly db: LocalDatabase) {}

  private rememberCountBaseline(sessionId: string, productId: string, tenantId: string, previous?: number): number {
    const product = this.findProductById(productId, tenantId)
    if (!product) throw new Error('Товар не знайдено')
    const movement = this.db.prepare('SELECT COALESCE(MAX(rowid), 0) id FROM inventory_movements').get() as { id: number }
    const qty = num(product.qty_on_hand)
    // Preserve the original shelf snapshot separately from the latest explicit recount.
    this.db.prepare(`INSERT INTO app_meta(key, value_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = json_set(excluded.value_json, '$.initial',
        COALESCE(json_extract(app_meta.value_json, '$.initial'), json_extract(excluded.value_json, '$.initial'))),
        updated_at = excluded.updated_at`)
      .run(`inventory-baseline:${tenantId}:${sessionId}:${productId}`,
        JSON.stringify({ qty, initial: previous ?? qty, movement: movement.id }), nowIso())
    return qty
  }

  private assertCountStillCurrent(sessionId: string, item: any, tenantId: string, currentQty: number): void {
    const row = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?')
      .get(`inventory-baseline:${tenantId}:${sessionId}:${item.product_id}`) as { value_json: string } | undefined
    const baseline = row ? JSON.parse(row.value_json) as { qty: number; movement: number } : null
    const changed = baseline
      ? this.db.prepare('SELECT 1 FROM inventory_movements WHERE tenant_id = ? AND product_id = ? AND rowid > ? LIMIT 1')
        .get(tenantId, item.product_id, baseline.movement)
      : this.db.prepare('SELECT 1 FROM inventory_movements WHERE tenant_id = ? AND product_id = ? AND created_at >= ? LIMIT 1')
        .get(tenantId, item.product_id, item.created_at)
    // A legacy draft can have a recent checkpoint but still show an older quantity.
    if (changed || currentQty !== num(item.expected_stock) || (baseline && currentQty !== num(baseline.qty))) {
      throw new Error(`Після підрахунку товару «${item.product?.name ?? item.product_id}» були складські зміни. Перерахуйте товар і введіть фактичну кількість знову. Ревізію не проведено.`)
    }
  }

  createAndCountProduct(sessionId: string, input: { operation_id: string; product: LocalProductUpsert; qty: number; user_id?: string }): { data: any; session: any } {
    if (!/^[0-9a-f-]{36}$/i.test(input.operation_id)) throw new Error('Некоректний ідентифікатор створення товару')
    const tenantId = input.product.tenant_id ?? DEFAULT_TENANT_ID
    const qty = checkedNonnegative(input.qty)
    if (qty <= 0) throw new Error('Кількість має бути більше 0')
    const product = { ...input.product, id: input.operation_id, tenant_id: tenantId, qty_on_hand: 0, stock_correction: false }
    const fingerprint = createHash('sha256').update(JSON.stringify({ sessionId, product, qty })).digest('hex')
    const key = `inventory-create:${tenantId}:${input.operation_id}`
    return this.db.transaction(() => {
      const receipt = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(key) as { value_json: string } | undefined
      if (receipt) {
        const saved = JSON.parse(receipt.value_json) as { fingerprint: string; productId: string }
        if (saved.fingerprint !== fingerprint) throw new Error('Цей товар уже створено. Відкрийте рядок ревізії для редагування; повтор зі зміненими даними заборонено.')
        return { data: this.findItemByProduct(sessionId, saved.productId, tenantId), session: this.getSessionData(sessionId, tenantId, input.user_id) }
      }
      this.requireActiveSession(sessionId, tenantId)
      if (this.db.prepare('SELECT id FROM products WHERE id = ?').get(product.id)) throw new Error('Ідентифікатор товару вже використано')
      const created = new LocalCatalogRepository(this.db).saveProduct(product)
      const result = this.countProduct(sessionId, { tenant_id: tenantId, user_id: input.user_id, product_id: created.id, qty, price_checked: true })
      this.db.prepare('INSERT INTO app_meta (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run(key, JSON.stringify({ fingerprint, productId: created.id }), nowIso())
      return result
    })
  }

  listSessions(
    tenantId = DEFAULT_TENANT_ID,
    input: { limit?: number; offset?: number } = {},
  ): any[] {
    const limit = Math.min(100, Math.max(1, Math.trunc(num(input.limit) || 20)))
    const offset = Math.max(0, Math.trunc(num(input.offset)))
    const rows = this.db.prepare(`
      SELECT id, tenant_id, session_name AS name, status, started_by AS created_by,
             created_at, completed_at
      FROM inventory_sessions
      WHERE tenant_id = ? AND deleted_at IS NULL AND status <> 'cancelled'
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(tenantId, limit, offset) as any[]
    if (!rows.some(row => row.status === 'in_progress')) return rows
    const counts = new Map<string, number>()
    for (const item of inventoryRecounts(this.db, tenantId)) {
      counts.set(item.session_id, (counts.get(item.session_id) ?? 0) + 1)
    }
    return rows.map(row => counts.has(row.id) ? { ...row, recount_count: counts.get(row.id) } : row)
  }

  countSessions(tenantId = DEFAULT_TENANT_ID): number {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS count FROM inventory_sessions
      WHERE tenant_id = ? AND deleted_at IS NULL AND status <> 'cancelled'
    `).get(tenantId) as { count: number }
    return Math.max(0, Math.trunc(num(row?.count)))
  }

  createSession(input: { tenant_id?: string; name: string; created_by?: string | null; created_at?: string | null }): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const timestamp = input.created_at || nowIso()
    const id = randomUUID()
    return this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO inventory_sessions (
          id, tenant_id, session_name, status, started_by, dirty_at, created_at, updated_at
        ) VALUES (?, ?, ?, 'draft', ?, ?, ?, ?)
      `).run(id, tenantId, input.name.trim(), input.created_by ?? null, timestamp, timestamp, timestamp)
      this.addOutbox(tenantId, 'inventory_session', id, 'inventory.created', {
        id,
        name: input.name.trim(),
        created_by: input.created_by ?? null,
        created_at: timestamp,
      }, timestamp)
      return this.getSessionRow(id, tenantId)
    })
  }
  startSession(sessionId: string, input: { tenant_id?: string; user_id?: string | null } = {}): { total_products: number } {
    return this.db.transaction(() => this.startSessionInTransaction(sessionId, input))
  }

  private startSessionInTransaction(sessionId: string, input: { tenant_id?: string; user_id?: string | null }): { total_products: number } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const timestamp = nowIso()
    const row = this.getSessionRow(sessionId, tenantId)
    if (!row) throw new Error('Ревізію не знайдено')
    if (row.status === 'in_progress') return { total_products: this.totalProducts(tenantId) }
    if (row.status !== 'draft') throw new Error('Ревізію вже завершено або скасовано')
    return this.db.transaction(() => {
      this.db.prepare(`
        UPDATE inventory_sessions
        SET status = 'in_progress', started_by = COALESCE(started_by, ?), started_at = COALESCE(started_at, ?),
            dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(input.user_id ?? null, timestamp, timestamp, timestamp, sessionId, tenantId)
      this.addOutbox(tenantId, 'inventory_session', sessionId, 'inventory.started', {
        id: sessionId,
        started_by: input.user_id ?? row.created_by ?? null,
        started_at: timestamp,
      }, timestamp)
      return { total_products: this.totalProducts(tenantId) }
    })
  }
  deleteEmptySession(sessionId: string, tenantId = DEFAULT_TENANT_ID): { ok: true } {
    return this.db.transaction(() => this.deleteEmptySessionInTransaction(sessionId, tenantId))
  }

  private deleteEmptySessionInTransaction(sessionId: string, tenantId: string): { ok: true } {
    const row = this.getSessionRow(sessionId, tenantId)
    if (!row) return { ok: true }
    if (row.status === 'completed') throw new Error('Завершену ревізію видаляти не можна')
    const counted = this.db.prepare(`
      SELECT COUNT(*) AS count FROM inventory_items
      WHERE session_id = ? AND tenant_id = ? AND was_counted = 1 AND deleted_at IS NULL
    `).get(sessionId, tenantId) as { count: number }
    const entries = this.db.prepare(`
      SELECT COUNT(*) AS count FROM inventory_count_entries
      WHERE session_id = ? AND tenant_id = ? AND deleted_at IS NULL
    `).get(sessionId, tenantId) as { count: number }
    if (num(counted.count) > 0 || num(entries.count) > 0) {
      throw new Error('Видаляти можна тільки порожні незавершені ревізії')
    }
    const timestamp = nowIso()
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM inventory_count_entries WHERE session_id = ? AND tenant_id = ?').run(sessionId, tenantId)
      this.db.prepare('DELETE FROM inventory_items WHERE session_id = ? AND tenant_id = ?').run(sessionId, tenantId)
      this.db.prepare('DELETE FROM inventory_sessions WHERE id = ? AND tenant_id = ?').run(sessionId, tenantId)
      this.addOutbox(tenantId, 'inventory_session', sessionId, 'inventory.deleted', {
        id: sessionId,
        deleted_at: timestamp,
      }, timestamp)
    })
    return { ok: true }
  }
  getSessionData(sessionId: string, tenantId = DEFAULT_TENANT_ID, userId = ''): any {
    return this.db.readSnapshot(() => this.getSessionDataInTransaction(sessionId, tenantId, userId))
  }

  private getSessionDataInTransaction(sessionId: string, tenantId: string, userId: string): any {
    const session = this.getSessionRow(sessionId, tenantId)
    if (!session) throw new Error('Ревізію не знайдено')
    const items = this.listCountedItems(sessionId, tenantId)
    if (session.status === 'in_progress') {
      const stale = new Set(inventoryRecounts(this.db, tenantId, sessionId).map(row => row.id))
      for (const item of items) if (stale.has(item.id)) item.needs_recount = true
    }
    const priceIssues = items
      .filter((item) => item.product && item.observed_retail_price !== null && item.observed_retail_price !== item.product.retail_price)
      .map((item) => ({ id: item.id, product_id: item.product_id, observed_retail_price: item.observed_retail_price, product: item.product }))
    return {
      ...session,
      edit_revision: sessionRevision(session, items),
      items,
      price_issues: priceIssues,
      my_entries: this.listEntries(sessionId, tenantId, userId),
      summary: { ...this.summary(sessionId, tenantId), price_mismatch_products: priceIssues.length },
    }
  }

  getLabels(sessionId: string, tenantId = DEFAULT_TENANT_ID): any[] {
    this.requireSession(sessionId, tenantId)
    return this.listCountedItems(sessionId, tenantId)
      .filter((item) => num(item.counted_stock) > 0)
  }

  findProduct(sessionId: string, input: { tenant_id?: string; code?: string; product_id?: string }): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    this.requireActiveSession(sessionId, tenantId)
    const product = input.product_id
      ? this.findProductById(input.product_id, tenantId)
      : this.findProductByCode(input.code ?? '', tenantId)
    if (!product) throw new Error('Товар не знайдено')
    const item = this.findItemByProduct(sessionId, product.id, tenantId)
    return { ...product, inventory_item: item }
  }

  countProduct(sessionId: string, input: InventoryCountInput): { data: any; session: any } {
    return this.db.transaction(() => this.countProductInTransaction(sessionId, input))
  }

  private countProductInTransaction(sessionId: string, input: InventoryCountInput): { data: any; session: any } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const userId = input.user_id ?? ''
    this.requireActiveSession(sessionId, tenantId)
    const product = this.findProductById(input.product_id, tenantId)
    if (!product) throw new Error('Товар не знайдено')
    const qty = stockQuantity(checkedNonnegative(input.qty))
    if (qty < 0) throw new Error('Некоректна кількість')
    const timestamp = nowIso()
    let itemId = ''
    this.db.transaction(() => {
      const existing = this.findItemByProduct(sessionId, product.id, tenantId)
      if (!existing?.was_counted) this.rememberCountBaseline(sessionId, product.id, tenantId)
      itemId = existing?.id ?? randomUUID()
      const nextQty = addStockQuantity(num(existing?.counted_stock), qty)
      this.db.prepare(`
        INSERT INTO inventory_items (
          id, tenant_id, session_id, product_id, expected_stock, counted_stock, was_counted,
          price_checked, observed_retail_price, last_counted_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, product_id) DO UPDATE SET
          expected_stock = CASE WHEN inventory_items.was_counted = 1 THEN inventory_items.expected_stock ELSE excluded.expected_stock END,
          counted_stock = excluded.counted_stock,
          was_counted = excluded.was_counted,
          price_checked = excluded.price_checked,
          observed_retail_price = excluded.observed_retail_price,
          last_counted_by = excluded.last_counted_by,
          updated_at = excluded.updated_at,
          deleted_at = NULL
      `).run(
        itemId,
        tenantId,
        sessionId,
        product.id,
        num(product.qty_on_hand),
        nextQty,
        1,
        boolInt(input.price_checked),
        input.observed_retail_price ?? null,
        userId || null,
        timestamp,
        timestamp,
      )
      this.db.prepare(`
        INSERT INTO inventory_count_entries (
          id, tenant_id, session_id, inventory_item_id, product_id, counted_by,
          qty, price_checked, observed_retail_price, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), tenantId, sessionId, itemId, product.id, userId || 'local', qty, boolInt(input.price_checked), input.observed_retail_price ?? null, timestamp)
      this.touchSession(sessionId, tenantId, timestamp)
    })
    return { data: { item_id: itemId }, session: this.getSessionData(sessionId, tenantId, userId) }
  }

  scan(sessionId: string, input: InventoryScanInput): { item: any } {
    if (input.operation_id === undefined) return this.scanOnce(sessionId, input)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.operation_id)) throw new Error('Некоректний ідентифікатор сканування')
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const key = `inventory-scan:${tenantId}:${input.operation_id}`
    const fingerprint = createHash('sha256').update(JSON.stringify({ sessionId, barcode: input.barcode ?? '', product_id: input.product_id ?? '', qty: input.qty ?? 1 })).digest('hex')
    return this.db.transaction(() => {
      const receipt = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?').get(key) as { value_json: string } | undefined
      if (receipt) {
        const saved = JSON.parse(receipt.value_json) as { fingerprint: string; productId: string }
        if (saved.fingerprint !== fingerprint) throw new Error('Повтор сканування містить інші дані')
        const item = this.findItemByProduct(sessionId, saved.productId, tenantId)
        if (!item?.was_counted || item.deleted_at) throw new Error('Рядок раніше збереженого сканування видалено. Повтор не додано.')
        return { item: this.decorateItem(item, tenantId) }
      }
      const result = this.scanOnce(sessionId, input)
      this.db.prepare('INSERT INTO app_meta (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run(key, JSON.stringify({ fingerprint, productId: result.item.product_id }), nowIso())
      return result
    })
  }

  private scanOnce(sessionId: string, input: InventoryScanInput): { item: any } {
    return this.db.transaction(() => this.scanOnceInTransaction(sessionId, input))
  }

  private scanOnceInTransaction(sessionId: string, input: InventoryScanInput): { item: any } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const userId = input.user_id ?? ''
    this.requireActiveSession(sessionId, tenantId)
    const qty = checkedNonnegative(input.qty === undefined ? 1 : input.qty)
    if (qty < 1 || !Number.isInteger(qty)) throw new Error('Кількість сканування має бути додатним цілим числом')
    const product = input.product_id
      ? this.findProductById(input.product_id, tenantId)
      : this.findProductByCode(input.barcode ?? '', tenantId)
    // 21.11.2026: 101 така відмова в журналі без підказки, що робити. Кажемо, що саме не знайдено.
    if (!product) throw new Error(input.product_id
      ? 'Товар не знайдено: картку видалено.'
      : `Товар не знайдено за кодом «${String(input.barcode ?? '').trim().slice(0, 64)}». Знайдіть товар пошуком за назвою і додайте цей штрихкод у картку.`)

    const timestamp = nowIso()
    let itemId = ''
    this.db.transaction(() => {
      const existing = this.findItemByProduct(sessionId, product.id, tenantId)
      if (!existing?.was_counted) this.rememberCountBaseline(sessionId, product.id, tenantId)
      itemId = existing?.id ?? randomUUID()
      const nextQty = addStockQuantity(num(existing?.counted_stock), qty)
      this.db.prepare(`
        INSERT INTO inventory_items (
          id, tenant_id, session_id, product_id, expected_stock, counted_stock, was_counted,
          price_checked, observed_retail_price, last_counted_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, NULL, ?, ?, ?)
        ON CONFLICT(session_id, product_id) DO UPDATE SET
          expected_stock = CASE WHEN inventory_items.was_counted = 1 THEN inventory_items.expected_stock ELSE excluded.expected_stock END,
          counted_stock = excluded.counted_stock,
          was_counted = 1,
          last_counted_by = excluded.last_counted_by,
          updated_at = excluded.updated_at,
          deleted_at = NULL
      `).run(
        itemId,
        tenantId,
        sessionId,
        product.id,
        num(product.qty_on_hand),
        nextQty,
        userId || null,
        timestamp,
        timestamp,
      )
      this.db.prepare(`
        INSERT INTO inventory_count_entries (
          id, tenant_id, session_id, inventory_item_id, product_id, counted_by,
          qty, price_checked, observed_retail_price, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)
      `).run(randomUUID(), tenantId, sessionId, itemId, product.id, userId || 'local', qty, timestamp)
      this.touchSession(sessionId, tenantId, timestamp)
    })

    const item = this.findItemByProduct(sessionId, product.id, tenantId)
    return { item: this.decorateItem(item, tenantId) }
  }

  setItemQty(sessionId: string, itemId: string, input: { tenant_id?: string; counted_stock: number; expected_revision?: string }): any {
    return this.db.transaction(() => this.setItemQtyInTransaction(sessionId, itemId, input))
  }

  private setItemQtyInTransaction(sessionId: string, itemId: string, input: { tenant_id?: string; counted_stock: number; expected_revision?: string }): any {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    this.requireActiveSession(sessionId, tenantId)
    const qty = stockQuantity(checkedNonnegative(input.counted_stock))
    const current = this.findItemById(itemId, tenantId)
    if (!current || current.session_id !== sessionId) throw new Error('Рядок ревізії не знайдено')
    assertDocumentRevision(current.edit_revision, input.expected_revision, 'Позиція ревізії')
    if (qty < 0) throw new Error('Некоректна кількість')
    const timestamp = nowIso()
    const expected = this.rememberCountBaseline(sessionId, current.product_id, tenantId, current.expected_stock)
    const result = this.db.prepare(`
      UPDATE inventory_items
      SET expected_stock = ?, counted_stock = ?, was_counted = 1, updated_at = ?, deleted_at = NULL
      WHERE id = ? AND session_id = ? AND tenant_id = ? AND deleted_at IS NULL
    `).run(expected, qty, timestamp, itemId, sessionId, tenantId)
    if (Number(result.changes) !== 1) throw new Error('Рядок ревізії не знайдено')
    this.touchSession(sessionId, tenantId, timestamp)
    return this.findItemById(itemId, tenantId)
  }

  removeItem(sessionId: string, itemId: string, tenantId = DEFAULT_TENANT_ID, expectedRevision?: string): { ok: true } {
    return this.db.transaction(() => {
      this.requireActiveSession(sessionId, tenantId)
      const item = this.findItemById(itemId, tenantId)
      if (!item || item.session_id !== sessionId) throw new Error('Рядок ревізії не знайдено')
      // An acknowledged removal can be retried, but never remove a NEW count.
      if (!item.was_counted) return { ok: true as const }
      assertDocumentRevision(item.edit_revision, expectedRevision, 'Позиція ревізії')
      const timestamp = nowIso()
      this.db.prepare(`
        DELETE FROM inventory_count_entries
        WHERE inventory_item_id = ? AND session_id = ? AND tenant_id = ?
      `).run(itemId, sessionId, tenantId)
      this.db.prepare(`
        UPDATE inventory_items
        SET counted_stock = 0, was_counted = 0, price_checked = 0,
            observed_retail_price = NULL, last_counted_by = NULL,
            updated_at = ?, deleted_at = NULL
        WHERE id = ? AND session_id = ? AND tenant_id = ?
      `).run(timestamp, itemId, sessionId, tenantId)
      this.touchSession(sessionId, tenantId, timestamp)
      return { ok: true as const }
    })
  }

  updateProducts(sessionId: string, input: { tenant_id?: string; edits: InventoryProductEdit[] }): any[] {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    return this.db.transaction(() => {
      this.requireActiveSession(sessionId, tenantId)
      return applyInventoryProductEdits(this.db, tenantId, input.edits)
    })
  }

  applyPrice(sessionId: string, input: { tenant_id?: string; product_id: string; retail_price: number; expected_price?: number }): { data: any; session: any } {
    return this.db.transaction(() => this.applyPriceInTransaction(sessionId, input))
  }

  private applyPriceInTransaction(sessionId: string, input: { tenant_id?: string; product_id: string; retail_price: number; expected_price?: number }): { data: any; session: any } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    this.requireActiveSession(sessionId, tenantId)
    const item = this.findItemByProduct(sessionId, input.product_id, tenantId)
    const current = this.findProductById(input.product_id, tenantId)
    if (!item?.was_counted || !current) throw new Error('Товар ревізії не знайдено або видалений')
    const price = checkedNonnegative(input.retail_price)
    applyInventoryProductEdits(this.db, tenantId, [{ product_id: input.product_id,
      values: { retail_price: price }, base: { retail_price: input.expected_price ?? current.retail_price } }])
    const timestamp = nowIso()
    this.db.prepare('UPDATE inventory_items SET price_checked = 1, observed_retail_price = NULL, updated_at = ? WHERE session_id = ? AND product_id = ? AND tenant_id = ? AND deleted_at IS NULL')
      .run(timestamp, sessionId, input.product_id, tenantId)
    this.touchSession(sessionId, tenantId, timestamp)
    return { data: { product: this.findProductById(input.product_id, tenantId) }, session: this.getSessionData(sessionId, tenantId) }
  }

  complete(sessionId: string, input: { tenant_id?: string; user_id?: string | null; expected_revision?: string } = {}): { items_updated: number } {
    return this.db.transaction(() => this.completeInTransaction(sessionId, input))
  }

  private completeInTransaction(sessionId: string, input: { tenant_id?: string; user_id?: string | null; expected_revision?: string }): { items_updated: number } {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const session = this.requireSession(sessionId, tenantId)
    if (session.status === 'completed') {
      const count = this.db.prepare('SELECT COUNT(*) AS n FROM inventory_items WHERE session_id = ? AND tenant_id = ? AND was_counted = 1 AND deleted_at IS NULL')
        .get(sessionId, tenantId) as { n: number }
      return { items_updated: count.n }
    }
    if (session.status !== 'in_progress') throw new Error('Ревізія не активна')
    const timestamp = nowIso()
    const items = this.listCountedItems(sessionId, tenantId)
    assertDocumentRevision(sessionRevision(session, items), input.expected_revision, 'Ревізія')
    if (items.length === 0) throw new Error('Неможливо завершити порожню ревізію. Спочатку додайте хоча б один порахований товар.')
    let updated = 0
    for (const item of items) {
      if (!item.product_id || !item.product) throw new Error(`Товар ревізії ${item.product_id ?? item.id} видалений або неактивний. Видаліть рядок або відновіть товар.`)
      const counted = stockQuantity(checkedNonnegative(item.counted_stock))
      const prevRow = this.db.prepare('SELECT qty_on_hand FROM products WHERE id = ? AND tenant_id = ?')
        .get(item.product_id, tenantId) as { qty_on_hand?: number } | undefined
      const prevQty = num(prevRow?.qty_on_hand ?? 0)
      this.assertCountStillCurrent(sessionId, item, tenantId, prevQty)
      // БАГ-10: якщо підрахована кількість менша за активні резерви — зупинити ревізію.
      // Інакше available стає від'ємним і всі замовлення на цей товар зависнуть.
      const reservedRow = this.db.prepare(`
        SELECT COALESCE(SUM(qty), 0) AS qty
        FROM stock_reserves
        WHERE tenant_id = ? AND product_id = ? AND released_at IS NULL AND deleted_at IS NULL
          AND (expires_at IS NULL OR expires_at > ?)
      `).get(tenantId, item.product_id, timestamp) as { qty: number }
      const totalReserved = num(reservedRow.qty)
      if (totalReserved > 0 && counted < totalReserved) {
        const productName = item.product?.name ?? item.product_id
        throw new Error(
          `Товар «${productName}»: підрахована кількість (${counted}) менша за активні резерви (${totalReserved}). ` +
          `Перевірте та скасуйте зайві резерви або збільшіть кількість перед завершенням ревізії.`,
        )
      }
      this.db.prepare('UPDATE products SET qty_on_hand = ?, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
        .run(counted, timestamp, timestamp, item.product_id, tenantId)
      // Аудит: коригування ревізії лишає слід у русі складу (раніше не писалось,
      // і списання ревізією було невидиме в історії товару).
      const delta = subtractStockQuantity(counted, prevQty)
      if (delta !== 0) {
        this.db.prepare(`
          INSERT INTO inventory_movements (
            id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
            unit_cost, notes, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, 'inventory', ?, ?, ?, 0, ?, ?, ?, ?)
        `).run(
          randomUUID(), tenantId, item.product_id, sessionId, delta, counted,
          `Ревізія ${session.name ?? sessionId}`, timestamp, timestamp, timestamp,
        )
      }
      updated += 1
    }
    this.db.prepare(`
      UPDATE inventory_sessions
      SET status = 'completed', completed_at = ?, dirty_at = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ?
    `).run(timestamp, timestamp, timestamp, sessionId, tenantId)
    this.addOutbox(tenantId, 'inventory_session', sessionId, 'inventory.completed', {
      id: sessionId,
      name: session.name,
      created_by: session.created_by ?? input.user_id ?? null,
      created_at: session.created_at,
      completed_at: timestamp,
      items: items.map((item) => ({
        product_id: item.product_id,
        expected_stock: num(item.expected_stock),
        counted_stock: num(item.counted_stock),
      })),
    }, timestamp)
    return { items_updated: updated }
  }

  private getSessionRow(sessionId: string, tenantId: string): any | null {
    const row = this.db.prepare(`
      SELECT id, tenant_id, session_name AS name, status, started_by AS created_by,
             created_at, completed_at
      FROM inventory_sessions
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
      LIMIT 1
    `).get(sessionId, tenantId) as any | undefined
    return row ?? null
  }

  private requireSession(sessionId: string, tenantId: string): any {
    const session = this.getSessionRow(sessionId, tenantId)
    if (!session) throw new Error('Ревізію не знайдено')
    return session
  }

  private requireActiveSession(sessionId: string, tenantId: string): any {
    const session = this.requireSession(sessionId, tenantId)
    if (session.status !== 'in_progress') throw new Error('Ревізія не активна')
    return session
  }

  private findProductById(productId: string, tenantId: string): any | null {
    const row = this.db.prepare(`
      SELECT p.id, p.tenant_id, p.sku, p.name, p.barcode, p.brand_id, b.name AS brand_name,
             p.category_id, c.name AS category_name, p.unit, p.qty_on_hand, p.retail_price,
             p.purchase_price, p.reorder_point, p.notes, p.is_active, p.is_service,
             p.storage_bin, p.is_favorite, p.photo_url, p.specs_json
      FROM products p
      LEFT JOIN brands b ON b.id = p.brand_id AND b.tenant_id = p.tenant_id
      LEFT JOIN categories c ON c.id = p.category_id AND c.tenant_id = p.tenant_id
      WHERE p.id = ? AND p.tenant_id = ? AND p.deleted_at IS NULL AND p.is_active = 1
      LIMIT 1
    `).get(productId, tenantId) as any | undefined
    return row ?? null
  }


  private findProductByCode(code: string, tenantId: string): any | null {
    const normalized = String(code ?? '').trim()
    if (!normalized) return null
    // One card may store its primary barcode in both tables. Only distinct matching cards conflict.
    const matches = this.db.prepare(`
      SELECT id FROM products
      WHERE tenant_id = ? AND sku = ? AND deleted_at IS NULL AND is_active = 1
      UNION
      SELECT id FROM products
      WHERE tenant_id = ? AND barcode = ? AND deleted_at IS NULL AND is_active = 1
      UNION
      SELECT p.id FROM product_barcodes b
      JOIN products p ON p.id = b.product_id AND p.tenant_id = b.tenant_id
      WHERE b.tenant_id = ? AND b.barcode = ? AND b.deleted_at IS NULL
        AND p.deleted_at IS NULL AND p.is_active = 1
      LIMIT 2
    `).all(tenantId, normalized, tenantId, normalized, tenantId, normalized) as Array<{ id: string }>
    if (matches.length > 1) {
      throw new Error('Код відповідає кільком товарам. Скан не додано. Виберіть товар зі списку.')
    }
    return matches.length ? this.findProductById(matches[0].id, tenantId) : null
  }

  private findItemByProduct(sessionId: string, productId: string, tenantId: string): any | null {
    const row = this.db.prepare(`
      SELECT id, product_id, expected_stock, counted_stock, price_checked,
             observed_retail_price, updated_at, was_counted
      FROM inventory_items
      WHERE session_id = ? AND product_id = ? AND tenant_id = ? AND deleted_at IS NULL
      LIMIT 1
    `).get(sessionId, productId, tenantId) as any | undefined
    return row ?? null
  }

  private findItemById(itemId: string, tenantId: string): any | null {
    const row = this.db.prepare(`
      SELECT id, session_id, product_id, expected_stock, counted_stock, price_checked,
             observed_retail_price, updated_at, was_counted
      FROM inventory_items
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
      LIMIT 1
    `).get(itemId, tenantId) as any | undefined
    return this.decorateItem(row, tenantId)
  }

  private decorateItem(item: any | null, tenantId: string): any | null {
    if (!item) return null
    const product = this.findProductById(item.product_id, tenantId)
    const movement = this.db.prepare('SELECT MAX(rowid) id FROM inventory_movements WHERE product_id=? AND tenant_id=?')
      .get(item.product_id, tenantId) as { id: number | null }
    return {
      ...item,
      edit_revision: itemRevision(item, product?.qty_on_hand ?? null, movement.id),
      price_checked: item.price_checked === 1 || item.price_checked === true,
      product,
    }
  }

  private listCountedItems(sessionId: string, tenantId: string): any[] {
    const rows = this.db.prepare(`
      SELECT i.id, i.product_id, i.expected_stock, i.counted_stock, i.price_checked,
             i.observed_retail_price, i.created_at, i.updated_at, i.was_counted,
             p.qty_on_hand AS live_qty,
             (SELECT MAX(m.rowid) FROM inventory_movements m
               WHERE m.product_id=i.product_id AND m.tenant_id=i.tenant_id) AS last_movement,
             CASE WHEN p.id IS NULL THEN NULL ELSE json_object(
               'id', p.id, 'tenant_id', p.tenant_id, 'sku', p.sku, 'name', p.name,
               'barcode', p.barcode, 'brand_id', p.brand_id, 'brand_name', b.name,
               'category_id', p.category_id, 'category_name', c.name, 'unit', p.unit,
               'qty_on_hand', p.qty_on_hand, 'retail_price', p.retail_price,
               'purchase_price', p.purchase_price, 'reorder_point', p.reorder_point,
               'notes', p.notes, 'is_active', p.is_active, 'is_service', p.is_service,
               'storage_bin', p.storage_bin, 'is_favorite', p.is_favorite,
               'photo_url', p.photo_url, 'specs_json', p.specs_json
             ) END AS product_json
      FROM inventory_items i
      LEFT JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
        AND p.deleted_at IS NULL AND p.is_active = 1
      LEFT JOIN brands b ON b.id = p.brand_id AND b.tenant_id = p.tenant_id
      LEFT JOIN categories c ON c.id = p.category_id AND c.tenant_id = p.tenant_id
      WHERE i.session_id = ? AND i.tenant_id = ? AND i.deleted_at IS NULL AND i.was_counted = 1
      ORDER BY i.updated_at DESC, i.id DESC
    `).all(sessionId, tenantId) as any[]
    return rows.map(({ product_json, live_qty, last_movement, ...row }) => ({
      ...row,
      edit_revision: itemRevision(row, live_qty, last_movement),
      price_checked: row.price_checked === 1,
      product: product_json === null ? null : JSON.parse(product_json),
    }))
  }

  private listEntries(sessionId: string, tenantId: string, userId: string): any[] {
    const rows = this.db.prepare(`
      SELECT id, product_id, qty, price_checked, observed_retail_price, created_at
      FROM inventory_count_entries
      WHERE session_id = ? AND tenant_id = ? AND deleted_at IS NULL
        AND (? = '' OR counted_by = ?)
      ORDER BY created_at DESC
      LIMIT 20
    `).all(sessionId, tenantId, userId, userId) as any[]
    return rows.map((row) => ({
      ...row,
      price_checked: row.price_checked === 1,
      product: this.findProductById(row.product_id, tenantId),
    }))
  }

  private summary(sessionId: string, tenantId: string): any {
    const totalProducts = this.totalProducts(tenantId)
    const row = this.db.prepare(`
      SELECT
        COUNT(*) AS counted_products,
        SUM(CASE WHEN counted_stock = expected_stock THEN 1 ELSE 0 END) AS matching_products,
        SUM(CASE WHEN counted_stock <> expected_stock THEN 1 ELSE 0 END) AS discrepancy_products,
        SUM(CASE WHEN price_checked = 1 THEN 1 ELSE 0 END) AS price_checked_products,
        SUM(expected_stock) AS total_expected_units,
        SUM(counted_stock) AS total_counted_units
      FROM inventory_items
      WHERE session_id = ? AND tenant_id = ? AND deleted_at IS NULL AND was_counted = 1
    `).get(sessionId, tenantId) as any
    return {
      total_products: totalProducts,
      counted_products: num(row?.counted_products),
      matching_products: num(row?.matching_products),
      discrepancy_products: num(row?.discrepancy_products),
      price_checked_products: num(row?.price_checked_products),
      participants: 1,
      total_expected_units: num(row?.total_expected_units),
      total_counted_units: num(row?.total_counted_units),
    }
  }

  private totalProducts(tenantId: string): number {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS count FROM products
      WHERE tenant_id = ? AND deleted_at IS NULL AND is_active = 1 AND is_service = 0
    `).get(tenantId) as { count: number }
    return num(row.count)
  }

  private touchSession(sessionId: string, tenantId: string, timestamp: string): void {
    this.db.prepare('UPDATE inventory_sessions SET dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
      .run(timestamp, timestamp, sessionId, tenantId)
  }

  private addOutbox(tenantId: string, aggregateType: string, aggregateId: string, operationType: string, payload: unknown, timestamp: string): void {
    this.db.prepare(`
      INSERT INTO sync_outbox (
        operation_id, tenant_id, device_id, aggregate_type, aggregate_id,
        operation_type, payload_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(randomUUID(), tenantId, this.db.deviceId, aggregateType, aggregateId, operationType, JSON.stringify(payload), timestamp)
  }
}
