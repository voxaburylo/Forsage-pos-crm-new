import { useRef, useState } from 'react'
import { ChevronDown, Trash2, X } from 'lucide-react'
import type { Product } from '@/types/product'
import { formatMoney } from '@/lib/utils'
import { OrderLineAnalogPicker } from './OrderLineAnalogPicker'
import { OrderLinePriceWarning } from './OrderLinePriceWarning'
import { OrderLineSourcePicker } from './OrderLineSourcePicker'
import { SupplierQuickPicker, type Supplier } from './SupplierQuickPicker'
import { orderNumber } from './orderUx'
import type { ItemStatus } from './orderApi'

/**
 * Рядок позиції в бланку замовлення (30.11.2026, план замовлень, пакет Б, п. 9 і 11; винесено з OrderFormPage.tsx).
 *
 * Було: один рядок із дев'яти колонок — назва обрізалась («Колодки задние Renault Megane.(»), закупка в полі на три
 * знаки; на телефоні позиція займала весь екран (вісім полів одне під одним).
 * Тепер на ПК два рядки: назва на всю ширину (з джерелом і діями праворуч), під нею — артикул, кількість, закупка з
 * націнкою, продаж, сума, а для позиції «під замовлення» — постачальник і дата. На телефоні — назва й «кількість ×
 * ціна = сума»; решта полів під «ще».
 */
export interface OrderLine {
  local_key?: string
  id?: string
  name: string
  sku: string
  qty: string
  sell_price: string
  supplier_id: string
  expected_date?: string
  product_id?: string | null
  stock?: number
  item_type?: 'product' | 'service'
  item_status?: ItemStatus
  buy_price?: string
  source_type?: 'warehouse' | 'supplier'
  /** 24.11.2026 (план C2): мініатюра зі скриншота кошика чи з довідника — зберігає головний ПК. '' — прибрати збережену. */
  photo_data_url?: string
  /** 30.11.2026: ціну продажу поставила програма за сіткою націнок — при зміні закупки перерахує; людина виправила — не чіпає. */
  sell_auto?: boolean
  /** 04.12.2026: назву стерли хрестиком і вводять вручну — програма її більше не підставляє й не переписує. */
  name_manual?: boolean
}

interface Props {
  row: OrderLine
  index: number
  suppliers: Supplier[]
  markupOptions: number[]
  onPatch: (patch: Partial<OrderLine>) => void
  onRemove: () => void
  onReplace: () => void
  onMarkup: (percent: number) => void
  onMarkupTable: () => void
  /** Закупку ввели (курсор вийшов з поля) — можна порахувати ціну продажу за сіткою. */
  onBuyCommitted: () => void
  /** Назву ввели (Enter або курсор вийшов з поля): якщо там артикул — програма підставить назву з бази. */
  onNameCommitted?: () => void
  /** Людина вийшла з поля «Артикул / OEM» (03.12.2026): за номером підставити назву, якщо назва порожня. */
  onSkuCommitted?: () => void
  onCreateSupplier: (name: string) => Promise<Supplier | null>
  /** Чи показувати закупку постачальника в списку «Де взяти». */
  showPurchase?: boolean
  /** У списку «Де взяти» вибрано наш склад для рядка без картки. */
  onPickOurCard?: (product: Product) => void
  /** У списку аналогів (стрілка зліва від назви) вибрано нашу картку; code — номер виробника аналога. */
  onPickAnalogCard?: (product: Product, code: string) => void
}

const field = 'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300'
const caption = 'mb-0.5 block text-[11px] text-gray-500'

