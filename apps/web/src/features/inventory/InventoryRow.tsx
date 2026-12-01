import { memo } from 'react'
import { Printer, Trash2 } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { InventoryQuantityInput, type InventoryQuantityDraft, type InventoryQuantitySaved } from './InventoryQuantityInput'
import { InventoryProductInput, type InventoryProductDraft, type InventoryProductField } from './InventoryProductInput'
import { InventoryFullCard } from './InventoryFullCard'

// 01.12.2026: рядок ревізії винесено з ActiveSession.tsx (файл майже 2 000 рядків, правило власника 26.11.2026),
// щоб додати в нього повну картку товару: раніше вона висіла на «вибраному товарі», якого скан не вибирав, — її не було видно.
export interface ProductInfo {
  id: string
  sku: string
  name: string
  barcode: string | null
  unit: string
  qty_on_hand?: number
  retail_price: number
  purchase_price?: number
  storage_bin?: string | null
  inventory_item?: {
    id: string
    expected_stock: number
    counted_stock: number
    price_checked: boolean
    observed_retail_price: number | null
  } | null
}

export interface InventoryItem {
  id: string
  edit_revision?: string
  product_id: string
  expected_stock: number
  counted_stock: number
  price_checked: boolean
  observed_retail_price: number | null
  updated_at: string
  first_counted_at: string | null
  product: ProductInfo | null
}

