import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { api } from '@/lib/api'
import { formatMoney } from '@/lib/utils'
import type { Product } from '@/types/product'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import { looksLikeArticle, type SupplierOffer, type SupplierOfferPick } from './SupplierOfferSuggestions'
import { buildAvailability, sortedStock, supplierColumns, type AvailabilityOurs, type AvailabilityRow } from './orderAvailabilityModel'

/**
 * 30.11.2026, власник: «вбив артикул — і показують, на якому складі є товар: на нашому, на Омезі чи на GPL, назва товару —
 * щоб менеджеру з підбору було зручно й швидко». Таблиця «Де є»: сам артикул і аналоги за кросами; у рядку — наш склад
 * і склади кожного постачальника. Натиск на склад кладе рядок у замовлення; стрілки ↑↓ ходять кнопками таблиці.
 * Товари постачальників — з сервера (потрібен інтернет); наш залишок — з каси, коли картка знайдена пошуком.
 */
const SHOWN_ROWS = 12
const CHIPS_PER_SUPPLIER = 3
const qtyText = (qty: number) => Number.isInteger(qty) ? String(qty) : qty.toFixed(2)

interface Props {
  query: string
  local: Product[]
  onPickOffer: (pick: SupplierOfferPick) => void
  onPickOurs: (ours: AvailabilityOurs) => void
  onSearch: (code: string) => void
  showPurchase: boolean
}

function useSupplierAnswers(needle: string) {
  const [direct, setDirect] = useState<SupplierOffer[]>([])
  const [crosses, setCrosses] = useState<SupplierCrossAnswer | null>(null)
  const [state, setState] = useState<{ direct: 'idle' | 'loading' | 'done' | 'failed'; crosses: 'idle' | 'loading' | 'done' | 'failed' }>({ direct: 'idle', crosses: 'idle' })
  useEffect(() => {
    setDirect([]); setCrosses(null)
    if (!looksLikeArticle(needle)) { setState({ direct: 'idle', crosses: 'idle' }); return }
    setState({ direct: 'loading', crosses: 'loading' })
    let cancelled = false
    const q = encodeURIComponent(needle)
    // Прямий пошук швидкий; кроси можуть чекати Омегу (до 40 с) — показуємо, що вже прийшло.
    const fast = window.setTimeout(() => {
      api.get<{ data: SupplierOffer[] }>('/api/v1/supplier-offers/search?q=' + q, { silent: true, timeoutMs: 10_000 })
        .then(answer => { if (!cancelled) { setDirect(answer.data); setState(current => ({ ...current, direct: 'done' })) } },
          () => { if (!cancelled) setState(current => ({ ...current, direct: 'failed' })) })
    }, 350)
    const slow = window.setTimeout(() => {
      api.get<{ data: SupplierCrossAnswer }>('/api/v1/supplier-offers/crosses?q=' + q, { silent: true, timeoutMs: 40_000 })
        .then(answer => { if (!cancelled) { setCrosses(answer.data); setState(current => ({ ...current, crosses: 'done' })) } },
          () => { if (!cancelled) setState(current => ({ ...current, crosses: 'failed' })) })
    }, 600)
    return () => { cancelled = true; window.clearTimeout(fast); window.clearTimeout(slow) }
  }, [needle])
  return { direct, crosses, state }
}

/** Стрілки ↑↓ (і ←→) — між кнопками таблиці; Enter натискає кнопку сам (це звичайні кнопки). */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-avail-pick]')].filter(button => button.offsetParent !== null)
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (at < 0) return
  const next = buttons[at + step]
  if (next) { event.preventDefault(); next.focus() }
}