export function OrderLineRow({ row, index, suppliers, markupOptions, onPatch, onRemove, onReplace, onMarkup, onMarkupTable, onBuyCommitted, onNameCommitted, onSkuCommitted, onCreateSupplier, showPurchase = false, onPickOurCard, onPickAnalogCard }: Props) {
  const nameInput = useRef<HTMLInputElement>(null)
  // Телефон: другорядні поля згорнуті; рядок без закупки чи постачальника відкритий одразу — там є що заповнити.
  const backorder = row.source_type === 'supplier'
  const [more, setMore] = useState(backorder && !(orderNumber(row.buy_price ?? '0') > 0))
  const locked = !!row.item_status && row.item_status !== 'pending'
  const service = row.item_type === 'service'
  const shortage = !backorder && !service && row.stock !== undefined && orderNumber(row.qty) > row.stock
  const sum = Math.round(orderNumber(row.sell_price) * 100) * (orderNumber(row.qty) || 0)
  const extra = more ? '' : 'hidden lg:block'

  // 04.12.2026: один список «Де взяти» — наш склад і склади постачальників цього номера, найдешевший першим.
  const source = !locked && !service ? (
    <OrderLineSourcePicker row={row} index={index} showPurchase={showPurchase} onPatch={onPatch} onPickOurCard={product => onPickOurCard?.(product)} />
  ) : <span className={backorder ? 'whitespace-nowrap text-xs text-orange-700' : 'whitespace-nowrap text-xs text-green-700'}>{backorder ? 'Під замовлення' : 'Зі складу'}</span>
  const stock = !backorder && row.stock !== undefined && !service ? <span className="whitespace-nowrap text-xs text-gray-500">Доступно: {row.stock}</span> : null
  const replace = !locked ? <button type="button" onClick={onReplace} className="whitespace-nowrap rounded-lg border border-gray-200 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50">Замінити товар</button> : null

  return (
    <div className={(backorder ? 'bg-amber-50/40 ' : '') + 'px-3 py-2 sm:px-4'} data-order-line={backorder ? 'supplier' : 'warehouse'}>
      {/* Рядок 1: номер, назва на всю ширину, джерело й дії. */}
      <div className="flex items-center gap-2">
        <span className="w-5 shrink-0 text-sm font-semibold text-gray-500">{index + 1}</span>
        {/* 24.11.2026 (план C2): мініатюра зі скриншота кошика чи довідника; невдалу можна прибрати. */}
        {row.photo_data_url && (
          <span className="relative shrink-0" data-order-form-photo>
            <img src={row.photo_data_url} alt="" draggable={false} className="h-9 w-9 rounded border border-gray-200 bg-white object-contain" />
            <button type="button" aria-label="Прибрати мініатюру" title="Прибрати мініатюру" onClick={() => onPatch({ photo_data_url: '' })}
              className="absolute -right-1.5 -top-1.5 rounded-full border border-gray-200 bg-white px-1 text-[10px] leading-4 text-gray-500 hover:text-red-600">×</button>
          </span>
        )}
        {/* 05.12.2026 (власник: «стрілочка зліва на початку вводу номенклатури — вибираю аналог, і артикул міняється»). */}
        {!locked && !service && <OrderLineAnalogPicker row={row} index={index} onPatch={onPatch} onPickCard={(product, code) => onPickAnalogCard?.(product, code)} />}
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Назва запчастини, бренд *</span>
          <input data-order-line-name value={row.name} ref={nameInput} onChange={(event) => onPatch({ name: event.target.value })}
            onBlur={() => onNameCommitted?.()} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onNameCommitted?.() } }}
            placeholder="Назва або артикул запчастини" title={row.name} className={field + ' pr-8 font-medium'} />
          {/* 04.12.2026 (власник: «очищення номенклатури хрестиком, потім можна ввести вручну»). */}
          {row.name && !locked && (
            <button type="button" tabIndex={-1} aria-label={`Стерти назву позиції ${index + 1}`} title="Стерти назву й ввести вручну" data-order-line-name-clear
              onMouseDown={event => event.preventDefault()} onClick={() => { onPatch({ name: '', name_manual: true }); nameInput.current?.focus() }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-600"><X size={14} /></button>
          )}
        </label>
        <div className="hidden shrink-0 items-center gap-2 lg:flex">{source}{stock}{replace}</div>
        <button type="button" onClick={onRemove} title="Видалити рядок" aria-label={`Видалити позицію ${index + 1}`} className="shrink-0 rounded p-1.5 text-red-600 hover:bg-red-50"><Trash2 size={16} /></button>
      </div>

      {/* Рядок 2: на телефоні — кількість, продаж, сума (решта під «ще»); на ПК — усі поля в один ряд. */}
      <div className="mt-1.5 grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 lg:ml-7 lg:flex lg:flex-wrap">
        <label className={`col-span-4 -order-2 lg:order-1 lg:w-36 ${extra}`}>
          <span className={caption}>Артикул / OEM</span>
          {/* 03.12.2026: номер у полі артикулу при порожній назві теж підтягує назву (як з поля назви). */}
          <input value={row.sku} onChange={(event) => onPatch({ sku: event.target.value })} className={field} data-order-line-sku
            onBlur={() => onSkuCommitted?.()} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onSkuCommitted?.() } }} />
        </label>
        <label className="lg:order-2 lg:w-20">
          <span className={caption}>Кількість</span>
          <input type="number" min="0" step="1" value={row.qty} onChange={(event) => onPatch({ qty: event.target.value })} className={field} aria-invalid={shortage} />
        </label>
        <div className={`col-span-4 -order-1 lg:order-3 ${extra}`}>
          <label>
            <span className={caption}>Закупка, грн</span>
            <span className="flex gap-1">
              <input inputMode="decimal" value={row.buy_price ?? '0'} onChange={(event) => onPatch({ buy_price: event.target.value })} onBlur={onBuyCommitted}
                onFocus={(event) => event.target.select()} className={field + ' min-w-0 lg:w-24'} />
              <select value="" aria-label={`Націнка позиції ${index + 1}`} title="Розрахувати ціну продажу"
                onChange={(event) => { const value = event.target.value; if (value === 'table') onMarkupTable(); else if (value) onMarkup(Number(value)) }}
                className="w-24 shrink-0 rounded-lg border border-gray-200 bg-white px-1 text-xs">
                <option value="">Націнка</option>
                <option value="table">За таблицею</option>
                {markupOptions.map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
              </select>
            </span>
          </label>
        </div>
        <label className="lg:order-4 lg:w-24">
          <span className={caption}>Продаж, грн{row.sell_auto ? <span className="text-gray-400" data-sell-auto> · за сіткою</span> : null}</span>
          <input inputMode="decimal" value={row.sell_price} onChange={(event) => onPatch({ sell_price: event.target.value, sell_auto: false })}
            onFocus={(event) => event.target.select()} className={field + ' font-semibold'} />
        </label>
        <p className="pb-1.5 text-right text-sm text-gray-700 lg:order-5 lg:w-24" data-order-line-sum>
          <span className={caption + ' text-right'}>Сума</span>
          <span className="font-semibold">{formatMoney(sum)}</span>
        </p>
        <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="mb-1 flex items-center gap-0.5 rounded px-1 py-1 text-xs font-medium text-blue-700 lg:hidden" data-order-line-more>
          {more ? 'менше' : 'ще'}<ChevronDown size={14} className={more ? 'rotate-180' : ''} />
        </button>
        {/* 02.12.2026 (власник: «рядок постачальника дуже довгий»): на телефоні постачальник і дата — поруч,
            на ПК постачальник — фіксованої ширини, а не на весь залишок рядка. */}
        {backorder && <div className={`${more ? 'grid' : 'hidden'} col-span-4 grid-cols-[minmax(0,1fr)_9rem] items-end gap-2 lg:contents`} data-order-line-supplier>
          <div className="min-w-0 lg:order-6 lg:w-56">
            <span className={caption}>Постачальник</span>
            <SupplierQuickPicker suppliers={suppliers} value={row.supplier_id} onChange={(value) => onPatch({ supplier_id: value })} onCreate={onCreateSupplier} placeholder="Пошук або новий" />
          </div>
          <label className="lg:order-7 lg:w-36">
            <span className={caption}>Очікуємо</span>
            <input type="date" value={row.expected_date ?? ''} onChange={(event) => onPatch({ expected_date: event.target.value })} className={field} />
          </label>
        </div>}
        {/* Телефон: джерело й заміна — теж під «ще». */}
        <div className={`col-span-4 flex flex-wrap items-center gap-2 lg:hidden ${more ? '' : 'hidden'}`}>{source}{stock}{replace}</div>
      </div>
      <div className="lg:ml-7"><OrderLinePriceWarning name={row.name} itemType={row.item_type} buy={row.buy_price} sell={row.sell_price} /></div>
      {shortage && <p role="alert" className="mt-1 text-xs font-medium text-red-700 lg:ml-7">Доступно {row.stock}, потрібно {row.qty}. Зменшіть кількість або виберіть «Під замовлення».</p>}
    </div>
  )
}

/**
 * Чи рахувати ціну продажу за сіткою, коли введено закупку: лише для рядка без картки товару (у картки є своя ціна),
 * не для послуги, і лише поки ціну продажу не поставила людина (порожня / 0 або поставлена програмою раніше).
 */
export function shouldAutoPrice(row: Pick<OrderLine, 'product_id' | 'item_type' | 'buy_price' | 'sell_price' | 'sell_auto' | 'item_status'>): boolean {
  if (row.product_id || row.item_type === 'service') return false
  if (row.item_status && row.item_status !== 'pending') return false
  if (!(orderNumber(row.buy_price ?? '0') > 0)) return false
  return row.sell_auto === true || !(orderNumber(row.sell_price) > 0)
}
