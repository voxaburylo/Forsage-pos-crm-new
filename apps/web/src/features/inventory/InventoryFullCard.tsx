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
export function InventoryFullCard({ productId, onSaved }: { productId: string; onSaved: (product: Product) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-3 rounded-xl border border-gray-200" data-inventory-full-card>
      <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-left text-sm font-semibold text-gray-800 hover:bg-gray-50">
        <span>{open ? '▾' : '▸'} Уся картка товару</span>
        <span className="text-xs font-normal text-gray-500">фото, опис, характеристики, категорія, бренд…</span>
      </button>
      {open && (
        <div className="border-t border-gray-100 p-3">
          <Suspense fallback={<p className="py-4 text-center text-sm text-gray-500">Завантаження картки…</p>}>
            <ProductEditor key={productId} embedded productId={productId} onSaved={onSaved} />
          </Suspense>
        </div>
      )}
    </div>
  )
}
