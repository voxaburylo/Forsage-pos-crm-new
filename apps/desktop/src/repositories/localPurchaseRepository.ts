import { randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID } from '../db/localTypes'
import { LocalSupplyRepository } from './supplyRepository'
import { idempotentMutation } from './idempotentMutation'

export class LocalPurchaseRepository {
  constructor(private readonly db: LocalDatabase) {}

  listRules(tenantId = DEFAULT_TENANT_ID): any[] {
    return (this.db.prepare(`SELECT r.*, p.name, p.sku, p.qty_on_hand, p.reorder_point, p.is_active,
      p.deleted_at product_deleted, s.name supplier_name FROM auto_purchase_rules r
      JOIN products p ON p.id = r.product_id AND p.tenant_id = r.tenant_id
      LEFT JOIN suppliers s ON s.id = r.supplier_id AND s.tenant_id = r.tenant_id AND s.deleted_at IS NULL
      WHERE r.tenant_id = ? AND r.deleted_at IS NULL ORDER BY p.name, r.id`).all(tenantId) as any[])
      .map(row => ({ id: row.id, min_qty: row.min_qty, max_qty: row.max_qty, is_active: row.is_active === 1 && !row.product_deleted,
        product: { id: row.product_id, name: row.name, sku: row.sku, qty_on_hand: row.qty_on_hand, reorder_point: row.reorder_point },
        supplier: row.supplier_id ? { id: row.supplier_id, name: row.supplier_name ?? 'Постачальник недоступний' } : null }))
  }

  createRule(input: { tenant_id?: string; product_id: string; supplier_id?: string | null; min_qty: number; max_qty: number }): any {
    return this.db.transaction(() => {
      const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
      const min = Number(input.min_qty), max = Number(input.max_qty)
      if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) throw new Error('Вкажіть коректні мінімум і максимум')
      const product = this.db.prepare('SELECT id FROM products WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL AND is_active = 1 AND is_service = 0').get(input.product_id, tenantId)
      if (!product) throw new Error('Активний товар не знайдено')
      if (input.supplier_id && !this.db.prepare('SELECT id FROM suppliers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL AND is_active = 1').get(input.supplier_id, tenantId)) throw new Error('Постачальника не знайдено')
      const existing = this.db.prepare('SELECT * FROM auto_purchase_rules WHERE tenant_id = ? AND product_id = ? AND deleted_at IS NULL').get(tenantId, input.product_id) as any
      if (existing) {
        if (existing.min_qty === min && existing.max_qty === max && existing.supplier_id === (input.supplier_id || null)) return existing
        throw new Error('Правило для цього товару вже існує. Видаліть старе правило перед заміною.')
      }
      const id = randomUUID()
      this.db.prepare('INSERT INTO auto_purchase_rules (id, tenant_id, product_id, supplier_id, min_qty, max_qty, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, tenantId, input.product_id, input.supplier_id || null, min, max, new Date().toISOString())
      return { id }
    })
  }

  deleteRule(id: string, tenantId = DEFAULT_TENANT_ID): { ok: true } {
    const row = this.db.prepare('SELECT id FROM auto_purchase_rules WHERE id = ? AND tenant_id = ?').get(id, tenantId)
    if (!row) throw new Error('Правило не знайдено')
    this.db.prepare('UPDATE auto_purchase_rules SET deleted_at = COALESCE(deleted_at, ?) WHERE id = ? AND tenant_id = ?').run(new Date().toISOString(), id, tenantId)
    return { ok: true }
  }

