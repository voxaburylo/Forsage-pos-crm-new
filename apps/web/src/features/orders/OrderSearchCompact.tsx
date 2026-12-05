import type { OrderSearchRow } from './orderSearchRows'
import { searchMoreButton, type SearchMore } from './searchMoreButton'

/**
 * Телефон: короткий перелік під полем пошуку (30.11.2026, слово власника: «коли пишу артикул на телефоні, внизу
 * відкривається ціла купа інформації, якою ми не будемо користуватись — склади, фільтри. Вбив W79 — знизу фільтр Логан
 * по MANN, по WIX, по MAHLE… Не треба складів і всього іншого, лише основні крос-номери. Замовляти ми можемо де завгодно»).
 *
 * Один рядок = одна деталь: назва, виробник і номер. Один дотик — позиція в замовленні з правильною назвою.
 * Постачальника, склад і дату програма не підставляє: де замовляти, менеджер вирішує сам. Єдина позначка — «є у нас»,
 * щоб не замовляти те, що лежить на полиці (тоді дотик бере товар зі складу з бронню).
 * На ПК лишається повна таблиця зі складами (OrderSearchTable.tsx).
 */
export const COMPACT_ROWS = 8

/** Назва для рядка замовлення: назва + виробник + номер, без повторів («Фільтр MANN W79» не стає «… MANN W79 MANN W79»). */
export function plainLineName(row: Pick<OrderSearchRow, 'name' | 'brand' | 'code'>): string {
  const key = (value: string) => value.toUpperCase().replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')
  const name = row.name.trim()
  const parts = [name]
  for (const extra of [row.brand.trim(), row.code.trim()]) {
    if (extra && !key(parts.join(' ')).includes(key(extra))) parts.push(extra)
  }
  return parts.filter(Boolean).join(' ').slice(0, 300)
}

export interface PlainLine { name: string; sku: string; price: number | null }

export function OrderSearchCompact({ rows, all, onAll, more, onPickOurs, onPickPlain }: {
  rows: readonly OrderSearchRow[]
  all: boolean
  onAll: () => void
  /** 05.12.2026: дочитати базу тією ж кнопкою «Показати ще» (OrderSearchTable.searchMoreButton). */
  more?: SearchMore
  onPickOurs: (row: OrderSearchRow) => void
  onPickPlain: (line: PlainLine) => void
}) {
  const visible = all ? rows : rows.slice(0, COMPACT_ROWS)
  const hidden = rows.length - visible.length
  const moreButton = searchMoreButton(hidden, more)
  return (
    <div className="md:hidden" data-search-compact>
      <ul className="divide-y divide-gray-100">
        {visible.map(row => {
          const ours = row.ours && (row.oursQty > 0 || row.service || row.kind === 'ours') ? row.ours : null
          const inStock = Boolean(row.ours) && (row.oursQty > 0 || row.service)
          const head = [row.brand, row.code].filter(Boolean).join(' ')
          return (
            <li key={row.key}>
              <button type="button" data-compact-pick={ours ? 'ours' : 'plain'}
                onClick={() => ours ? onPickOurs(row) : onPickPlain({ name: plainLineName(row), sku: row.code, price: row.price })}
                className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left active:bg-yellow-50">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 break-words text-sm leading-snug text-gray-900">{row.name || head}</span>
                  {head && row.name && head !== row.name && <span className="mt-0.5 block text-sm font-semibold text-gray-900">{head}</span>}
                </span>
                {inStock && <span data-compact-stock className="shrink-0 rounded bg-green-50 px-2 py-1 text-xs font-semibold text-green-800 ring-1 ring-green-300">є у нас{row.service ? '' : ': ' + row.oursQty}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {moreButton && (
        <button type="button" onClick={onAll} disabled={moreButton.disabled} data-compact-more className="min-h-11 w-full border-t border-gray-100 text-sm font-medium text-blue-700 active:bg-blue-50 disabled:opacity-60">
          {moreButton.label}
        </button>
      )}
    </div>
  )
}
