import { ArrowRight, ChevronDown, Columns2, Plus } from 'lucide-react'
import { formatMoney } from '@/lib/utils'
import { OrderSearchCompact, plainLineName, type PlainLine } from './OrderSearchCompact'
import { purchaseText } from './orderPriceView'
import type { OrderSearchRow } from './orderSearchRows'
import { resultSummary } from './orderSearchSummary'
import { copyNote, quoteStamp } from './supplierOfferSearch'
import { SupplierPhotoThumb } from './SupplierPhotoThumb'

export interface SearchFocusView { focused: boolean; hidden: number; waiting: boolean; exactCount?: number; onExpand: () => void }

interface Props {
  query: string
  rows: OrderSearchRow[]
  activeIndex: number
  replacing: boolean
  showPurchase?: boolean
  focus: SearchFocusView
  status: { loading: boolean; pending?: boolean; offline?: boolean; copyAt?: string | null; crossesFailed?: boolean }
  onPick: (row: OrderSearchRow) => boolean
  onPickPlain: (line: PlainLine) => void
  compare: (index?: number) => void
  more?: { label: string; disabled: boolean; onClick: () => void }
}

/** Один перелік для швидкого вибору. Деталі інших пропозицій відкриваються за запитом. */
export function OrderSearchFocusList({ query, rows, activeIndex, replacing, showPurchase = false, focus, status, onPick, onPickPlain, compare, more }: Props) {
  const needle = query.trim()
  const exact = focus.exactCount ?? (focus.focused ? rows.length : 0)
  const pick = (row: OrderSearchRow) => {
    if (!onPick(row) && !replacing) onPickPlain({ name: plainLineName(row), sku: row.code, price: row.price })
  }
  return (
    <section className="mt-2 bg-white" data-order-search-table data-search-focus={focus.waiting ? 'waiting' : focus.focused ? 'exact' : undefined} aria-label="Результати пошуку товару">
      {focus.waiting ? <p className="py-3 text-sm text-gray-600" data-search-status>Шукаю «{needle}» у постачальників…</p> : <>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold">{exact ? 'За номером' : 'Результати'}</h3>
          <button type="button" className="flex min-h-11 lg:min-h-9 items-center gap-1.5 text-sm font-medium text-slate-700 hover:underline"
            data-search-compare onClick={() => compare()}><Columns2 size={16} />Порівняти ціни</button>
        </div>
        {!replacing && status.loading && <p className="text-sm text-gray-600">Шукаю пропозиції…</p>}
        {!replacing && status.offline && <p className="text-sm text-amber-800">Немає зв’язку з постачальниками</p>}
        {!replacing && status.crossesFailed && <p role="status" className="text-sm text-amber-800" data-cross-error>Аналоги не вдалося перевірити</p>}
        {!replacing && status.pending && <p className="text-sm text-amber-800">Частина кросів ще завантажується</p>}
        {!replacing && typeof status.copyAt === 'string' && <p className="rounded-md bg-amber-50 px-2 py-1 text-sm text-amber-800" data-search-copy>{copyNote(status.copyAt)}</p>}
        <ul className="hidden md:block" data-search-rows>
          {rows.map((row, index) => {
            const item = resultSummary(row, query, replacing)
            const active = index === activeIndex
            return <li key={row.key} data-order-result-key={row.key} data-search-row={row.kind} data-search-active={active}>
              {index > 0 && index === exact && <h3 className="mb-1 mt-5 text-[15px] font-semibold">Аналоги</h3>}
              <div className={'grid grid-cols-[minmax(0,2fr)_minmax(0,1.15fr)_minmax(0,1.1fr)_minmax(0,1fr)_auto] items-center gap-x-2 border-l-4 px-2 py-3.5 hover:bg-gray-50 ' +
                (active ? 'rounded-lg border-slate-500 bg-slate-50' : 'border-transparent border-b border-b-gray-200')}>
                <div className="flex min-w-0 items-center gap-2">
                  {!replacing && <SupplierPhotoThumb url={row.offers.find(offer => offer.image_url)?.image_url} title={row.name} />}
                  <button type="button" onClick={() => pick(row)} className="min-h-11 lg:min-h-9 flex-1 break-words text-left" title={row.name}>
                    <strong className="block font-semibold">{item.head}</strong>
                    {item.detail && <span className="block text-sm text-gray-600">{item.detail}</span>}
                    {row.mark === 'cross' && <span className="text-sm text-slate-700" data-search-cross>Крос {needle}</span>}
                  </button>
                </div>
                <span data-search-places className={'break-words text-sm ' + (item.available ? 'text-emerald-700' : row.inStock ? 'font-medium' : 'text-gray-600')}>
                  {item.store}{row.detail ? ' · ' + row.detail : ''}
                  {item.copyAt != null && <span className="block text-amber-800" data-quote-copy>{quoteStamp(item.copyAt)}</span>}
                </span>
                <div>{item.other && <button type="button" onClick={() => compare(index)} data-search-supplier-from
                  aria-label={'Порівняти ціни для ' + item.head + ', ' + item.other.supplier}
                  className="inline-flex min-h-11 lg:min-h-9 flex-wrap items-center gap-1 text-left text-sm text-slate-700 hover:underline">
                  <span className="break-words">{item.other.supplier} · {formatMoney(item.other.retail_price)} <ChevronDown size={14} className="inline" /></span>
                  {item.other.copy_at != null && <span className="w-full text-amber-800" data-quote-copy>{quoteStamp(item.other.copy_at)}</span>}
                </button>}</div>
                <span className="text-right text-sm text-gray-600 xl:pr-8" data-search-purchase>
                  {item.lastPrice && <span className="block">Остання ціна</span>}
                  {purchaseText(item.purchase, showPurchase)}
                </span>
                <button type="button" data-avail-pick data-search-add aria-label={(replacing ? 'Замінити на ' : 'Додати ') + item.head}
                  onClick={() => pick(row)} className="flex min-h-11 lg:min-h-9 items-center justify-end gap-2 whitespace-nowrap rounded-md px-2 text-right font-semibold tabular-nums hover:bg-gray-100">
                  {item.sale ? formatMoney(item.sale) : '—'}
                  {row.inStock ? <Plus size={18} /> : <ArrowRight size={17} />}
                </button>
              </div>
            </li>
          })}
        </ul>
        <OrderSearchCompact rows={rows} all onAll={() => undefined} query={query} activeIndex={activeIndex} exactCount={exact}
          onPickRow={onPick} onPickPlain={onPickPlain} />
        {more && <button type="button" onClick={more.onClick} disabled={more.disabled} data-search-more
          className="min-h-11 lg:min-h-9 w-full text-sm font-semibold text-slate-700 hover:bg-slate-50">{more.label}</button>}
      </>}
      {focus.hidden > 0 && <button type="button" onClick={focus.onExpand} data-search-similar
        className="min-h-11 lg:min-h-9 w-full text-sm font-semibold text-slate-700 hover:bg-slate-50">Показати схожі й аналоги ({focus.hidden})</button>}
    </section>
  )
}
