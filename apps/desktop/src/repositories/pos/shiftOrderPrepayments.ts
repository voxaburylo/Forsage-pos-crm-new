import type { LocalDatabase } from '../../db/localDatabase'

/**
 * Замовлення у звіті зміни (22.12.2026, слово власника «так лиши але перевір і допрацюй»).
 * Гроші за замовлення рахує та зміна, де їх внесли, а виторг — та, де замовлення видали: так задумано.
 * Щоб цифри не збивали з пантелику, звіт називає обидві різниці:
 *  - paidEarlier — у «Продано» цієї зміни є видані замовлення, гроші за які внесли в інших змінах;
 *  - forLater — у «Отримано» цієї зміни є передоплати за замовлення, яких у цій зміні не видали.
 * Бонуси — не гроші в касі, їх тут немає.
 */
export function shiftOrderPrepayments(db: LocalDatabase, tenantId: string, shiftId: string): { paidEarlier: number; forLater: number } {
  const earlier = db.prepare(`
    SELECT COALESCE(SUM(p.amount), 0) AS amount
    FROM order_payments p
    JOIN customer_orders o ON o.id = p.order_id AND o.tenant_id = p.tenant_id
    JOIN sales s ON s.id = o.sale_id AND s.tenant_id = o.tenant_id
    WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.method <> 'bonus'
      AND s.shift_id = ? AND s.deleted_at IS NULL AND s.status IN ('completed', 'returned')
      AND (p.shift_id IS NULL OR p.shift_id <> s.shift_id)
  `).get(tenantId, shiftId) as { amount: number }
  const later = db.prepare(`
    SELECT COALESCE(SUM(p.amount), 0) AS amount
    FROM order_payments p
    JOIN customer_orders o ON o.id = p.order_id AND o.tenant_id = p.tenant_id
    WHERE p.tenant_id = ? AND p.shift_id = ? AND p.deleted_at IS NULL AND p.method <> 'bonus'
      AND NOT EXISTS (
        SELECT 1 FROM sales s WHERE s.id = o.sale_id AND s.tenant_id = o.tenant_id AND s.shift_id = p.shift_id
          AND s.deleted_at IS NULL AND s.status IN ('completed', 'returned')
      )
  `).get(tenantId, shiftId) as { amount: number }
  return { paidEarlier: Number(earlier.amount), forLater: Number(later.amount) }
}
