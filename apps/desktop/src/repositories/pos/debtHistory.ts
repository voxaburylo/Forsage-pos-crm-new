import type { LocalDatabase } from '../../db/localDatabase'
import type { HistoryOptions } from '../customerHistory'

// Кожна подія відображається один раз. Рух готівки при погашенні не є другим платежем.
// Оплату без sale_id залишаємо на клієнті. Розбивати її між чеками заднім числом не можна.
export function debtHistory(db:LocalDatabase, tenant:string, customer:string, options:HistoryOptions, limit:number, offset:number) {
  const rows = db.prepare(`
    WITH client_sales AS (
      SELECT id, tenant_id, sale_number, completed_at, debt_amount FROM sales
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
        -json_extract(after_json,'$.amount'),created_at,json_extract(after_json,'$.method'),json_extract(after_json,'$.debt_balance'),json_extract(after_json,'$.reason')
      FROM audit_log WHERE tenant_id=? AND entity_id=? AND entity_type='customer' AND action='customer.debt_paid'
      UNION ALL
      SELECT 'adjustment:'||event_id,NULL,'adjustment',json_extract(after_json,'$.amount'),created_at,
        NULL,json_extract(after_json,'$.balance_after'),json_extract(after_json,'$.reason')
      FROM audit_log WHERE tenant_id=? AND entity_id=? AND entity_type='customer' AND action='customer.debt_adjusted'
    )
    SELECT e.id,e.event,e.created_at,e.amount,e.method,e.balance_after,e.reason,s.id sale_id,s.sale_number,
      (SELECT group_concat(COALESCE(NULLIF(si.description,''),p.name,'Товар') || ' × ' || (si.qty+0),' · ')
        FROM sale_items si LEFT JOIN products p ON p.tenant_id=si.tenant_id AND p.id=si.product_id
        WHERE si.sale_id=s.id AND si.tenant_id=s.tenant_id AND si.deleted_at IS NULL) products,
      (SELECT u.full_name FROM audit_log a JOIN staff_users u ON u.id=a.user_id AND u.tenant_id=a.tenant_id
        WHERE a.event_id=substr(e.id,instr(e.id,':')+1) AND a.tenant_id=? AND a.entity_id=?) staff,
      (SELECT o.order_number FROM customer_orders o WHERE o.tenant_id=? AND o.customer_id=?
        AND o.sale_id=s.id AND o.deleted_at IS NULL ORDER BY o.id LIMIT 1) order_number
    FROM entries e LEFT JOIN client_sales s ON s.id=e.sale_id
    WHERE (? IS NULL OR e.created_at>=?) AND (? IS NULL OR e.created_at<=?)
    ORDER BY e.created_at DESC,e.id DESC LIMIT ? OFFSET ?
  `).all(tenant,customer,tenant,tenant,customer,tenant,customer,tenant,customer,tenant,customer,options.from || null,options.from || null,
    options.to || null,options.to || null,limit+1,offset) as {id:string;amount:number;event:string}[]
  if (rows.some(row => !Number.isSafeInteger(row.amount) ||
    (row.event === 'adjustment' ? row.amount === 0 : row.event === 'issue' ? row.amount <= 0 : row.amount >= 0)))
    throw Error('Звірте суму операції в історії боргу клієнта.')
  const data=rows.slice(0,limit).map(row=>{
    if (row.event!=='payment') return row
    const allocations=db.prepare(`SELECT s.id, s.sale_number AS number, part.value AS amount
      FROM audit_log a JOIN json_each(a.after_json,'$.allocations') part
      JOIN sales s ON s.id=part.key AND s.customer_id=a.entity_id AND s.tenant_id=a.tenant_id
      WHERE a.tenant_id=? AND a.entity_id=? AND a.event_id=?`).all(tenant,customer,row.id.slice(8))
    return allocations.length ? {...row,allocations} : row
  })
  return {data,has_more:rows.length>limit}
}
