import { agreedOrderPrice, manualOrderPrice } from './orderManualPrice'
import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, MoreHorizontal, Trash2, X } from 'lucide-react'
import { partHeading } from './orderSearchSummary'
import type { Product } from '@/types/product'
import { orderLineAmounts } from './orderMoney'
import { formatMoney } from '@/lib/utils'
import { OrderLineAnalogPicker } from './OrderLineAnalogPicker'
import { OrderLineCarSelect } from './OrderLineCarChoice'
import { OrderLinePriceWarning } from './OrderLinePriceWarning'
import { OrderLineChange } from './OrderLineChange'
import type { LineBeforeChange } from './useOrderLineReview'
import { missingPurchase } from './orderPriceView'
import { OrderLineSourcePicker } from './OrderLineSourcePicker'
import { SupplierQuickPicker, type Supplier } from './SupplierQuickPicker'
import { clearedLinePatch, differentArticle } from './orderLineRefill'
import { discountableLine, orderLinePrice, validDiscount } from './orderLineDiscount'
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
  before_change?: LineBeforeChange
  local_key?: string
  /** Local link for the source note checklist, never sent as an order line id. */
  draft_item_key?: string
  core_deposit_amount?: number
  id?: string
  name: string
  sku: string
  qty: string
  sell_price: string
  discount_input?: string
  supplier_id: string
  expected_date?: string
  product_id?: string | null
  stock?: number
  item_type?: 'product' | 'service'
  item_status?: ItemStatus
  buy_price?: string
  buy_manual?: boolean
  source_type?: 'warehouse' | 'supplier'
  /** 24.11.2026 (план C2): мініатюра зі скриншота кошика чи з довідника — зберігає головний ПК. '' — прибрати збережену. */
  photo_data_url?: string
  /** 30.11.2026: ціну продажу поставила програма за сіткою націнок — при зміні закупки перерахує; людина виправила — не чіпає. */
  sell_auto?: boolean
  sell_manual?: boolean
  /** 04.12.2026: назву стерли хрестиком і вводять вручну — склад постачальника до такої назви не дописуємо. */
  name_manual?: boolean
  /**
   * 05.12.2026 (пакет 167): назва постачальника з підключення («Омега»), у якого вибрано склад, поки рядок ще не має
   * картки постачальника програми. Бланк сам знаходить або створює таку картку (useLineSupplierHints.ts).
   */
  article_warning?: string
  source_manual?: boolean
  supplier_hint?: string
  /** 10.12.2026: позиція наступного авто замовлення (orderCars.ts); немає — перше авто. */
  car_key?: string
}

interface Props {
  cardPct?: number
  row: OrderLine
  index: number
  suppliers: Supplier[]
  markupOptions: number[]
  onPatch: (patch: Partial<OrderLine>) => void
  onRemove: () => void
  onReplace: () => void
  onMarkup: (percent: number) => void
  onMarkupTable: () => void
  /** Закупку ввели (Enter або курсор вийшов з поля) — ціна продажу за сіткою. changed — значення справді змінили. */
  onBuyCommitted: (changed: boolean) => void
  /** Назву ввели (Enter або курсор вийшов з поля): якщо там номер — рядок стає цим товаром (і заповнений рядок теж). */
  onNameCommitted?: (changed: boolean) => void
  /** Те саме для поля «Артикул / OEM». */
  onSkuCommitted?: (changed: boolean) => void
  onCreateSupplier: (name: string) => Promise<Supplier | null>
  /** Чи показувати закупку постачальника в списку «Де взяти». */
  showPurchase?: boolean
  /** У списку «Де взяти» вибрано наш склад для рядка без картки. */
  onPickOurCard?: (product: Product) => void
  /** У списку аналогів (стрілка зліва від назви) вибрано нашу картку; code — номер виробника аналога. */
  onPickAnalogCard?: (product: Product, code: string) => void
}