// Один рядок товару в ревізії: кількість і ціна редагуються прямо тут.
// Незбережений ввід і початкове значення поля зберігаються окремо від відповіді БД.
function InventoryRowBase({
  item, isActive, canEditPrice, selected,
  quantityDraft, onQuantityDraft, onQuantityDiscard,
  productDrafts, onProductDraft, onSetProduct,
  onToggleSelect, onSetQty, onMarkup, quickPercents, onPrintLabel, labelPrinting, highlighted, onRemove, onCardSaved,
}: {
  /** Повну картку збережено — ревізія перечитує назву, ціни й залишок. */
  onCardSaved: () => void
  item: InventoryItem
  isActive: boolean
  canEditPrice: boolean
  selected: boolean
  onToggleSelect: () => void
  quantityDraft?: InventoryQuantityDraft
  onQuantityDraft: (draft: InventoryQuantityDraft) => void
  onQuantityDiscard: () => void
  onSetQty: (draft: InventoryQuantityDraft) => Promise<InventoryQuantitySaved | null>
  productDrafts?: Partial<Record<InventoryProductField, InventoryProductDraft>>
  onProductDraft: (field: InventoryProductField, draft?: InventoryProductDraft) => void
  onSetProduct: (field: InventoryProductField, draft: InventoryProductDraft) => Promise<string | number | null>
  onMarkup: (kind: 'percent' | 'table', pct?: number) => void
  quickPercents: number[]
  onPrintLabel: () => void
  labelPrinting: boolean
  highlighted: boolean
  onRemove: () => void
}) {
  const product = item.product
  const unit = product?.unit ?? 'шт'
  const barcode = product?.barcode || 'без штрихкоду'
  const productInput = (field: InventoryProductField) => <InventoryProductInput field={field}
    current={product?.[field] ?? (field.endsWith('_price') ? 0 : '')} draft={productDrafts?.[field]} disabled={!isActive}
    onDraft={draft => onProductDraft(field, draft)} onDiscard={() => onProductDraft(field)}
    onSave={draft => onSetProduct(field, draft)} />
  return (
    <div id={`inventory-row-${item.id}`} className={`grid grid-cols-1 gap-2 px-3 py-2.5 text-sm transition-all duration-500 lg:grid-cols-[minmax(260px,1fr)_92px_104px_104px_92px_auto] lg:items-center lg:gap-3 ${highlighted ? 'bg-yellow-100 ring-2 ring-yellow-400 shadow-[0_0_0_3px_rgba(250,204,21,0.18)]' : 'bg-white'}`}>
      <div className="flex min-w-0 items-start gap-2">
        {canEditPrice && isActive && (
          <input type="checkbox" aria-label="Вибрати" checked={selected} onChange={onToggleSelect}
            className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300" />
        )}
        <div className="min-w-0 flex-1">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-gray-400">Назва</span>
          {canEditPrice && product ? (
            productInput('name')
          ) : (
            <p className="whitespace-normal break-words font-medium text-gray-900" title={product?.name}>{product?.name ?? 'Товар'}</p>
          )}
          <div className="mt-1 grid min-w-0 gap-1 text-xs text-gray-600 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-x-2">
            <span className="flex min-w-0 items-center gap-1">
              <span className="font-sans font-semibold uppercase tracking-wide text-gray-400">Арт.</span>
              {canEditPrice && product ? (
                productInput('sku')
              ) : (
                <span className="min-w-0 break-all font-mono text-gray-800">{product?.sku || 'без SKU'}</span>
              )}
            </span>
            <span className="select-all break-all font-mono text-gray-500">{barcode}</span>
            {product?.storage_bin && <span className="font-semibold text-blue-600 sm:col-span-2">{product.storage_bin}</span>}
          </div>
        </div>
      </div>
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400">Було</span>
        <span className="font-semibold text-gray-800">{item.expected_stock} {unit}</span>
      </div>
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400">Закупка</span>
        {canEditPrice && product ? (
          productInput('purchase_price')
        ) : (
          <span className="font-semibold text-gray-800">{formatMoney(product?.purchase_price ?? 0)}</span>
        )}
      </div>
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400">Продаж</span>
        {canEditPrice && product ? (
          productInput('retail_price')
        ) : (
          <span className="font-semibold text-gray-800">{formatMoney(product?.retail_price ?? 0)}</span>
        )}
      </div>
      <div>
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400">Факт</span>
        <InventoryQuantityInput current={item} draft={quantityDraft} disabled={!isActive || !product}
          onDraft={onQuantityDraft} onDiscard={onQuantityDiscard} onSave={onSetQty} />
      </div>
      <div className="flex items-center gap-1.5 lg:justify-end">
        {canEditPrice && isActive && (
          <select
            value=""
            title="Розрахувати ціну: за таблицею націнки або швидкий відсоток"
            onChange={(e) => {
              const v = e.target.value
              if (v === 'table') onMarkup('table')
              else if (v) onMarkup('percent', parseFloat(v))
              e.target.value = ''
            }}
            className="w-14 shrink-0 rounded border border-gray-200 bg-white px-1 py-1 text-center text-xs text-gray-600 focus:outline-none focus:ring-1 focus:ring-yellow-400"
          >
            <option value="">%▾</option>
            <option value="table">За таблицею</option>
            {quickPercents.map((p) => <option key={p} value={p}>{p}%</option>)}
          </select>
        )}
        {product && (
          <button type="button" onClick={onPrintLabel} disabled={labelPrinting} aria-label="Надрукувати етикетки"
            className="rounded-lg bg-yellow-50 p-1.5 text-yellow-700 hover:bg-yellow-100 disabled:opacity-50"><Printer size={14} /></button>
        )}
        {isActive && (
          <button type="button" onClick={onRemove} aria-label="Прибрати"
            className="rounded-lg bg-red-50 p-1.5 text-red-600 hover:bg-red-100"><Trash2 size={14} /></button>
        )}
      </div>
      {/* Слово власника 01.12.2026: у ревізії редагувати товар повністю — згорнуте, щоб не заважало рахувати. */}
      {product && isActive && canEditPrice && (
        <div className="lg:col-span-full">
          <InventoryFullCard productId={product.id} onSaved={() => onCardSaved()} />
        </div>
      )}
    </div>
  )
}

// Мемоізуємо рядок ревізії: інакше кожне натискання клавіші в батьківському
// компоненті (напр. у вікні створення товару) перемальовувало ВСІ рядки й ввід
// «залипав». Порівнюємо лише значущі поля; функції-обробники ігноруємо — вони
// логічно стабільні (closure над item + стабільними сеттерами стану).
export const InventoryRow = memo(InventoryRowBase, (prev, next) =>
  prev.item === next.item &&
  prev.quantityDraft === next.quantityDraft &&
  prev.productDrafts === next.productDrafts &&
  prev.isActive === next.isActive &&
  prev.canEditPrice === next.canEditPrice &&
  prev.selected === next.selected &&
  prev.labelPrinting === next.labelPrinting &&
  prev.highlighted === next.highlighted &&
  prev.quickPercents === next.quickPercents,
)
