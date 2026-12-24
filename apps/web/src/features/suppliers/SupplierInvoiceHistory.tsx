import { useEffect, useState } from 'react'
import { Badge, Card } from '@/components/ui'
import { formatDate, formatMoney } from '@/lib/utils'
import type { SupplyInvoice } from '@/types/supplier'
import { supplierApi } from './supplierApi'
import { useSupplierAdvance } from './supplierAdvance'

const labels = { draft: 'Чернетка', posted: 'Проведено', cancelled: 'Скасовано' } as const
const colors = { draft: 'yellow', posted: 'green', cancelled: 'red' } as const

export function SupplierInvoiceHistory({ supplierId, open }: { supplierId: string; open: (path: string) => void }) {
  const [rows, setRows] = useState<SupplyInvoice[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const advance = useSupplierAdvance(supplierId, retry).amount
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    setRows([])
    setTotal(0)
    async function load() {
      const entries = new Map<string, SupplyInvoice>()
      for (let page = 1; ; page++) {
        const result = await supplierApi.listInvoices({ supplier_id: supplierId, page, per_page: 100 })
        if (cancelled) return
        const before = entries.size
        for (const row of result.data) entries.set(row.id, row)
        const count = result.pagination?.total ?? entries.size
        setRows([...entries.values()])
        setTotal(count)
        if (entries.size >= count) return
        if (entries.size === before || page >= result.pagination.total_pages) throw new Error('Incomplete history')
      }
    }
    void load().catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [supplierId, retry])

  return <Card padding="none">
    {advance > 0 && <p className="border-b bg-green-50 px-3 py-2 text-sm text-green-900">Аванс у постачальника <strong className="whitespace-nowrap">{formatMoney(advance)}</strong>. Зарахується в наступну накладну.</p>}
    <div className="border-b px-3 py-2 text-sm text-gray-600" role="status">
      {failed ? <button onClick={() => setRetry(x => x + 1)} className="font-semibold text-red-700">Завантажено не все ({rows.length} з {total}). Повторити</button>
        : loading ? 'Завантаження… ' + rows.length + (total ? ' з ' + total : '') : rows.length ? 'Усього накладних: ' + rows.length : 'Накладних поки немає'}
    </div>
    {rows.map(row => {
      const debt = row.status === 'posted' ? row.total - (row.paid_amount ?? 0) : 0
      const time = new Date(row.created_at).toLocaleTimeString('uk-UA', {hour:'2-digit',minute:'2-digit'})
      const date = formatDate(row.created_at) + ' · ' + time
      const path = row.id.startsWith('local-draft:') ? '/suppliers/invoices/new?resume=' + row.id.slice('local-draft:'.length)
        : '/suppliers/invoices/' + row.id + (row.status === 'draft' ? '/edit' : '')
      return <button key={row.id} type="button" aria-label={row.invoice_number || date + ', ' + formatMoney(row.total)}
        onClick={() => open(path)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-gray-100 p-3 text-left hover:bg-yellow-50 focus-visible:bg-yellow-50">
        <span className="min-w-0">
          <span className="block text-xs text-gray-600">{date}</span>
          {row.invoice_number && <span className="block break-all text-sm font-semibold">{row.invoice_number}</span>}
          <Badge color={colors[row.status]}>{labels[row.status]}</Badge>
        </span>
        <span className="text-right text-sm font-semibold tabular-nums">
          {formatMoney(row.total)}
          {debt > 0 && <span className="block text-xs text-red-700">Борг {formatMoney(debt)}</span>}
        </span>
      </button>
    })}
  </Card>
}