const field = 'min-h-11 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-base focus:!outline-none focus:ring-1 focus:ring-gray-400 lg:min-h-9'
const numeric = field + ' text-right tabular-nums'
const caption = 'mb-0.5 block text-sm text-gray-700'


export function OrderLineRow({ cardPct, row, index, suppliers, markupOptions, onPatch, onRemove, onReplace, onMarkup, onMarkupTable, onBuyCommitted, onNameCommitted, onSkuCommitted, onCreateSupplier, showPurchase = false, onPickOurCard, onPickAnalogCard }: Props) {
  const nameInput = useRef<HTMLInputElement>(null)
  // 05.12.2026: що було в полі, коли в нього стали курсором, — щоб відрізнити «змінили» від «пройшли повз».
  const [clipped, setClipped] = useState(false)
  const [desktop, setDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches)
  const [supplyWarning, setSupplyWarning] = useState('')
  const [offerSupplier, setOfferSupplier] = useState('')
  const supplierName = suppliers.find(supplier => supplier.id === row.supplier_id)?.name ?? row.supplier_hint ?? ''
  useLayoutEffect(() => {
    const field = nameInput.current
    if (!field) return
    const measure = () => {
      setDesktop(window.matchMedia('(min-width: 1024px)').matches)
      setClipped(field.scrollWidth > field.clientWidth + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(field)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [row.name])
  const before = useRef<{ name?: string; sku?: string; buy?: string }>({})
  const committed = (key: 'name' | 'sku' | 'buy', value: string) => {
    const previous = before.current[key]
    const changed = previous !== undefined && (key === 'sku' ? differentArticle(previous, value) : previous !== value)
    before.current[key] = value
    return changed
  }
  // Телефон: другорядні поля згорнуті; рядок без закупки чи постачальника відкритий одразу — там є що заповнити.
  const backorder = row.source_type === 'supplier'
  const needPurchase = showPurchase && missingPurchase(row)
  const [more, setMore] = useState(backorder && !row.supplier_id && !row.supplier_hint && !(orderNumber(row.buy_price ?? '0') > 0))
  const locked = !!row.item_status && row.item_status !== 'pending'
  const service = row.item_type === 'service'
  const shortage = !backorder && !service && row.stock !== undefined && orderNumber(row.qty) > row.stock
  const priced = orderLinePrice(row, cardPct)
  const { total: sum, deposit } = orderLineAmounts(Math.round(orderNumber(priced.sell_price) * 100), orderNumber(row.qty) || 0, row.core_deposit_amount)
  // 07.12.2026 (перевірка власника): скасована чи повернута позиція в «Разом» не входить, але виглядала як звичайна —
  // зі своєю сумою й «Під замовлення». Тепер вона сіра, з позначкою, а сума закреслена.
  const outOfTotal = row.item_status === 'canceled' || row.item_status === 'returned'
  const phone = !desktop && typeof window !== 'undefined'
  const compact = phone && !more && !locked && !service && !!row.name.trim() && !!(row.sku || row.product_id || row.supplier_id)
  const heading = compact ? partHeading(row.name, row.sku) : null

  // 04.12.2026: один список «Де взяти» — наш склад і склади постачальників цього номера, найдешевший першим.
  const source = !locked && !service ? (
    <OrderLineSourcePicker row={row} index={index} showPurchase={showPurchase} compact={compact} clientPrice={priced.sell_price} supplierName={supplierName} onSelection={setOfferSupplier} onShortage={setSupplyWarning}
      onPatch={patch => { if (compact && patch.source_type === 'supplier' && !patch.supplier_id && !patch.supplier_hint) setMore(true); onPatch(patch) }} onPickOurCard={product => onPickOurCard?.(product)} />
  ) : outOfTotal ? <span className="whitespace-nowrap rounded bg-red-50 px-1.5 py-0.5 text-sm font-semibold text-red-600" data-order-line-out>{row.item_status === 'canceled' ? 'Скасовано' : 'Повернуто'} · не в сумі</span>
    : <span className={backorder ? 'whitespace-nowrap text-sm text-orange-700' : 'whitespace-nowrap text-sm text-green-700'}>{backorder ? 'Під замовлення' : 'Зі складу'}</span>
  const stock = !backorder && row.stock !== undefined && !service ? <span className="whitespace-nowrap text-sm text-gray-500">Доступно: {row.stock}</span> : null
  const replace = !locked ? <button type="button" onClick={onReplace} title="Вибрати іншу картку зі збереженням кількості й ціни клієнта" className="min-h-11 lg:min-h-9 whitespace-nowrap rounded-lg border border-gray-200 px-2 py-1 text-sm font-medium text-gray-700 hover:bg-gray-50">Замінити з бази</button> : null
  // 10.12.2026: кілька авто в замовленні — позицію можна перенести до іншого авто (OrderLineCarChoice.tsx).
  const car = <OrderLineCarSelect value={row.car_key} index={index} onChange={key => onPatch({ car_key: key })} />

  // Стара кількість виділяється, як закупка й продаж: клік біля «1» і «4» давали «14» чи «41» (23.12.2026).
  const quantity = <label className={compact ? '-order-1' : 'lg:order-2 lg:w-20'}>
    <span className={caption}>Кількість</span>
    <input data-order-line-qty type="number" min="0" step="1" value={row.qty} onChange={(event) => onPatch({ qty: event.target.value })}
      onFocus={(event) => event.target.select()} className={numeric} aria-invalid={shortage} />
  </label>

  return (
    <div className={compact ? 'bg-white pb-5' : (outOfTotal ? 'bg-gray-50 opacity-60 ' : '') + 'py-2 sm:px-3'} data-order-line={backorder ? 'supplier' : 'warehouse'} data-order-line-key={row.id || row.local_key}>
      {/* Рядок 1: номер, назва на всю ширину, джерело й дії. */}
      <div className={compact ? 'flex min-h-12 items-center justify-between gap-2 border-b border-gray-200' : 'flex items-center gap-2'}>
        {compact ? <h3 className="text-base font-semibold">{index ? 'Позиція ' + (index + 1) : 'Запчастини'}</h3> :
          <span className="w-5 shrink-0 text-sm font-semibold text-gray-500">{index + 1}</span>}
        {/* 24.11.2026 (план C2): мініатюра зі скриншота кошика чи довідника; невдалу можна прибрати. */}
        {row.photo_data_url && (
          <span className="relative shrink-0" data-order-form-photo>
            <img src={row.photo_data_url} alt="" draggable={false} className="h-9 w-9 rounded border border-gray-200 bg-white object-contain" />
            <button type="button" aria-label="Прибрати мініатюру" title="Прибрати мініатюру" onClick={() => onPatch({ photo_data_url: '' })}
              className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-gray-200 bg-white text-sm leading-4 text-gray-600 after:absolute after:-inset-2 hover:text-red-700">×</button>
          </span>
        )}
        {/* 05.12.2026 (власник: «стрілочка зліва на початку вводу номенклатури — вибираю аналог, і артикул міняється»). */}
        {!locked && !service && <OrderLineAnalogPicker row={row} index={index} phoneHeading={compact} onPatch={patch => onPatch({ ...patch, ...agreedOrderPrice(row) })} onPickCard={(product, code) => onPickAnalogCard?.(product, code)} />}
        <label className={compact ? 'hidden' : 'relative min-w-0 flex-1'}>
          <span className="sr-only">Назва запчастини, бренд *</span>
          <input data-order-line-name value={row.name} ref={nameInput} onChange={(event) => onPatch({ name: event.target.value, article_warning: '', name_manual: true })}
            onFocus={() => { before.current.name = row.name }} onBlur={() => onNameCommitted?.(committed('name', row.name))}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onNameCommitted?.(committed('name', row.name)) } }}
            placeholder="Назва або артикул запчастини" title={row.name} className={field + ' pr-11 font-medium lg:pr-9'} />
          {/* 04.12.2026 (власник: «очищення номенклатури хрестиком, потім можна ввести вручну»). 05.12.2026 (пакет 167):
              хрестик прибирає з рядка весь товар — картку, артикул, ціни, постачальника; кількість лишається. */}
          {row.name && !locked && (
            <button type="button" tabIndex={-1} aria-label={`Очистити товар у позиції ${index + 1}`} title="Очистити товар, ціни й знижку. Кількість залишиться" data-order-line-name-clear
              onMouseDown={event => event.preventDefault()} onClick={() => { before.current = { name: '' }; onPatch(clearedLinePatch()); nameInput.current?.focus() }}
              className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-red-700 lg:size-9"><X size={14} /></button>
          )}
        </label>
        <div className="hidden shrink-0 items-center gap-2 lg:flex">{desktop && source}{stock}{car}{replace}</div>
        {outOfTotal && <span className="shrink-0 lg:hidden">{source}</span>}
        {!compact && <button type="button" onClick={onRemove} title="Видалити рядок" aria-label={`Видалити позицію ${index + 1}`} className="ml-2 grid size-11 shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-red-700 lg:size-9"><Trash2 size={16} /></button>}
      </div>
      {heading && <button type="button" aria-label={'Деталі позиції ' + (index + 1) + ', ' + row.name} onClick={() => setMore(true)} data-order-line-more
        className="mt-2 flex min-h-12 w-full items-start justify-between gap-2 py-1.5 text-left">
        <span className="min-w-0 break-words"><b className="block text-base font-semibold">{heading.head}</b>
          <span className="block text-sm text-gray-600">{heading.detail}</span></span>
        <MoreHorizontal size={20} className="mt-0.5 shrink-0" />
      </button>}
      {phone && !locked && !service && <div className={compact || more ? 'mb-2' : 'hidden'}>{source}</div>}
      {/* 06.12.2026 (огляд зручності, «Виправляй все»): на телефоні довга назва обрізалась у полі («Фильтр масляный MANN…») —
          під полем вона видна повністю, з переносом. */}
      {clipped && <p className="ml-7 mt-0.5 break-words text-sm text-gray-700 lg:hidden" data-order-line-full-name>{row.name}</p>}

      {/* Рядок 2: на телефоні — кількість, продаж, сума (решта під «ще»); на ПК — усі поля в один ряд. */}
      <div className={compact ? 'grid items-end gap-2 ' + (showPurchase ? 'grid-cols-3' : 'grid-cols-2') : 'mt-1.5 grid grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 lg:ml-7 lg:flex lg:flex-wrap lg:items-start'}>
        {/* 06.12.2026: артикул на телефоні видно одразу, не під «ще». 10.12.2026 (огляд зручності, «Выправляй все»): на
            телефоні позиція займала ~пів екрана — артикул і закупка тепер в одному ряду (по половині), на ПК без змін. */}
        <div className={compact ? 'contents' : 'col-span-4 -order-1 flex items-end gap-2 lg:contents'}>
        <label className={compact ? 'hidden' : 'min-w-0 flex-1 lg:order-1 lg:w-36 lg:flex-none'} data-order-line-sku-block>
          <span className={caption}>Артикул / OEM</span>
          {/* 03.12.2026: номер у полі артикулу при порожній назві теж підтягує назву (як з поля назви). */}
          <input value={row.sku} onChange={(event) => onPatch({ sku: event.target.value, article_warning: '' })} className={field} data-order-line-sku
            onFocus={() => { before.current.sku = row.sku }} onBlur={() => onSkuCommitted?.(committed('sku', row.sku))}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onSkuCommitted?.(committed('sku', row.sku)) } }} />
        </label>
        {/* 05.12.2026 (пакет 169, власник: «менеджер має бачити ціну закупки й ціну продажу»): закупка видна й на телефоні. */}
        {/* 23.12.2026: на ПК Tab іде так, як на екрані: артикул → кількість → закупка → продаж (було: кількість після закупки). */}
        {desktop && quantity}
        {showPurchase && <div className="flex items-end gap-1 lg:order-3" data-order-line-buy-block>
          <label className={compact ? 'min-w-0' : 'w-24 sm:w-28'}>
              <span className={caption}>Закупка, грн</span>
              {/* 05.12.2026: Enter у закупці теж рахує ціну за сіткою (раніше — лише коли курсор виходив з поля). */}
              <input inputMode="decimal" value={row.buy_price ?? '0'} onChange={(event) => onPatch({ buy_price: event.target.value, buy_manual:true })} data-order-line-buy
                aria-label={`Закупка, грн, позиція ${index+1}`} aria-invalid={needPurchase}
                onBlur={() => onBuyCommitted(committed('buy', row.buy_price ?? '0'))}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); onBuyCommitted(committed('buy', row.buy_price ?? '0')) } }}
                onFocus={(event) => { before.current.buy = row.buy_price ?? '0'; event.target.select() }} className={numeric + ' min-w-0 aria-invalid:border-amber-700'} />
          </label>
              {!compact && <select value="" aria-label={`Націнка позиції ${index + 1}`} title="Розрахувати ціну продажу"
                onChange={(event) => { const value = event.target.value; if (value === 'table') onMarkupTable(); else if (value) onMarkup(Number(value)) }}
                className="min-h-11 w-20 shrink-0 rounded-lg border border-gray-200 bg-white px-1 text-sm lg:min-h-9 lg:w-24">
                <option value="">Націнка</option>
                <option value="table">За таблицею</option>
                {markupOptions.map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
              </select>}
        </div>}
        </div>
        {!desktop && quantity}
        <div className="relative lg:order-4 lg:w-36"><label>
          <span className={caption + ' lg:whitespace-nowrap'}>Продаж, грн{row.sell_auto && !compact ? <span className="text-xs text-gray-500" data-sell-auto> · за сіткою</span> : null}</span>
          <input data-order-line-sell inputMode="decimal" value={row.sell_price} onChange={(event) => onPatch(manualOrderPrice(event.target.value))}
            onFocus={(event) => event.target.select()} className={numeric + (compact ? ' font-semibold' + (showPurchase ? ' pr-7' : '') : ' font-semibold text-gray-950')} />
        </label>
        {compact && showPurchase && <span className="absolute bottom-0 right-0 flex h-11 w-7 items-center justify-center rounded-lg focus-within:ring-2 focus-within:ring-gray-400">
          <ChevronDown size={16} />
          <select value="" aria-label={`Націнка позиції ${index + 1}`} title="Розрахувати ціну продажу"
            className="absolute inset-0 h-full w-full opacity-0"
            onChange={event => { const value = event.target.value; if (value === 'table') onMarkupTable(); else if (value) onMarkup(Number(value)) }}>
            <option value="">Націнка</option><option value="table">За таблицею</option>
            {markupOptions.map(percent => <option key={percent} value={percent}>{percent}%</option>)}
          </select>
        </span>}
        </div>
        {discountableLine(row, cardPct) && (
          <label className={`${more ? 'block' : 'hidden'} col-span-2 order-last lg:block lg:order-4 lg:w-20`}>
            <span className={caption}>Знижка, %</span>
            <input inputMode="decimal" value={row.discount_input ?? ''} data-line-discount
              placeholder={String(cardPct || 0)} aria-invalid={!validDiscount(row.discount_input)}
              title="Порожнє поле — за карткою. 0 — без знижки. Введений відсоток замінює знижку картки."
              onChange={event => onPatch({ discount_input: event.target.value })}
              className={numeric + ' aria-invalid:border-red-500'} />
          </label>
        )}
        {/* 11.12.2026 (незручність 15): у збережених рядках поля «Знижка, %» немає — на ПК тримаємо його місце, щоб «Сума» й «Постачальник» стояли в одну колонку. */}
        {cardPct !== undefined && !discountableLine(row, cardPct) && <span className="hidden lg:order-4 lg:block lg:w-20" aria-hidden data-line-discount-gap />}
        <p className={compact ? (deposit || priced !== row || orderNumber(row.qty) !== 1 ? 'col-span-full text-right text-base tabular-nums' : 'hidden') : 'pb-1.5 text-right text-base tabular-nums text-gray-700 lg:order-5 lg:w-24 lg:pb-0'} data-order-line-sum>
          <span className={caption + ' text-right'}>Сума</span>
          <span className={'font-semibold lg:flex lg:min-h-9 lg:items-center lg:justify-end' + (outOfTotal ? ' text-gray-400 line-through' : '')}>{formatMoney(sum)}</span>
          {priced !== row && <small className="block text-green-700">{row.discount_input?.trim() ? 'Знижка' : 'Картка'} −{formatMoney(Math.round((orderNumber(row.sell_price) - orderNumber(priced.sell_price)) * 100 * orderNumber(row.qty || '0')))}</small>}
          {deposit > 0 && !outOfTotal && <small className="block text-amber-800">у т. ч. застава {formatMoney(deposit)}</small>}
        </p>
        {!compact && <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="flex min-h-11 items-center gap-0.5 rounded px-1 py-1 text-sm font-medium text-gray-700 lg:hidden" data-order-line-more>
          {more ? 'менше' : 'ще'}<ChevronDown size={14} className={more ? 'rotate-180' : ''} />
        </button>}
        {/* 02.12.2026 (власник: «рядок постачальника дуже довгий»): на телефоні постачальник і дата — поруч,
            на ПК постачальник — фіксованої ширини, а не на весь залишок рядка. */}
        {/* 05.12.2026 (пакет 170, рекомендація 2): поле дати «Очікуємо» прибрано — дату ставить програма при виборі
            постачальника («Де взяти»); строки власник знає й так. */}
        {!offerSupplier && backorder && <div className={`${more ? 'block' : 'hidden'} col-span-4 lg:contents`} data-order-line-supplier>
          <div className="min-w-0 lg:order-6 lg:w-56">
            <span className={caption}>Постачальник</span>
            <SupplierQuickPicker suppliers={suppliers} value={row.supplier_id} onChange={(value) => onPatch({ supplier_id: value, supplier_hint: '', source_manual: true, expected_date: '' })} onCreate={onCreateSupplier}
              placeholder={row.supplier_hint ? row.supplier_hint : 'Пошук або новий'} />
          </div>
        </div>}
        {/* Телефон: джерело й заміна — теж під «ще». */}
        <div className={`col-span-4 flex flex-wrap items-center gap-2 lg:hidden ${more ? '' : 'hidden'}`}>{!phone && !desktop && source}{stock}{car}{replace}</div>
      </div>
      {!compact && !more && backorder && (offerSupplier || supplierName) && (
        <p className="mt-1 break-words text-sm font-medium text-gray-700 lg:hidden">Постачальник · {offerSupplier || supplierName}</p>
      )}
      {!compact && !more && backorder && supplyWarning && <p className="text-sm text-amber-800 lg:hidden">{supplyWarning}</p>}
      <OrderLineChange row={priced} showPurchase={showPurchase} />
      {row.article_warning && <p role="status" className="mt-1 text-sm text-amber-800 lg:ml-7">{row.article_warning}</p>}
      {showPurchase && !outOfTotal && (needPurchase || orderNumber(row.buy_price ?? '0')>0) &&
        <div className="lg:ml-7"><OrderLinePriceWarning name={row.name} itemType={row.item_type} buy={row.buy_price} sell={priced.sell_price} /></div>}
      {shortage && <p role="alert" className="mt-1 text-sm font-medium text-red-700 lg:ml-7">Доступно {row.stock}, потрібно {row.qty}. Зменшіть кількість або виберіть «Під замовлення».</p>}
    </div>
  )
}
