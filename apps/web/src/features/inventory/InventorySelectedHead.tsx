import { formatMoney } from '@/lib/utils'
import { useState } from 'react'
import type { Product } from '@/types/product'
import { InventoryFullCard } from './InventoryFullCard'

/** Товар, вибраний у ревізії, — те, що показує екран (винесено з ActiveSession.tsx 01.12.2026, файл понад 2 000 рядків). */
export interface InventorySelectedInfo {
  id: string; name: string; sku?: string | null; barcode?: string | null; storage_bin?: string | null; unit?: string | null
  qty_on_hand?: number | null; purchase_price?: number | null; retail_price: number
  inventory_item?: { expected_stock?: number | null; counted_stock?: number | null } | null
}

/** Шапка вибраного товару: назва, коди, залишки, ціни, «вже рахували» і згорнута повна картка товару. */
export function InventorySelectedHead({ selected, onClose, onCardSaved, busy, onBusy }: {
  selected: InventorySelectedInfo
  busy: boolean
  onBusy: (busy: boolean) => void
  onClose: () => void
  /** Повну картку збережено — екран оновлює ціни й назву вибраного товару. */
  onCardSaved: (product: Product) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className="border-b border-gray-100 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-gray-900">{selected.name}</h2>
            <p className="mt-1 font-mono text-xs text-gray-500">
              {selected.sku}{selected.barcode ? ` · ${selected.barcode}` : ''}
            </p>
            {selected.storage_bin && <p className="mt-1 text-xs text-blue-600">Комірка: {selected.storage_bin}</p>}
          </div>
          <button disabled={busy} onClick={onClose} className="text-sm text-gray-600 hover:text-gray-700">Закрити</button>
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-5">
        <div className="rounded-xl bg-gray-50 p-3 sm:col-span-2">
          <p className="text-xs text-gray-500">Штрихкод</p>
          <p className="mt-1 truncate font-mono text-base font-bold text-gray-900 select-all">
            {selected.barcode || 'не задано'}
          </p>
        </div>
        <div className="rounded-xl bg-gray-50 p-3">
          <p className="text-xs text-gray-500">У програмі на старті</p>
          <p className="mt-1 text-lg font-bold">{selected.inventory_item?.expected_stock ?? selected.qty_on_hand ?? 0} {selected.unit}</p>
        </div>
        <div className="rounded-xl bg-blue-50 p-3">
          <p className="text-xs text-blue-600">Вже пораховано всіма</p>
          <p className="mt-1 text-lg font-bold text-blue-800">{selected.inventory_item?.counted_stock ?? 0} {selected.unit}</p>
        </div>
        <div className="rounded-xl bg-yellow-50 p-3">
          <p className="text-xs text-yellow-700">Закупка / продаж</p>
          <p className="mt-1 text-sm font-semibold text-yellow-900">{formatMoney(selected.purchase_price ?? 0)}</p>
          <p className="text-lg font-bold text-yellow-950">{formatMoney(selected.retail_price)}</p>
        </div>
      </div>
      {(selected.inventory_item?.counted_stock ?? 0) > 0 && (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Цей товар уже рахували. Додавайте кількість лише якщо це інша коробка, полиця або залишок, який ще не врахували.
        </div>
      )}
      <InventoryFullCard productId={selected.id} onSaved={onCardSaved}
        open={open} onOpen={setOpen} disabled={false} onBusy={onBusy} />
    </>
  )
}
