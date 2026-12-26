import { formatDateTime, formatMoney } from '@/lib/utils'
import { PAY_LABEL } from './paymentNames'
import { saleGoods } from '@/features/sales/saleView'
import type { SaleItem } from '@/types/sale'

export interface FoundSale {
  id: string
  sale_number: string
  total: number
  status: string
  completed_at?: string
  payment_method?: string
  customer?: { full_name?: string | null; phone?: string } | null
  sale_items?: SaleItem[]
}

/** Кілька знайдених чеків: час, оплата й товари — інакше два чеки за той самий день не розрізнити (п. 23 огляду каси). */
export function ReturnCandidates({ sales, total = sales.length, hint, query, onSelect }: { sales: FoundSale[]; total?: number; hint: string; query?: string; onSelect: (sale: FoundSale) => void }) {
  return (
    <div className="mt-3 divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200" data-return-candidates>
      <p className="bg-gray-50 px-4 py-2 text-xs text-gray-600">
        {total > sales.length ? `Показано ${sales.length} останніх із ${total} — допишіть слово, номер чи телефон, щоб знайти свій:` : hint || `Знайдено чеків: ${sales.length} — оберіть потрібний:`}
      </p>
      {sales.map((sale) => {
        const goods = saleGoods(sale.sale_items, query)
        const details = [sale.completed_at ? formatDateTime(sale.completed_at) : '', sale.payment_method ? PAY_LABEL[sale.payment_method] ?? sale.payment_method : '',
          sale.customer?.full_name || sale.customer?.phone || ''].filter(Boolean)
        return (
          <button key={sale.id} type="button" onClick={() => onSelect(sale)}
            className="flex w-full items-start justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-yellow-50">
            <span className="min-w-0">
              <span className="font-mono font-semibold text-yellow-700">#{sale.sale_number}</span>
              <span className="text-gray-600"> · {details.join(' · ')}</span>
              {goods && <span className="mt-0.5 flex items-end gap-1.5 text-gray-800"><span className="line-clamp-2 min-w-0 break-words">{goods.first}</span>{goods.more > 0 && <span className="shrink-0 whitespace-nowrap text-gray-500">+ ще {goods.more}</span>}</span>}
            </span>
            <span className="shrink-0 font-semibold text-gray-700">{formatMoney(sale.total)}</span>
          </button>
        )
      })}
    </div>
  )
}
