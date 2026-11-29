import type { LocalDatabase } from '../../db/localDatabase'

/** 23.11.2026 (план C3): позиція замовлення, яку ще треба замовити в постачальника. */
export interface SupplierOrderLine {
  item_id: string; order_id: string; order_number: number; name: string; sku: string | null; qty: number
  supplier_id: string | null; supplier_name: string | null; customer_name: string | null; customer_phone: string | null; created_at: string
  /** 29.11.2026 (пакет 7): товар і постачальник його останнього проведеного приходу — коли в позиції постачальника не вказано. */
  product_id: string | null; last_supplier_id: string | null; last_supplier_name: string | null
}

/**
 * «Замовити в постачальника» — позиції відкритих замовлень, які ще не замовлено (не зі складу, не послуга, стан «чекає»).
 * Порядок — черга замовлень; групує екран за постачальником. Винесено з orderRepository.ts 28.11.2026.
 * 28.11.2026 (план замовлень, пакет 6): чернетки (lead, quoted) сюди не потрапляють — клієнт ще не оформив замовлення,
 * замовляти в постачальника рано. Після «Оформити замовлення» позиції з'являються самі.
 */
export function listSupplierOrderLines(db: LocalDatabase, tenantId: string): SupplierOrderLine[] {
  return (db.prepare(`
    SELECT i.id AS item_id, i.order_id, o.order_number, i.name, i.sku, i.qty, i.supplier_id, s.name AS supplier_name,
           c.full_name AS customer_name, c.phone AS customer_phone, i.created_at, i.product_id,
           ls.id AS last_supplier_id, ls.name AS last_supplier_name
    FROM customer_order_items i
    JOIN customer_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
    LEFT JOIN suppliers s ON s.id = i.supplier_id
    LEFT JOIN suppliers ls ON i.supplier_id IS NULL AND i.product_id IS NOT NULL AND ls.deleted_at IS NULL AND ls.tenant_id = i.tenant_id AND ls.id = (
      SELECT si.supplier_id FROM supply_invoice_items ii JOIN supply_invoices si ON si.id = ii.invoice_id AND si.tenant_id = ii.tenant_id
       WHERE ii.tenant_id = i.tenant_id AND ii.product_id = i.product_id AND ii.deleted_at IS NULL AND si.status = 'posted'
       ORDER BY COALESCE(si.posted_at, si.created_at) DESC LIMIT 1)
    LEFT JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id
    WHERE i.tenant_id = ? AND i.deleted_at IS NULL AND o.deleted_at IS NULL
      AND i.item_status = 'pending' AND i.source_type <> 'warehouse' AND i.item_type <> 'service'
      AND o.status NOT IN ('completed', 'canceled', 'archived', 'lead', 'quoted')
    ORDER BY o.created_at ASC, i.created_at ASC
    LIMIT 500
  `).all(tenantId) as any[]).map(row => {
    const qty = Number(row.qty ?? 0)
    return { ...row, qty: Number.isFinite(qty) ? qty : 0 }
  }) as SupplierOrderLine[]
}
