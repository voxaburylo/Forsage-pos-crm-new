import { formatDateTime, formatMoney } from '@/lib/utils'
import type { Sale } from '@/types/sale'
import { saleLineLabel } from './saleLineLabel'

const METHOD: Record<string, string> = { cash: 'готівкою', terminal: 'безготівково', debt_reduction: 'у рахунок боргу', credit: 'на рахунок клієнта' }

/** Що, скільки і як повернули за чеком (26.12.2026, п. 8: раніше було видно лише дату й суму). */
export function SaleReturns({ sale }: { sale: Sale }) {
  if (!sale.returns?.length) return null
  const names = new Map((sale.sale_items ?? []).map(item => [item.id, saleLineLabel(item)]))
  return (
    <section className="space-y-2 rounded-xl border border-red-100 bg-red-50/40 p-3" data-sale-returns>
      <h3 className="text-xs font-semibold uppercase text-red-700">Повернення по чеку</h3>
      {sale.returns.map(entry => <div key={entry.id} className="text-xs">
        <div className="flex flex-wrap justify-between gap-2">
          <span className="font-medium">{formatDateTime(entry.created_at)} — {formatMoney(entry.refund_kopecks)}{METHOD[entry.refund_method] ? ' ' + METHOD[entry.refund_method] : ''}</span>
          <span>{entry.fiscal_number ? `ФН ${entry.fiscal_number}` : 'без фіск. чека'}</span>
        </div>
        {entry.items?.map((item, index) => <p key={index} className="mt-0.5 break-words text-gray-700">{names.get(item.sale_item_id ?? '') ?? 'Товар'} × {item.quantity}</p>)}
      </div>)}
    </section>
  )
}
