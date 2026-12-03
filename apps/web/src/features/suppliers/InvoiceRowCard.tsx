import { lazy, Suspense, useRef, useState } from 'react'
import { ClipboardList } from 'lucide-react'
import { Modal } from '@/components/ui'
import type { Product } from '@/types/product'
import type { LineItem } from './invoiceFormModel'
import { cardInitialFromRow, rowHasCard } from './invoiceRowCardModel'

// Повна картка підвантажується, лише коли її відкрили: накладна лишається швидкою.
const ProductEditor = lazy(() => import('@/features/products/ProductFormPage').then(module => ({ default: module.ProductEditor })))

/**
 * Кнопка «Картка» в рядку накладної (03.12.2026, слово власника: картка товару — і в поступленні товарів, «там, де я вписую
 * крос-номери, характеристики, типи, колір, акумулятори, лампочки»). Усередині — та сама картка, що в «Товарах» і в ревізії
 * (ProductEditor): поля, фото, опис, характеристики, крос-номери, права ті самі; зберігає її кнопка самої картки.
 * Новий товар: картка створюється з уже вписаного в рядок, кількість 0 (її додасть накладна), рядок привʼязується до неї.
 */
export function InvoiceRowCard({ item, disabled, onSaved, compact = false }: {
  item: LineItem; disabled?: boolean; onSaved: (product: Product) => void; compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const busy = useRef(false)
  const existing = rowHasCard(item)
  const close = () => {
    if (busy.current && !window.confirm('Зміни в картці не збережено. Закрити картку?')) return
    busy.current = false
    setOpen(false)
  }
  return (
    <>
      <button type="button" data-invoice-row-card={item.client_key} disabled={disabled} onClick={() => setOpen(true)}
        title={existing ? 'Уся картка товару: фото, опис, характеристики, крос-номери' : 'Створити картку зараз: крос-номери, характеристики, фото, опис'}
        className={(compact ? 'min-h-10 px-3 text-sm ' : 'px-1.5 py-0.5 text-xs ')
          + 'inline-flex shrink-0 items-center gap-1 rounded border border-gray-200 bg-white font-medium text-gray-700 hover:border-yellow-400 hover:bg-yellow-50 disabled:opacity-40'}>
        <ClipboardList size={compact ? 16 : 13} aria-hidden />
        {existing ? 'Картка' : 'Створити картку'}
      </button>
      <Modal open={open} onClose={close} title={existing ? 'Картка товару' : 'Нова картка товару'} size="xl">
        {/* Вікно — портал, але події React ідуть і крізь портал: «Зберегти» картки не повинно надіслати саму накладну. */}
        <div onSubmit={event => event.stopPropagation()} data-invoice-row-card-dialog>
          {!existing && (
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Картку буде створено зараз із кількістю 0 — кількість додасть ця накладна, коли її проведуть. Назва, артикул, штрихкод і ціни взяті з рядка.
            </p>
          )}
          <Suspense fallback={<p className="py-6 text-center text-sm text-gray-500">Завантаження картки…</p>}>
            <ProductEditor embedded wide productId={existing ? item.product_id : 'new'} initial={existing ? undefined : cardInitialFromRow(item)}
              onBusyChange={value => { busy.current = value }}
              onCancel={() => { busy.current = false; setOpen(false) }}
              onSaved={product => { busy.current = false; setOpen(false); onSaved(product) }} />
          </Suspense>
        </div>
      </Modal>
    </>
  )
}
