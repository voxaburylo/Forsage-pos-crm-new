import { lazy, Suspense, useState } from 'react'
import type { Product } from '@/types/product'

// Повна картка товару підвантажується, лише коли її розгорнули: ревізія лишається швидкою.
const ProductEditor = lazy(() => import('@/features/products/ProductFormPage').then(module => ({ default: module.ProductEditor })))

/**
 * Повна картка товару прямо в ревізії (01.12.2026, слово власника: «через інвентаризацію редагувати товар повністю, тільки
 * щоб це не заважало — як випадаюче меню: усі характеристики, фото, опис і все, що можна прикріпити до товару»).
 * Згорнуто, доки не натиснули. Усередині — та сама картка, що в «Товарах» (ProductEditor), тож поля, фото, характеристики,
 * правила цін і права ті самі; зберігає її кнопка самої картки.
 */
export function InventoryFullCard({ productId, onSaved, open, disabled, onOpen, onBusy }: {
  productId: string; onSaved: (product: Product) => void
  open: boolean; disabled: boolean; onOpen: (open: boolean) => void; onBusy: (busy: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  function busyChange(value: boolean) {
    if (busy === value) return
    setBusy(value)
    onBusy(value)
  }
  return (
    <div className="mt-3 rounded-xl border border-gray-200" data-inventory-full-card>
      <button type="button" disabled={busy || disabled} onClick={() => onOpen(!open)} aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm font-semibold text-gray-800 hover:bg-gray-50">
        <span>{open ? '▾' : '▸'} Уся картка товару</span>
      </button>
      {busy && <p data-inventory-review="card" tabIndex={-1} role="status" className="inv-review bg-amber-50 p-2 text-sm text-amber-900">
        Збережіть або скасуйте зміни в картці.
      </p>}
      {open && (
        <div className="border-t border-gray-100 p-3">
          <Suspense fallback={<p className="py-4 text-center text-sm text-gray-500">Завантаження картки…</p>}>
            <ProductEditor key={productId} embedded productId={productId} onSaved={onSaved} onBusyChange={busyChange} />
          </Suspense>
        </div>
      )}
    </div>
  )
}
