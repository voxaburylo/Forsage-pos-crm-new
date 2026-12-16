import { Link } from 'react-router-dom'
import type { CustomerOrder } from './orderApi'

export function OrderSplitLinks({ order }: { order: Pick<CustomerOrder, 'id' | 'split_origin' | 'split_rest'> }) {
  const refs = [order.split_origin, order.split_rest]
  if (!refs.some(row => row && row.id !== order.id)) return null
  return <div className="flex flex-wrap gap-x-4 text-sm font-medium" data-split-links>
    {refs.map((row, i) => {
      if (!row?.id || row.id === order.id) return null
      const state = row.status === 'canceled' ? ' · скасовано' : i && row.status === 'completed' ? ' · видано' : ''
      return <Link key={i} to={'/orders/'+encodeURIComponent(row.id)}
        className="inline-flex min-h-11 items-center text-slate-800 underline decoration-slate-300 underline-offset-4 hover:text-blue-800 md:min-h-9">
        {i === 0 ? 'З замовлення' : 'Залишок'} №{row.order_number}{state}
      </Link>
    })}
  </div>
}
