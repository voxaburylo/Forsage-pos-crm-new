import type { LocalDatabase } from '../../db/localDatabase'
import { cashSum } from '../cashBalance'
import { manualDebt, outstanding } from './debtReceipts'

type DebtDocument = {
  sale_id: string
  sale_number: string
  order_number: string | null
  issued_at: string | null
}
type OpenDebtRow =
  | (DebtDocument & { kind: 'receipt'; amount: number })
  | { kind: 'manual' | 'unallocated'; amount: number }

/**
 * Read the same unpaid portions used at the till. Historic debt on the order
 * does not reflect repayments. A correction hold can be a lower bound on more
 * than one receipt, so never publish those bounds as an exact allocation.
 */
export function openDebt(db: LocalDatabase, tenant: string, customer: string) {
  return db.readSnapshot(() => {
    const account = db.prepare(`SELECT debt_balance FROM customers
      WHERE tenant_id=? AND id=? AND deleted_at IS NULL`).get(tenant, customer) as { debt_balance: number } | undefined
    if (!account || !Number.isSafeInteger(account.debt_balance) || account.debt_balance < 0)
      throw Error('Звірте борг у картці клієнта.')
    const balance = account.debt_balance
    const data: OpenDebtRow[] = []
    const result = { customer_id: customer, balance, data, has_more: false }
    if (!balance) return result
    const receipts = outstanding(db, tenant, customer)
    const total = receipts.reduce((sum, row) => cashSum(sum, row.unpaid), 0)
    const manual = manualDebt(db, tenant, customer)
    if (cashSum(total, manual) !== balance) {
      // Partial historic payments may have no receipt ID. Never subtract them
      // from an arbitrary sale or attribute an opening balance to an order.
      if (!total && manual > 0 && manual < balance) data.push({kind: 'manual', amount: manual})
      data.push({kind: 'unallocated', amount: balance - (data[0]?.amount ?? 0)})
      return result
    }
    if (receipts.length) {
      const rows = db.prepare(`
        SELECT s.id AS sale_id, s.sale_number, COALESCE(s.completed_at,s.created_at) AS issued_at,
          CASE WHEN count(o.id)=1 THEN coalesce(cast(o.order_number AS TEXT),o.kp_number) END AS order_number
        FROM json_each(?) ids JOIN sales s ON s.id=ids.value
        LEFT JOIN customer_orders o ON o.tenant_id=s.tenant_id AND o.customer_id=s.customer_id
          AND o.sale_id=s.id AND o.deleted_at IS NULL
        WHERE s.tenant_id=? AND s.customer_id=? AND s.deleted_at IS NULL
        GROUP BY s.id
      `).all(JSON.stringify(receipts.map(row => row.id)), tenant, customer) as DebtDocument[]
      const info = new Map(rows.map(row => [row.sale_id, row]))
      for (const { id, unpaid } of receipts) {
        const doc = info.get(id)
        if (!doc) throw Error('Не вдалося звірити чеки клієнта.')
        data.push({kind: 'receipt', ...doc, amount: unpaid})
      }
    }
    if (manual > 0) data.push({kind: 'manual', amount: manual})
    return result
  })
}
