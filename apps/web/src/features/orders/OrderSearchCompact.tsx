import { partTitle } from './orderAvailabilityModel'
import type { OrderSearchRow } from './orderSearchRows'
import { searchMoreButton, type SearchMore } from './searchMoreButton'
import { resultSummary } from './orderSearchSummary'
import { formatMoney } from '@/lib/utils'
import { quoteStamp } from './supplierOfferSearch'

/**
 * Телефон: короткий перелік під полем пошуку (30.11.2026, слово власника: «коли пишу артикул на телефоні, внизу
 * відкривається ціла купа інформації, якою ми не будемо користуватись — склади, фільтри. Вбив W79 — знизу фільтр Логан
 * по MANN, по WIX, по MAHLE… Не треба складів і всього іншого, лише основні крос-номери. Замовляти ми можемо де завгодно»).
 *
 * Один рядок = одна деталь: назва, виробник і номер. Один дотик — позиція в замовленні з правильною назвою.
 * Той самий вибір, що й на ПК, разом із цінами пропозиції. Єдина позначка — «є у нас»,
 * щоб не замовляти те, що лежить на полиці (тоді дотик бере товар зі складу з бронню).
 * На ПК лишається повна таблиця зі складами (OrderSearchTable.tsx).
 */
export const COMPACT_ROWS = 8

/** Назва для рядка замовлення: назва + виробник + номер, без повторів («Фільтр MANN W79» не стає «… MANN W79 MANN W79»). */
export function plainLineName(row: Pick<OrderSearchRow, 'name' | 'brand' | 'code'>): string {
  return partTitle(row.name, row.brand, row.code)
}

export interface PlainLine { name: string; sku: string; price: number | null }

export function OrderSearchCompact({ rows, all, onAll, more, onPickRow, onPickPlain, query, exactCount, activeIndex }: {
  query?: string
  exactCount?: number
  activeIndex?: number
  rows: readonly OrderSearchRow[]
  all: boolean
  onAll: () => void
  /** 05.12.2026: дочитати базу тією ж кнопкою «Показати ще» (OrderSearchTable.searchMoreButton). */
  more?: SearchMore
  onPickRow: (row: OrderSearchRow) => boolean
  onPickPlain: (line: PlainLine) => void
}) {
  const visible = all ? rows : rows.slice(0, COMPACT_ROWS)
  const hidden = rows.length - visible.length
  const moreButton = searchMoreButton(hidden, more)
  return (
    <div className="md:hidden" data-search-compact>
      <ul className="divide-y divide-gray-100">
        {visible.map((row,index) => {
          const item = query ? resultSummary(row, query, false) : null
          const ours = row.ours && (row.oursQty > 0 || row.service || row.kind === 'ours') ? row.ours : null
          const inStock = Boolean(row.ours) && (row.oursQty > 0 || row.service)
          const head = plainLineName(row).slice(row.name.trim().length).trim()
          return (
            <li key={row.key} data-order-result-key={row.key} data-search-active={activeIndex === undefined ? undefined : index === activeIndex}>
              {index > 0 && index === exactCount && <h3 className="py-2 text-[15px] font-semibold">Аналоги</h3>}
              <button type="button" data-compact-pick={ours ? 'ours' : row.inStock ? 'offer' : 'plain'}
                onClick={() => {
                  if (!onPickRow(row)) onPickPlain({ name: plainLineName(row), sku: row.code, price: row.price })
                }}
                className={'flex min-h-14 w-full items-center gap-3 px-2 py-2 text-left active:bg-gray-50 ' + (index === activeIndex ? 'rounded-lg border-l-4 border-slate-500 bg-slate-50' : '')}>
                {item ? <>
                  <span className="min-w-0 flex-1 break-words">
                    <strong className="block font-semibold">{item.head}</strong>
                    <span className="block text-sm text-gray-600">{item.detail}</span>
                    <span className={'text-sm ' + (item.available ? 'text-emerald-700' : 'text-gray-700')}>{item.store}{row.detail && ' · ' + row.detail}</span>
                    {item.copyAt != null && <span className="block text-sm text-amber-800" data-quote-copy>{quoteStamp(item.copyAt)}</span>}
                  </span>
                  <span className="text-right font-semibold tabular-nums">{item.lastPrice && <small className="block font-normal text-gray-600">Остання ціна</small>}{item.sale ? formatMoney(item.sale) : '—'}</span>
                </> : <>
                <span className="min-w-0 flex-1">
                  <span className="break-words text-[15px] leading-snug text-gray-900">{row.name || head}</span>
                  {head && row.name && head !== row.name && <span className="mt-0.5 block text-sm font-semibold text-gray-900">{head}</span>}
                </span>
                {inStock && <span data-compact-stock className="shrink-0 rounded bg-green-50 px-2 py-1 text-xs font-semibold text-green-800 ring-1 ring-green-300">є у нас{row.service ? '' : ': ' + row.oursQty}</span>}
                </>}
              </button>
            </li>
          )
        })}
      </ul>
      {moreButton && (
        <button type="button" onClick={onAll} disabled={moreButton.disabled} data-compact-more className="min-h-11 w-full border-t border-gray-100 text-sm font-medium text-slate-700 active:bg-slate-50 disabled:opacity-60">
          {moreButton.label}
        </button>
      )}
    </div>
  )
}
