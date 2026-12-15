import { parseInventoryNumber } from './inventoryInput'
import { stockDifference } from './inventoryDelta'
import { memo, useState } from 'react'
import { Pencil, Printer, Trash2 } from 'lucide-react'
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
  needs_recount?: boolean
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
  item, isActive, canEditPrice, selected, onCardBusy, removed,
  quantityDraft, onQuantityDraft, onQuantityDiscard,
  productDrafts, onProductDraft, onSetProduct,
  onToggleSelect, onSetQty, onMarkup, quickPercents, onPrintLabel, labelPrinting, highlighted, onRemove, onCardSaved,
}: {
  /** Повну картку збережено — ревізія перечитує назву, ціни й залишок. */
  onCardSaved: () => void
  onCardBusy: (busy: boolean) => void
  removed: boolean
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
  const count = quantityDraft ? parseInventoryNumber(quantityDraft.value) : item.counted_stock
  const diff = count === null ? null : stockDifference(count, item.expected_stock)
  const hasDraft = Object.values(productDrafts ?? {}).some(Boolean)
  const [mode, setMode] = useState<'count' | 'edit' | 'card'>(hasDraft ? 'edit' : 'count')
  const editable = canEditPrice && isActive && product && (mode === 'edit' || hasDraft)
  const editLabel = hasDraft ? 'Спочатку збережіть або відкиньте правки' : editable ? 'Згорнути поля товару' : 'Редагувати дані й ціни'
  return (
    <div id={`inventory-row-${item.id}`} className="inv-row" data-highlight={highlighted} data-selected={selected}>
      <div className="inv-description">
        {canEditPrice && isActive && (
          <input type="checkbox" aria-label="Вибрати" checked={selected} onChange={onToggleSelect}
            className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300" />
        )}
        <div className="min-w-0 flex-1">
          {editable ? productInput('name') : <p className="text-base font-semibold">{product?.name ?? 'Товар'}</p>}
          {item.needs_recount && <p className="text-sm font-semibold text-amber-800">Був рух товару. Перерахуйте й введіть фактичну кількість ще раз.</p>}
          <div className="inv-codes">
            <div className="inv-sku">Арт. {editable ? productInput('sku') : <span>{product?.sku || '—'}</span>}</div>
            <span className="select-all font-mono">{barcode}</span>
            {product?.storage_bin && <span className="font-semibold text-blue-700">{product.storage_bin}</span>}
          </div>
        </div>
        {product && isActive && canEditPrice && mode !== 'card' && (
          <button type="button" data-inventory-edit aria-expanded={!!editable} title={editLabel} aria-label={editLabel}
            disabled={hasDraft} onClick={() => setMode(editable ? 'count' : 'edit')}>
            <Pencil size={17} /><span>{editable ? 'Згорнути' : 'Дані й ціни'}</span>
          </button>
        )}
      </div>
      {removed ? <p role="alert" className="text-sm font-semibold text-amber-800">Рядок прибрано з ревізії. Завершіть роботу з карткою товару.</p> : <>
      <div className="inv-numbers">
        <div><span>Було · {unit}</span><strong>{item.expected_stock}</strong></div>
        <div className="inv-fact"><span>Факт · {unit}</span>
          {isActive ? <InventoryQuantityInput current={item} unit={unit} draft={quantityDraft} disabled={!product}
            onDraft={onQuantityDraft} onDiscard={onQuantityDiscard} onSave={onSetQty} /> : <strong>{item.counted_stock}</strong>}
        </div>
        <div><span>Різниця</span>
          <strong data-inventory-delta className={diff === null || diff === 0 ? 'text-gray-500' : diff < 0 ? 'text-red-700' : 'text-emerald-700'}>
            {diff === null ? '—' : (diff > 0 ? '+' : '') + diff}
          </strong>
        </div>
      </div>
      <div className="inv-prices">
        <div><span>Закупка{editable && ', ₴'}</span>{editable ? productInput('purchase_price') : <strong>{product?.purchase_price == null ? '—' : formatMoney(product.purchase_price)}</strong>}</div>
        <div><span>Продаж{editable && ', ₴'}</span>{editable ? productInput('retail_price') : <strong>{formatMoney(product?.retail_price ?? 0)}</strong>}</div>
      </div>
      <div className="inv-tools">
        {editable && (
          <select
            value="" aria-label="Націнка"
            title="Розрахувати ціну: за таблицею націнки або швидкий відсоток"
            onChange={(e) => {
              const v = e.target.value
              if (v === 'table') onMarkup('table')
              else if (v) onMarkup('percent', parseFloat(v))
              e.target.value = ''
            }}
            className="w-14 shrink-0 rounded border border-gray-200 bg-white px-1 py-1 text-center text-xs text-gray-600 focus:outline-none focus:ring-1 focus:ring-yellow-400"
          >
            <option value="">%</option>
            <option value="table">За таблицею</option>
            {quickPercents.map((p) => <option key={p} value={p}>{p}%</option>)}
          </select>
        )}
        {product && (
          <button type="button" onClick={onPrintLabel} disabled={labelPrinting} aria-label="Надрукувати етикетки"
            className="rounded-lg bg-yellow-50 p-1.5 text-yellow-700 hover:bg-yellow-100 disabled:opacity-50"><Printer size={14} /></button>
        )}
        {isActive && mode !== 'card' && (
          <button type="button" onClick={onRemove} aria-label="Прибрати"
            className="rounded-lg bg-red-50 p-1.5 text-red-600 hover:bg-red-100"><Trash2 size={14} /></button>
        )}
      </div>
      </>}
      {/* Слово власника 01.12.2026: у ревізії редагувати товар повністю — згорнуте, щоб не заважало рахувати. */}
      {product && isActive && canEditPrice && (
        <div className="inv-full">
          <InventoryFullCard productId={product.id} onSaved={() => onCardSaved()} onBusy={onCardBusy}
            disabled={hasDraft} open={mode === 'card'} onOpen={v => setMode(v ? 'card' : 'count')} />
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
  prev.removed === next.removed &&
  prev.quantityDraft === next.quantityDraft &&
  prev.productDrafts === next.productDrafts &&
  prev.isActive === next.isActive &&
  prev.canEditPrice === next.canEditPrice &&
  prev.selected === next.selected &&
  prev.labelPrinting === next.labelPrinting &&
  prev.highlighted === next.highlighted &&
  prev.quickPercents === next.quickPercents,
)
