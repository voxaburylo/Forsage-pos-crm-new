import type { LocalDatabase } from '../db/localDatabase'

// Match the final posting guard, including sales followed by returns and old counts without a checkpoint.
export function inventoryRecounts(db: LocalDatabase, tenant: string, session?: string) {
  return db.prepare(`
    SELECT i.id, i.session_id, s.session_name, p.sku
    FROM inventory_sessions s
    JOIN inventory_items i ON i.tenant_id = s.tenant_id AND i.session_id = s.id
    LEFT JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id AND p.deleted_at IS NULL
    LEFT JOIN app_meta a ON a.key = 'inventory-baseline:' || i.tenant_id || ':' || i.session_id || ':' || i.product_id
    WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND s.status = 'in_progress'
      ${session ? 'AND s.id = ?' : ''}
      AND i.deleted_at IS NULL AND i.was_counted = 1 AND (
        p.id IS NULL OR p.qty_on_hand <> i.expected_stock OR
        CASE WHEN a.key IS NULL THEN EXISTS (
          SELECT 1 FROM inventory_movements m WHERE m.tenant_id=i.tenant_id AND m.product_id=i.product_id
            AND m.created_at >= i.created_at
        ) WHEN NOT json_valid(a.value_json) THEN 1
          ELSE p.qty_on_hand IS NOT json_extract(a.value_json,'$.qty') OR EXISTS (
            SELECT 1 FROM inventory_movements m WHERE m.tenant_id=i.tenant_id AND m.product_id=i.product_id
              AND m.rowid > json_extract(a.value_json,'$.movement')
          ) END
      )
  `).all(tenant, ...session ? [session] : []) as Array<{id:string; session_id:string; session_name:string; sku:string | null}>
}
