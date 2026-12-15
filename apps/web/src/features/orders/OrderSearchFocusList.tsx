import { formatMoney } from '@/lib/utils'
import { OrderSearchCompact, type PlainLine } from './OrderSearchCompact'
import { focusPlaces } from './orderSearchFocus'
import { purchaseText, rowPurchase, supplierFromPurchase } from './orderPriceView'
import type { OrderSearchRow } from './orderSearchRows'
import { copyNote } from './supplierOfferSearch'
import { SupplierPhotoThumb } from './SupplierPhotoThumb'

/**
 * Пошук за номером у бланку замовлення: сам товар одним стислим рядком (05.12.2026, слово власника: «занадто багато
 * інформації, перевантажено… вбив каталожний номер — саме він і підтягується»; правила — orderSearchFocus.ts).
 *
 * У рядку — назва, де товар є («у нас 2 шт», «Омега, GPL») і ціна. Складів, строків і плашок тут немає: склад
 * постачальника вибирають уже в рядку замовлення (список «Де взяти»). Усе схоже й аналоги — за кнопкою внизу.
 */
export interface SearchFocusView { focused: boolean; hidden: number; waiting: boolean; onExpand: () => void }

interface Props {
  query: string
  rows: OrderSearchRow[]
  activeIndex: number
  replacing: boolean
  /** 05.12.2026 (пакет 169): під ціною продажу — закупка (кому дозволено). */
  showPurchase?: boolean
  focus: SearchFocusView
  status: { loading: boolean; copyAt?: string | null }
  /** Головна дія рядка — та сама, що й Enter у полі пошуку. */
  onPick: (row: OrderSearchRow) => boolean
  onPickPlain: (line: PlainLine) => void
}

export function OrderSearchFocusList({ query, rows, activeIndex, replacing, showPurchase = false, focus, status, onPick, onPickPlain }: Props) {
  const needle = query.trim()
  const similar = focus.hidden > 0 && (
    <button type="button" onClick={focus.onExpand} data-search-similar
      className="min-h-11 w-full border-t border-gray-100 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-50">
      Показати схожі й аналоги ({focus.hidden})
    </button>
  )
  if (focus.waiting) {
    return (
      <section className="mt-3 rounded-xl border border-gray-200 bg-white" data-order-search-table data-search-focus="waiting" aria-label="Результати пошуку товару">
        <p className="px-3 py-2 text-xs text-gray-500" data-search-status>Шукаю «{needle}» у постачальників…</p>
        {similar}
      </section>
    )
  }
  return (
    <section className="mt-3 rounded-xl border border-gray-200 bg-white" data-order-search-table data-search-focus="exact" aria-label="Результати пошуку товару">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-gray-100 px-3 py-1.5">
        <p className="text-xs font-semibold text-gray-800">За номером «{needle}»: {rows.length}</p>
        <p className="hidden text-[11px] text-gray-500 md:block">
          {!replacing && status.loading ? 'аналоги ще шукаю… ' : ''}Enter — {replacing ? 'замінити' : 'додати'}{rows.length > 1 ? ' вибраний · ↓↑ — вибір' : ''}
        </p>
        {!replacing && typeof status.copyAt === 'string' && (
          <p className="w-full rounded-md bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800" data-search-copy>{copyNote(status.copyAt)}</p>
        )}
      </div>

      {/* ПК: один рядок на товар. */}
      <ul className="hidden divide-y divide-gray-100 md:block" data-search-rows>
        {rows.map((row, index) => {
          const head = [row.brand, row.code].filter(Boolean).join(' ')
          const places = focusPlaces(row)
          return (
            <li key={row.key} data-search-row={row.kind} data-search-active={index === activeIndex ? 'true' : undefined}
              className={'flex items-center gap-3 px-3 py-2 ' + (index === activeIndex ? 'bg-yellow-50 ring-2 ring-inset ring-yellow-300' : '')}>
              {!replacing && <SupplierPhotoThumb url={row.offers.find(offer => offer.image_url)?.image_url} title={row.name} />}
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm leading-snug">
                  {head && <span className="mr-1.5 font-semibold text-gray-900">{head}</span>}
                  <span className={head ? 'text-gray-700' : 'font-semibold text-gray-900'}>{row.name}</span>
                </p>
                {row.detail && <p className="break-words text-[11px] text-gray-500">{row.detail}</p>}
              </div>
              <p className="shrink-0 text-right text-xs" data-search-places>
                {places.ours && <span className={'block font-semibold ' + (places.oursHas ? 'text-green-700' : 'text-orange-700')}>{places.ours}</span>}
                {!replacing && places.suppliers && <span className="block text-gray-500">{places.suppliers}</span>}
              </p>
              <p className="w-36 shrink-0 text-right text-sm font-semibold tabular-nums">
                {row.price != null ? formatMoney(row.price) : '—'}
                {purchaseText(rowPurchase(row), showPurchase) && <span className="block text-[11px] font-normal text-gray-500" data-search-purchase>{purchaseText(rowPurchase(row), showPurchase)}</span>}
                {/* 05.12.2026: ціна рядка нашої картки — наша; найдешевший постачальник — окремо. */}
                {!replacing && row.supplierFrom != null && <span className="block text-[11px] font-normal text-gray-500" data-search-supplier-from>у постач. від {formatMoney(row.supplierFrom)}{showPurchase && supplierFromPurchase(row) ? ', ' + purchaseText(supplierFromPurchase(row), true) : ''}</span>}
              </p>
              <button type="button" data-avail-pick data-search-add onClick={() => onPick(row)}
                className="min-h-10 shrink-0 rounded-lg bg-yellow-400 px-3 py-1.5 text-sm font-semibold hover:bg-yellow-500 focus:outline-none focus:ring-2 focus:ring-yellow-600">
                {replacing ? 'Замінити' : 'Додати'}
              </button>
            </li>
          )
        })}
      </ul>

      {/* Телефон: той самий короткий перелік, що й раніше (OrderSearchCompact.tsx). */}
      <OrderSearchCompact rows={rows} all onAll={() => undefined} onPickRow={onPick} onPickPlain={onPickPlain} />
      {similar}
    </section>
  )
}
