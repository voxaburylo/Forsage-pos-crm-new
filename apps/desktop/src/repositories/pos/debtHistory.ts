import type { LocalDatabase } from '../../db/localDatabase'
import type { HistoryOptions } from '../customerHistory'

// Кожна подія відображається один раз. Рух готівки при погашенні не є другим платежем.
// Оплату без sale_id залишаємо на клієнті. Розбивати її між чеками заднім числом не можна.
export function debtHistory(db:LocalDatabase, tenant:string, customer:string, options:HistoryOptions, limit:number, offset:number) {
  const rows = db.prepare(`
    WITH client_sales AS (
      SELECT id, sale_number, completed_at, debt_amount FROM sales
      WHERE tenant_id=? AND customer_id=? AND deleted_at IS NULL AND status IN ('completed','returned')
    ), entries AS (
      SELECT 'sale:'||id id, id sale_id, 'issue' event, debt_amount amount,
        completed_at created_at, NULL method, NULL balance_after, NULL reason
      FROM client_sales WHERE debt_amount>0
      UNION ALL
      SELECT 'return:'||r.id,r.sale_id,'return',
        -(r.refund_kopecks - COALESCE(r.bank_remainder,0) - COALESCE(c.amount,0)),
        r.created_at,NULL,NULL,NULL
      FROM customer_returns r JOIN client_sales s ON s.id=r.sale_id
      LEFT JOIN cash_operations c ON c.tenant_id=r.tenant_id AND c.id=r.id AND c.type='cash_out' AND c.deleted_at IS NULL
      WHERE r.tenant_id=? AND r.status='completed' AND r.deleted_at IS NULL AND r.refund_method='debt_reduction'
      UNION ALL
      SELECT 'payment:'||event_id, json_extract(after_json,'$.sale_id'),'payment',
        -json_extract(after_json,'$.amount'),created_at,json_extract(after_json,'$.method'),json_extract(after_json,'$.debt_balance'),NULL
      FROM audit_log WHERE tenant_id=? AND entity_id=? AND entity_type='customer' AND action='customer.debt_paid'
      UNION ALL
      SELECT 'adjustment:'||event_id,NULL,'adjustment',json_extract(after_json,'$.amount'),created_at,
        NULL,json_extract(after_json,'$.balance_after'),json_extract(after_json,'$.reason')
      FROM audit_log WHERE tenant_id=? AND entity_id=? AND entity_type='customer' AND action='customer.debt_adjusted'
    )
    SELECT e.id,e.event,e.created_at,e.amount,e.method,e.balance_after,e.reason,s.id sale_id,s.sale_number,
      (SELECT o.order_number FROM customer_orders o WHERE o.tenant_id=? AND o.customer_id=?
        AND o.sale_id=s.id AND o.deleted_at IS NULL ORDER BY o.id LIMIT 1) order_number
    FROM entries e LEFT JOIN client_sales s ON s.id=e.sale_id
    WHERE (? IS NULL OR e.created_at>=?) AND (? IS NULL OR e.created_at<=?)
    ORDER BY e.created_at DESC,e.id DESC LIMIT ? OFFSET ?
  `).all(tenant,customer,tenant,tenant,customer,tenant,customer,tenant,customer,options.from || null,options.from || null,
    options.to || null,options.to || null,limit+1,offset) as {id:string;amount:number;event:string}[]
  if (rows.some(row => !Number.isSafeInteger(row.amount) ||
    (row.event === 'adjustment' ? row.amount === 0 : row.event === 'issue' ? row.amount <= 0 : row.amount >= 0)))
    throw Error('Звірте суму операції в історії боргу клієнта.')
  return {data:rows.slice(0,limit),has_more:rows.length>limit}
}