  suggestions(tenantId = DEFAULT_TENANT_ID): any[] {
    const rows = this.db.prepare(`SELECT r.id rule_id, p.id product_id, p.name product_name, p.sku, p.qty_on_hand,
      r.min_qty reorder_point, r.max_qty, r.supplier_id, s.name supplier_name, p.purchase_price,
      COALESCE((SELECT SUM(i.qty) FROM supply_invoice_items i JOIN supply_invoices h ON h.id = i.invoice_id AND h.tenant_id = i.tenant_id
        WHERE i.product_id = p.id AND i.tenant_id = p.tenant_id AND i.deleted_at IS NULL AND h.deleted_at IS NULL AND h.status = 'draft'), 0) pending_qty,
      -- 22.12.2026 (QA Є7): заброньоване клієнтам не вільне — як у «що закінчується» (restockNeeds).
      COALESCE((SELECT SUM(v.qty) FROM stock_reserves v WHERE v.tenant_id = p.tenant_id AND v.product_id = p.id
        AND v.deleted_at IS NULL AND v.released_at IS NULL AND (v.expires_at IS NULL OR v.expires_at > ?)), 0) reserved_qty
      FROM auto_purchase_rules r JOIN products p ON p.id = r.product_id AND p.tenant_id = r.tenant_id
      LEFT JOIN suppliers s ON s.id = r.supplier_id AND s.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.deleted_at IS NULL AND p.deleted_at IS NULL AND p.is_active = 1 AND p.is_service = 0
        AND (r.supplier_id IS NULL OR (s.deleted_at IS NULL AND s.is_active = 1)) ORDER BY p.name, p.id`).all(new Date().toISOString(), tenantId) as any[]
    const free = (row: any) => Number(row.qty_on_hand) - Number(row.reserved_qty) + Number(row.pending_qty)
    return rows.filter(row => free(row) < Number(row.reorder_point))
      .map(row => ({ ...row, suggest_qty: Number((Number(row.max_qty) - free(row)).toFixed(3)) }))
  }

  generateInvoices(input: { operation_id: string; tenant_id?: string; user_id?: string }): any {
    if (!input.operation_id) throw new Error('Відсутній ідентифікатор операції')
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    return idempotentMutation(this.db, 'auto-purchase:' + tenantId, input.operation_id, input, () => {
      const groups = new Map<string | null, any[]>()
      for (const row of this.suggestions(tenantId)) groups.set(row.supplier_id, [...(groups.get(row.supplier_id) ?? []), row])
      const supply = new LocalSupplyRepository(this.db)
      const invoices = [...groups.entries()].map(([supplier_id, rows]) => supply.createInvoice({ tenant_id: tenantId, supplier_id, user_id: input.user_id,
        notes: 'Автозакупівля: перевірте ціни та кількості перед проведенням.', paid_amount: 0,
        items: rows.map(row => ({ product_id: row.product_id, qty: row.suggest_qty, purchase_price: row.purchase_price })) }))
      return { count: invoices.length, invoices }
    })
  }

