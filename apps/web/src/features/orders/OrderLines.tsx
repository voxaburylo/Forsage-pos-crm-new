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
  /** 10.12.2026: лише ці рядки (позиції одного авто, OrderCarSections.tsx); немає — усі. */
  indexes?: number[]
  /** Скільки позицій показано вище (попередні авто) — щоб номери йшли 1, 2, 3… згори донизу. */
  firstNumber?: number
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

export function OrderLines<T extends OrderLine>({ cardPct, items, indexes, firstNumber = 0, setItems, suppliers, markupOptions, showPurchase, onRemove, onReplace, onMarkup, onMarkupTable, onBuyCommitted, onNameCommitted, onSkuCommitted, onCreateSupplier }: Props<T>) {
  return (
    <div className="divide-y divide-gray-100" data-order-items-table>
      {/* 30.11.2026 (пакет Б, п. 9 і 11): рядок позиції — OrderLineRow.tsx (назва на всю ширину; на телефоні — два рядки й «ще»). */}
      {/* 10.12.2026: номер на екрані — за порядком показу (кілька авто: позиції йдуть групами), дії — за рядком у бланку. */}
      {(indexes ?? items.map((_, index) => index)).filter(idx => items[idx]).map((idx, shown) => ({ row: items[idx], idx, shown })).map(({ row, idx, shown }) => (
        <OrderLineRow key={row.id ?? row.local_key ?? idx} row={row} index={firstNumber + shown} cardPct={cardPct} suppliers={suppliers} markupOptions={markupOptions}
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