export function OrderAvailability({ query, local, onPickOffer, onPickOurs, onSearch, showPurchase }: Props) {
  const needle = query.trim()
  const { direct, crosses, state } = useSupplierAnswers(needle)
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  useEffect(() => { setAll(false); setOpen(new Set()) }, [needle])
  const rows = useMemo(() => buildAvailability({ query: needle, direct, local, crosses }), [needle, direct, local, crosses])
  const columns = useMemo(() => supplierColumns(rows), [rows])
  if (!looksLikeArticle(needle)) return null

  const withStock = rows.filter(row => row.inStock || row.isQuery)
  const without = rows.filter(row => !row.inStock && !row.isQuery)
  const visible = all ? [...withStock, ...without] : withStock.slice(0, SHOWN_ROWS)
  const hidden = all ? 0 : rows.length - visible.length
  const loading = state.direct === 'loading' || state.crosses === 'loading'
  const offline = state.direct === 'failed' && state.crosses === 'failed'
  const toggle = (key: string) => setOpen(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })

  const oursCell = (row: AvailabilityRow) => {
    const item = row.ours.find(ours => ours.qty > 0)
    if (!item) return <span className="text-gray-300">—</span>
    return (
      <button type="button" data-avail-pick onClick={() => onPickOurs(item)} title={'Додати зі складу магазину: ' + item.name}
        className="rounded-lg bg-green-50 px-2 py-1 text-xs font-semibold text-green-800 ring-1 ring-green-300 hover:bg-green-100 focus:outline-none focus:ring-2 focus:ring-green-500">
        {qtyText(row.oursQty)} шт{item.price ? ' · ' + formatMoney(item.price) : ''}
      </button>
    )
  }
  const supplierCell = (row: AvailabilityRow, supplier: string) => {
    const offers = row.offers.filter(offer => offer.supplier === supplier && offer.total_qty > 0)
    if (!offers.length) return <span className="text-gray-300">—</span>
    const chips = offers.flatMap(offer => sortedStock(offer).map(rest => ({ offer, rest })))
    const shown = open.has(row.key + supplier) ? chips : chips.slice(0, CHIPS_PER_SUPPLIER)
    return (
      <div className="flex flex-wrap gap-1">
        {shown.map(({ offer, rest }) => (
          <button key={offer.external_id + rest.warehouse} type="button" data-avail-pick onClick={() => onPickOffer({ offer, warehouse: rest })}
            title={`${supplier}: ${offer.name} — ${formatMoney(offer.retail_price)}${showPurchase && offer.purchase_price ? ', закупка ' + formatMoney(offer.purchase_price) : ''}. Додати під замовлення.`}
            className="rounded-lg bg-white px-2 py-1 text-xs text-emerald-900 ring-1 ring-emerald-300 hover:bg-emerald-50 focus:outline-none focus:ring-2 focus:ring-emerald-500">
            {rest.warehouse} — {qtyText(rest.qty)}{rest.days_to_ship != null ? ` · ${rest.days_to_ship} дн.` : ''}
          </button>
        ))}
        {chips.length > CHIPS_PER_SUPPLIER && (
          <button type="button" onClick={() => toggle(row.key + supplier)} className="px-1 text-xs text-emerald-700 underline">
            {open.has(row.key + supplier) ? 'менше' : `ще ${chips.length - CHIPS_PER_SUPPLIER}`}
          </button>
        )}
      </div>
    )
  }
  const title = (row: AvailabilityRow) => (
    <div className="min-w-0">
      <p className="text-sm">
        {row.isQuery ? <span className="mr-1 rounded bg-yellow-100 px-1 text-[11px] font-semibold text-yellow-800">шукали</span>
          : <span className="mr-1 rounded bg-blue-50 px-1 text-[11px] text-blue-700">аналог</span>}
        <span className="font-semibold text-gray-900">{[row.brand, row.code].filter(Boolean).join(' ')}</span>
      </p>
      {row.name && <p className="line-clamp-2 break-words text-xs text-gray-600">{row.name}</p>}
      {/* 25.11.2026: категорія й опис від постачальника (GPL дає їх у прайсі) — як було в зеленому блоці. */}
      {row.offers.filter(offer => offer.category_name || offer.description).slice(0, 1).map(offer => (
        <p key="info" className="line-clamp-1 break-words text-[11px] text-gray-500" title={offer.description ?? undefined}>{[offer.category_name, offer.description].filter(Boolean).join(' · ')}</p>
      ))}
      {!row.isQuery && <button type="button" onClick={() => onSearch(row.code)} className="text-[11px] text-blue-700 hover:underline">шукати цей номер</button>}
    </div>
  )

  if (!rows.length) {
    if (loading) return <p className="mt-2 text-xs text-gray-400">Шукаю в постачальників і аналоги…</p>
    if (offline) return <p className="mt-2 text-xs text-gray-400">Постачальників зараз не видно (немає інтернету чи звʼязку з сервером).</p>
    return crosses?.pending ? <p className="mt-2 text-xs text-gray-400">Кроси для цього артикула ще завантажуються з Омеги — спробуйте за хвилину.</p> : null
  }
  return (
    <section className="mt-3 rounded-xl border border-gray-200 bg-white" data-order-availability onKeyDown={moveFocus} aria-label="Де є товар">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-gray-100 px-3 py-1.5">
        <p className="text-xs font-semibold text-gray-800">Де є: наш склад{columns.length ? ', ' + columns.join(', ') : ''}</p>
        <p className="text-[11px] text-gray-500">
          {loading ? 'ще шукаю аналоги… ' : ''}{crosses?.pending ? 'частина кросів ще завантажується з Омеги. ' : ''}Натисніть склад — рядок ляже в замовлення.
        </p>
      </div>

      {/* ПК: таблиця з колонкою на кожного постачальника. */}
      <table className="hidden w-full text-left md:table" data-availability-table>
        <thead className="bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
          <tr>
            <th className="px-3 py-1.5 font-semibold">Товар</th>
            <th className="px-2 py-1.5 font-semibold">Наш склад</th>
            {columns.map(supplier => <th key={supplier} className="px-2 py-1.5 font-semibold">{supplier}</th>)}
            <th className="px-3 py-1.5 text-right font-semibold">Ціна від</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 align-top">
          {visible.map(row => (
            <tr key={row.key} className={row.inStock ? '' : 'opacity-60'} data-availability-row={row.isQuery ? 'query' : 'analog'}>
              <td className="max-w-[18rem] px-3 py-2">{title(row)}</td>
              <td className="px-2 py-2">{oursCell(row)}</td>
              {columns.map(supplier => <td key={supplier} className="px-2 py-2">{supplierCell(row, supplier)}</td>)}
              <td className="whitespace-nowrap px-3 py-2 text-right text-sm font-semibold tabular-nums">{row.price != null ? formatMoney(row.price) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Телефон: картка на рядок — наш склад і кожен постачальник окремим рядком під назвою. */}
      <ul className="divide-y divide-gray-100 md:hidden" data-availability-cards>
        {visible.map(row => (
          <li key={row.key} className={`space-y-1.5 px-3 py-2 ${row.inStock ? '' : 'opacity-60'}`}>
            <div className="flex items-start justify-between gap-2">{title(row)}
              <span className="shrink-0 text-sm font-semibold tabular-nums">{row.price != null ? 'від ' + formatMoney(row.price) : ''}</span>
            </div>
            <div className="flex items-center gap-2 text-xs"><span className="w-16 shrink-0 text-gray-500">Наш склад</span>{oursCell(row)}</div>
            {columns.filter(supplier => row.offers.some(offer => offer.supplier === supplier && offer.total_qty > 0)).map(supplier => (
              <div key={supplier} className="flex items-start gap-2 text-xs"><span className="w-16 shrink-0 pt-1 text-gray-500">{supplier}</span>{supplierCell(row, supplier)}</div>
            ))}
          </li>
        ))}
      </ul>

      {hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="w-full border-t border-gray-100 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50" data-availability-more>
          Показати ще {hidden}{without.length ? ` (з них без наявності ${without.length})` : ''}
        </button>
      )}
    </section>
  )
}
