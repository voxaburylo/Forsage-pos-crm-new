import { formatMoney } from '@/lib/utils'
import type { OrderLine } from './OrderLineRow'
import { lineChange } from './useOrderLineReview'

export function OrderLineChange({ row, showPurchase, summary }: {
  row: OrderLine
  showPurchase: boolean
  summary?: boolean
}) {
  const change = lineChange(row, showPurchase)
  if (!change) return null
  const { replacement, cost, delta } = change
  return (
    <p data-order-line-change className="mt-1 break-words text-sm tabular-nums text-slate-700 lg:ml-7">
      {replacement ? <><b>{replacement[0]} → {replacement[1]}</b> · </> : summary && <b>{row.sku || row.name} · </b>}
      {cost && <>Закупка {formatMoney(cost[0])} → {formatMoney(cost[1])} · </>}
      {delta ? <>За позицію <b>{delta > 0 ? '+' : '−'}{formatMoney(Math.abs(delta))}</b></> : 'Сума для клієнта без змін'}
    </p>
  )
}
