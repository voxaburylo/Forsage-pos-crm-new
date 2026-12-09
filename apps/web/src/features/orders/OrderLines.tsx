import type { Dispatch, SetStateAction } from 'react'
import type { Product } from '@/types/product'
import { OrderLineRow, type OrderLine } from './OrderLineRow'
import { linesWithAnalogCard } from './orderLineAnalogs'
import { lineWithOurCard } from './orderLineSources'
import type { Supplier } from './SupplierQuickPicker'

/**
 * Перелік позицій бланка замовлення (04.12.2026; винесено з OrderFormPage.tsx за правилом власника 26.11 — файл понад
 * 1 500 рядків, а правка зачепила саме цей шматок: у рядку з'явився список «Де взяти»).
 */
interface Props<T extends OrderLine> {
  cardPct?: number
  items: T[]
  setItems: Dispatch<SetStateAction<T[]>>
  suppliers: Supplier[]
  markupOptions: number[]
  showPurchase: boolean
  onRemove: (index: number) => void
  onReplace: (index: number) => void
  onMarkup: (index: number, percent: number) => void
  onMarkupTable: (index: number) => void
  onBuyCommitted: (index: number, changed: boolean) => void
  onNameCommitted: (row: T, changed: boolean) => void
  onSkuCommitted: (row: T, changed: boolean) => void
  onCreateSupplier: (name: string) => Promise<Supplier | null>
}

export function OrderLines<T extends OrderLine>({ cardPct, items, setItems, suppliers, markupOptions, showPurchase, onRemove, onReplace, onMarkup, onMarkupTable, onBuyCommitted, onNameCommitted, onSkuCommitted, onCreateSupplier }: Props<T>) {
  return (
    <div className="divide-y divide-gray-100" data-order-items-table>
      {/* 30.11.2026 (пакет Б, п. 9 і 11): рядок позиції — OrderLineRow.tsx (назва на всю ширину; на телефоні — два рядки й «ще»). */}
      {items.map((row, idx) => (
        <OrderLineRow key={row.id ?? row.local_key ?? idx} row={row} index={idx} cardPct={cardPct} suppliers={suppliers} markupOptions={markupOptions}
          onPatch={patch => setItems(rows => rows.map((item, index) => index === idx ? { ...item, ...patch } : item))}
          onRemove={() => onRemove(idx)} onReplace={() => onReplace(idx)}
          onMarkup={percent => onMarkup(idx, percent)} onMarkupTable={() => onMarkupTable(idx)}
          onBuyCommitted={changed => onBuyCommitted(idx, changed)}
          onNameCommitted={changed => onNameCommitted(items[idx], changed)}
          onSkuCommitted={changed => onSkuCommitted(items[idx], changed)}
          onCreateSupplier={onCreateSupplier} showPurchase={showPurchase}
          onPickOurCard={(product: Product) => setItems(rows => lineWithOurCard(rows, idx, product))}
          onPickAnalogCard={(product: Product, code: string) => setItems(rows => linesWithAnalogCard(rows, idx, product, code))} />
      ))}
    </div>
  )
}
