import { pool } from '../db/pg.js'
import type { SupplyInvoiceListQuery } from '../validators/supplierSchema.js'

// Count and page in one snapshot. Product tokens must all match the same line.
export async function searchSupplyInvoices(query: SupplyInvoiceListQuery, tenantId: string) {
  const { page, per_page } = query
  const term = query.search!.trim().toLocaleLowerCase('uk-UA')
  const tokens = term.split(/\s+/)
  const { rows } = await pool.query(`
    WITH candidates AS (
      SELECT v.id, v.created_at,
        CASE WHEN lower(trim(v.invoice_number)) = $2 THEN 0
             WHEN ltrim($2,' №#') ~ '^[0-9]+$' AND ltrim(trim(v.invoice_number),' №#') ~ '^[0-9]+$'
              AND ltrim(ltrim(trim(v.invoice_number),' №#'),'0')=ltrim(ltrim($2,' №#'),'0') THEN 1
             ELSE 2 END AS priority,
        strpos(lower(v.invoice_number), $2)>0 OR strpos(lower(s.name), $2)>0 AS header_hit
      FROM supply_invoices v
      LEFT JOIN suppliers s ON s.id=v.supplier_id AND s.tenant_id=v.tenant_id
      WHERE v.tenant_id=$1 AND v.deleted_at IS NULL AND ($3::text IS NULL OR v.status::text=$3)
        AND ($4::uuid IS NULL OR v.supplier_id=$4)
    ), hits AS (
      SELECT c.id,c.created_at,c.priority FROM candidates c
      WHERE c.header_hit OR c.priority < 2 OR EXISTS (
        SELECT 1 FROM supply_invoice_items i
        JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
        WHERE i.invoice_id=c.id AND i.tenant_id=$1
          AND NOT EXISTS (
            SELECT 1 FROM unnest($5::text[]) t(term)
            WHERE strpos(lower(coalesce(p.name,'')), t.term)=0
              AND strpos(lower(coalesce(p.sku,'')), t.term)=0
              AND strpos(lower(coalesce(p.barcode,'')), t.term)=0
          )
      )
    ), slice AS (
      SELECT * FROM hits ORDER BY priority,created_at DESC,id DESC LIMIT $6 OFFSET $7
    )
    SELECT (SELECT count(*)::int FROM hits) AS total,
      coalesce(json_agg(to_jsonb(v) || jsonb_build_object('supplier', CASE WHEN s.id IS NULL THEN NULL
        ELSE jsonb_build_object('id',s.id,'name',s.name) END) ORDER BY h.priority,h.created_at DESC,h.id DESC),'[]') AS data
    FROM slice h JOIN supply_invoices v ON v.id=h.id AND v.tenant_id=$1
    LEFT JOIN suppliers s ON s.id=v.supplier_id AND s.tenant_id=v.tenant_id
  `, [tenantId, term, query.status ?? null, query.supplier_id ?? null, tokens, per_page, (page - 1) * per_page])
  const { data, total } = rows[0]
  return { data, pagination: { page, per_page, total, total_pages: Math.ceil(total / per_page) } }
}
