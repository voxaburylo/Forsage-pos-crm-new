import type { LocalDatabase } from '../../db/localDatabase'
import { allocateRefundPool, type ReturnableSaleItemRow } from './posShared'

type Receipt = { id: string; customer_id?: string | null; discount: number }

// A POS spend links to a receipt. Order prepayments link to the order instead.
// Use one source and never treat an ordinary price discount as a bonus payment.
export function spentBonusShares(db: LocalDatabase, tenant: string, sale: Receipt, rows: ReturnableSaleItemRow[]) {
  if (!sale.customer_id || !sale.discount) return new Map<string, number>()
  const amounts = db.prepare(`
    SELECT (SELECT COALESCE(SUM(-amount),0) FROM bonus_transactions
              WHERE tenant_id=? AND customer_id=? AND source_sale_id=? AND transaction_type='spend'
                AND amount<0 AND deleted_at IS NULL) AS receipt,
           (SELECT COALESCE(SUM(p.amount),0) FROM order_payments p
              JOIN customer_orders o ON o.id=p.order_id AND o.tenant_id=p.tenant_id
              WHERE o.tenant_id=? AND o.customer_id=? AND o.sale_id=? AND o.deleted_at IS NULL
                AND p.method='bonus' AND p.deleted_at IS NULL) AS prepaid
  `).get(tenant, sale.customer_id, sale.id, tenant, sale.customer_id, sale.id) as {receipt:number; prepaid:number}
  const spent = amounts.prepaid || amounts.receipt
  if (!spent) return new Map<string, number>()
  if (spent > sale.discount || !Number.isSafeInteger(spent) || spent < 0
    || (amounts.prepaid && amounts.receipt && amounts.prepaid !== amounts.receipt)) {
    throw new Error('Сума сплачених бонусів не збігається з чеком. Звірте оплату.')
  }
  // Deposits on old parts are refunded separately and cannot earn a bonus refund.
  const shares = allocateRefundPool(spent, rows.map(row => ({ ...row, core_deposit_amount: 0 })))
  if (shares.productRefundPool !== spent) throw new Error('Перевірте суму бонусів та знижки в чеку.')
  return shares.lineRefunds
}

// Round cumulative quantities so the final unit exactly closes the line.
export function bonusForQuantity(line: {bonus_total?:number; qty:number; already_returned_qty:number}, qty: number) {
  const bonus = line.bonus_total ?? 0
  if (!bonus) return 0
  const units = Math.round(line.qty * 1000)
  const before = Math.round(line.already_returned_qty * 1000)
  const after = Math.min(units, before + Math.round(qty * 1000))
  return Math.round(bonus * after / units) - Math.round(bonus * before / units)
}

export type BankMethod = 'card' | 'transfer'
export function originalBankMethod(sale: {cash_amount:number; card_amount:number; transfer_amount:number}): BankMethod | null {
  if (sale.cash_amount > 0 || (sale.card_amount > 0 && sale.transfer_amount > 0)) return null
  return sale.card_amount > 0 ? 'card' : sale.transfer_amount > 0 ? 'transfer' : null
}

export function settlementNote(offset: number, cash: number, bank: number, method: BankMethod | null, bonus: number) {
  const parts: string[] = []
  if (cash || bank) parts.push('Залік боргу ' + (offset / 100).toFixed(2) + ' грн')
  if (cash) parts.push('готівкою ' + (cash / 100).toFixed(2) + ' грн')
  if (bank) parts.push((method === 'card' ? 'на картку ' : 'переказом ') + (bank / 100).toFixed(2) + ' грн')
  if (bonus) parts.push('відновлено бонусів на ' + (bonus / 100).toFixed(2) + ' грн')
  return parts.join(', ')
}