  /**
   * «Що закінчується» (слово власника 24.11.2026): товари з низьким залишком за постачальниками — для листа замовлення.
   * Мінімумів у картках ніхто не вів, тому «мало» рахуємо з продажів: товар продавався за 90 днів, а залишку менше, ніж
   * продано за 30 днів (або немає зовсім); якщо мінімум у картці є — теж беремо. Постачальник — від кого прийшло востаннє.
   * Пропонуємо довезти до місячного продажу (чи до мінімуму), не менше 1. Лише читає.
   */
  restockNeeds(tenantId = DEFAULT_TENANT_ID, now = new Date()): any[] {
    const day = 86_400_000
    const from30 = new Date(now.getTime() - 30 * day).toISOString(), from90 = new Date(now.getTime() - 90 * day).toISOString()
    const rows = this.db.prepare(`
      WITH sold AS (
        SELECT si.product_id, SUM(CASE WHEN s.created_at >= ? THEN si.qty ELSE 0 END) AS q30, SUM(si.qty) AS q90
          FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
         WHERE s.tenant_id = ? AND s.status = 'completed' AND s.deleted_at IS NULL AND si.deleted_at IS NULL AND si.product_id IS NOT NULL AND s.created_at >= ?
         GROUP BY si.product_id),
      last AS (
        SELECT i.product_id, s.supplier_id, MAX(COALESCE(s.posted_at, s.created_at)) AS at
          FROM supply_invoice_items i JOIN supply_invoices s ON s.id = i.invoice_id AND s.tenant_id = i.tenant_id
         WHERE s.tenant_id = ? AND s.status = 'posted' AND i.deleted_at IS NULL GROUP BY i.product_id)
      SELECT p.id AS product_id, p.sku, p.name, p.qty_on_hand, p.reorder_point, p.purchase_price,
             -- 21.12.2026 (QA склад В4): вільний залишок = на полиці − бронь + уже в чернетках накладних, як у suggestions().
             p.qty_on_hand - COALESCE((SELECT SUM(r.qty) FROM stock_reserves r WHERE r.tenant_id = p.tenant_id AND r.product_id = p.id
               AND r.deleted_at IS NULL AND r.released_at IS NULL AND (r.expires_at IS NULL OR r.expires_at > ?)), 0)
             + COALESCE((SELECT SUM(i.qty) FROM supply_invoice_items i JOIN supply_invoices h ON h.id = i.invoice_id AND h.tenant_id = i.tenant_id
               WHERE i.product_id = p.id AND i.tenant_id = p.tenant_id AND i.deleted_at IS NULL AND h.deleted_at IS NULL AND h.status = 'draft'), 0) AS free_qty,
             COALESCE(sold.q30, 0) AS sold_30, COALESCE(sold.q90, 0) AS sold_90, last.supplier_id, sup.name AS supplier_name, last.at AS last_received_at
        FROM products p LEFT JOIN sold ON sold.product_id = p.id LEFT JOIN last ON last.product_id = p.id
        LEFT JOIN suppliers sup ON sup.id = last.supplier_id AND sup.tenant_id = p.tenant_id AND sup.deleted_at IS NULL
       WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.is_active = 1 AND p.is_service = 0
         AND ((COALESCE(sold.q90, 0) > 0) OR p.reorder_point > 0)
       ORDER BY sup.name, p.name`).all(from30, tenantId, from90, tenantId, now.toISOString(), tenantId) as any[]
    return rows.filter(row => {
      const free = Number(row.free_qty) || 0, sold30 = Number(row.sold_30) || 0, min = Number(row.reorder_point) || 0
      return (Number(row.sold_90) > 0 && free < (sold30 > 0 ? sold30 : 1)) || (min > 0 && free <= min)
    }).slice(0, 5000).map(row => {
      const stock = Math.max(0, Number(row.free_qty) || 0), sold30 = Number(row.sold_30) || 0, min = Number(row.reorder_point) || 0
      const target = Math.max(sold30, min > 0 ? min * 2 : 0, 1)
      return { product_id: row.product_id, sku: row.sku ?? null, name: row.name, qty_on_hand: Number(row.qty_on_hand) || 0, reorder_point: min,
        sold_30: sold30, sold_90: Number(row.sold_90) || 0, purchase_price: Number(row.purchase_price) || 0,
        suggest_qty: Math.max(1, Math.ceil(target - stock)), supplier_id: row.supplier_id ?? null,
        supplier_name: row.supplier_id ? row.supplier_name ?? null : null, last_received_at: row.last_received_at ?? null }
    })
  }

  supplierNeeds(tenantId = DEFAULT_TENANT_ID): any[] {
    const rows = this.db.prepare(`SELECT i.*, o.order_number, o.status order_status, o.created_at order_created,
      s.name supplier_name, s.phone supplier_phone FROM customer_order_items i
      JOIN customer_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
      LEFT JOIN suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
      WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND o.deleted_at IS NULL AND i.source_type = 'supplier' AND i.item_type = 'product'
      ORDER BY o.created_at DESC, o.id, i.supplier_id, i.id`).all(tenantId) as any[]
    const groups = new Map<string, any>()
    for (const row of rows) {
      const key = row.order_id + ':' + (row.supplier_id ?? 'none')
      const group = groups.get(key) ?? { id: key, po_number: `Замовлення #${row.order_number ?? '—'}`, order_id: row.order_id, status: 'draft', notes: null, created_at: row.order_created,
        supplier: row.supplier_id ? { id: row.supplier_id, name: row.supplier_name ?? 'Постачальник', phone: row.supplier_phone } : null, items: [] }
      group.items.push({ id: row.id, qty: row.qty, state: row.order_status === 'canceled' ? 'canceled' : row.item_status,
        product: { id: row.product_id, name: row.name, sku: row.sku }, customer_order_item: { id: row.id, order_id: row.order_id, order: { order_number: row.order_number } } })
      groups.set(key, group)
    }
    return [...groups.values()].map(group => {
      const active = group.items.filter((item: any) => item.state !== 'canceled')
      return { ...group, items: active.length ? active : group.items, status: !active.length ? 'cancelled' : active.every((item: any) => ['arrived', 'handed', 'returned'].includes(item.state)) ? 'received' : active.some((item: any) => item.state === 'ordered') ? 'ordered' : 'draft' }
    })
  }
}
