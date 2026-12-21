import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import type { InventoryItem } from './InventoryRow'
import { inventoryReviewRows } from './inventoryDelta'
import { formatMoney } from '@/lib/utils'
import { inventoryPage } from './inventoryPaging'
import { InventoryPager } from './InventoryPager'
import { visibleSku } from '@/features/products/visibleSku'

export function InventoryReview({ items, total, issues, completing, onClose, onApply }: {
  items: InventoryItem[]; total: number; issues: number; completing: boolean
  onClose: () => void; onApply: () => void
}) {
  const [page, setPage] = useState(0)
  const changes = useMemo(() => inventoryReviewRows(items), [items])
  const minus = changes.filter(row => row.delta < 0).length
  const plus = changes.filter(row => row.delta > 0).length
  const zeros = items.filter(row => Number(row.counted_stock) === 0).length
  const range = inventoryPage(changes.length, page)
  return <Modal open onClose={() => { if (!completing) onClose() }} title="Завершити ревізію" size="md">
    <div className="inv-review">
      <p className="text-sm text-gray-700">Пораховано <strong>{items.length}</strong> з {total}. Зміни залишків · <strong>{minus + plus}</strong>. Непораховані товари залишаться без змін.</p>
      {zeros > 0 && <p className="mt-1 text-sm font-medium text-gray-800">Пораховано з нульовим залишком · {zeros}</p>}
      {issues > 0 && <p className="mt-2 text-sm font-semibold text-amber-800">Розбіжностей цін — {issues}</p>}
      {changes.length > 0 && <>
        <div className="my-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold">
          <span className="text-red-700">Нестачі · {minus}</span>
          <span className="text-emerald-700">Надлишки · {plus}</span>
        </div>
        <div key={range.page} className="max-h-64 divide-y divide-gray-100 overflow-y-auto rounded-xl border border-gray-200">
          {changes.slice(range.start, range.end).map(row => <div key={row.id} className="flex items-center gap-2 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{row.name}<div className="font-mono text-xs text-gray-500">{visibleSku(row.sku)}</div>
              {row.price && <p className="text-amber-800">Картка {formatMoney(row.price.card)} · цінник {formatMoney(row.price.shelf)}</p>}
            </div>
            {row.delta !== 0 && <div className="text-right tabular-nums">
              <div>{row.was} → {row.now} {row.unit}</div>
              <strong className={row.delta < 0 ? 'text-red-700' : 'text-emerald-700'}>{row.delta > 0 ? '+' : ''}{row.delta}</strong>
            </div>}
          </div>)}
        </div>
        <InventoryPager total={changes.length} page={page} onChange={setPage} />
        {minus > 0 && <p className="mt-2 flex items-center gap-2 text-xs text-red-700"><AlertTriangle size={15} />Перевірте зменшення залишків перед записом.</p>}
      </>}
      <div className="sticky bottom-0 mt-3 border-t border-gray-100 bg-white py-3">
        <p className="mb-2 text-sm text-gray-700">Застосувати залишки й завершити ревізію?</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={completing} onClick={onClose}>Ні</Button>
          <Button onClick={onApply} loading={completing} icon={<CheckCircle size={16} />}>Так, завершити</Button>
        </div>
      </div>
    </div>
  </Modal>
}
