import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { api } from '@/lib/api'
import { formatMoney } from '@/lib/utils'
import { productApi } from '@/features/products/productApi'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import type { Product } from '@/types/product'
import { codeKey } from './orderAvailabilityModel'
import { supplierNumberOfLine } from './orderLineArticle'
import { quoteStamp } from './supplierOfferSearch'
import {
  analogOfferPatch, analogPick, analogPlaces, analogPlainPatch, loadLineAnalogs,
  type LineAnalog, type LineAnalogData, type LineAnalogDeps,
} from './orderLineAnalogs'

/**
 * Стрілка аналогів зліва від назви в рядку замовлення (05.12.2026; правила — orderLineAnalogs.ts).
 * Відкриває перелік аналогів номера цього рядка; вибір замінює назву й артикул рядка. Запит іде лише після натискання.
 */
export const lineAnalogDeps: LineAnalogDeps = {
  crosses: async sku => (await api.get<{ data: SupplierCrossAnswer }>('/api/v1/supplier-offers/crosses?q=' + encodeURIComponent(sku), { silent: true, timeoutMs: 40_000 })).data,
  cardNumbers: async productId => (await productApi.getCrossNumbers(productId)).data ?? [],
  cardAnalogs: async productId => (await productApi.getAnalogs(productId)).analogs ?? [],
  searchOurs: async sku => (await productApi.search(sku, 20)).data ?? [],
}

const SHOWN = 12

interface Props {
  phoneHeading?: boolean
  row: { sku: string; name: string; qty?: string; product_id?: string | null }
  index: number
  /** Вибрано товар постачальника або номер без наявності: поля рядка. */
  onPatch: (patch: ReturnType<typeof analogOfferPatch> | ReturnType<typeof analogPlainPatch>) => void
  /** Вибрано нашу картку: рядок стає нею (code — номер виробника аналога). */
  onPickCard: (product: Product, code: string) => void
  deps?: LineAnalogDeps
  /** Як дістати повну картку за id (каса). */
  loadCard?: (id: string) => Promise<Product>
}

const defaultLoadCard = async (id: string) => (await productApi.get(id)).data

export function OrderLineAnalogPicker({ row, index, onPatch, onPickCard, phoneHeading, deps = lineAnalogDeps, loadCard = defaultLoadCard }: Props) {
  const root = useRef<HTMLSpanElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const [data, setData] = useState<LineAnalogData | null>(null)
  const [note, setNote] = useState('')
  const sku = supplierNumberOfLine(row)
  const productId = row.product_id ?? null
  const ready = codeKey(sku).length >= 3 || !!productId

  // Рядок змінили (інший номер чи картка) — старий перелік уже не про нього.
  useEffect(() => { setOpen(false); setData(null); setAll(false); setNote('') }, [sku, productId])
  useEffect(() => {
    if (!open) return
    let active = true
    setData(null)
    void loadLineAnalogs({ sku, product_id: productId }, deps).then(answer => { if (active) setData(answer) })
    return () => { active = false }
  }, [open, sku, productId, deps])
  // Перелік останнього рядка відкривався під нижньою панеллю бланка — підтягуємо його у видиму частину.
  useEffect(() => { if (open) list.current?.scrollIntoView?.({ block: 'nearest' }) }, [open, data])
  useEffect(() => {
    if (!open) return
    const outside =(event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape) }
  }, [open])

  async function choose(analog: LineAnalog) {
    const pick = analogPick(analog, Number(row.qty) || 1)
    if (pick.kind === 'offer') { onPatch(analogOfferPatch(pick.pick)); setOpen(false); return }
    if (pick.kind === 'plain' && analog.offers.length) { setNote('Жоден постачальник не має всієї кількості. Уточніть кількість у рядку.'); return }
    if (pick.kind === 'plain') { onPatch(analogPlainPatch(analog)); setOpen(false); return }
    try {
      onPickCard(pick.product ?? await loadCard(pick.id), analog.code)
      setOpen(false)
    } catch {
      setNote('Картку цього аналога не вдалося відкрити — каса не відповіла. Спробуйте ще раз.')
    }
  }

  const analogs = data?.analogs ?? []
  const shown = all ? analogs : analogs.slice(0, SHOWN)
  return (
    <span ref={root} className="relative shrink-0" data-order-line-analogs>
      <button type="button" disabled={!ready} aria-expanded={open} aria-label={`Аналоги позиції ${index + 1}`}
        title={ready ? 'Аналоги: вибрати цю деталь іншого виробника' : 'Аналоги: спершу впишіть артикул'} onClick={() => setOpen(!open)}
        className={phoneHeading ? 'flex min-h-11 items-center gap-1 text-sm font-medium text-gray-700 disabled:opacity-50' :
          'flex min-h-11 items-center justify-center gap-0.5 px-1 text-sm font-medium sm:px-2 lg:min-h-9 rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900 focus:outline-none focus:ring-1 focus:ring-gray-400 disabled:opacity-40'}>
        Аналоги{data && analogs.length > 0 ? ' ' + analogs.length : ''}<ChevronDown size={14} className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <div ref={list} role="listbox" aria-label={`Аналоги позиції ${index + 1}`} data-order-line-analog-list
          className={(phoneHeading ? 'right-0 ' : 'left-0 ') + 'absolute top-full z-30 mt-1 max-h-80 w-[min(36rem,calc(100vw-4rem))] scroll-mb-32 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg'}>
          <p className="border-b border-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-800">Аналоги{sku ? ` для ${sku}` : ''}{data ? `: ${analogs.length}` : ''}</p>
          {!data && <p className="px-3 py-3 text-xs text-gray-500" data-order-line-analog-status>Шукаю аналоги…</p>}
          {data && !analogs.length && (
            <p className="px-3 py-3 text-xs text-gray-500" data-order-line-analog-status>
              {data.offline ? 'У нашій базі аналогів немає, а постачальників зараз не видно (немає інтернету чи звʼязку з сервером).'
                : data.pending ? 'Кроси для цього номера ще завантажуються з Омеги — спробуйте за хвилину.' : 'Аналогів для цього номера не знайдено.'}
            </p>
          )}
          {shown.map(analog => {
            const places = analogPlaces(analog)
            const choice = analogPick(analog, Number(row.qty) || 1)
            const insufficient = choice.kind === 'plain' && analog.offers.length > 0
            const price = choice.kind === 'offer'
              ? Math.max(choice.pick.offer.retail_price || 0, choice.pick.offer.purchase_price || 0)
              : analog.oursProduct?.retail_price ?? analog.price
            const head = [analog.brand, analog.code].filter(Boolean).join(' ')
            return (
              <button key={analog.key} type="button" role="option" aria-selected={false} data-order-line-analog onClick={() => { void choose(analog) }}
                className={'flex w-full flex-wrap items-center gap-2 border-b sm:flex-nowrap border-gray-100 px-3 py-2 text-left last:border-b-0 hover:bg-gray-50 focus:bg-gray-100 focus:outline-none ' + (analog.inStock ? '' : 'opacity-60')}>
                <span className="min-w-0 basis-full break-words text-left sm:flex-1">
                  {head && <span className="block text-sm font-semibold text-gray-900">{head}</span>}
                  {analog.name && <span className="line-clamp-2 break-words text-xs text-gray-600">{analog.name}</span>}
                </span>
                <span className="min-w-0 flex-1 break-words text-left text-[13px] sm:max-w-40 sm:text-right">
                  {places.ours && <span className={'block font-semibold ' + (analog.oursQty > 0 ? 'text-green-700' : 'text-orange-700')}>{places.ours}</span>}
                  {places.suppliers && <span className="block text-gray-500">{places.suppliers}</span>}
                  {!analog.inStock && !places.ours && <span className="block text-gray-400">немає в наявності</span>}
                </span>
                <span className="shrink-0 text-right text-sm font-semibold tabular-nums">{insufficient ? 'Бракує' : price ? formatMoney(price) : '—'}
                  {choice.kind === 'offer' && choice.pick.offer.copy_at != null && <span className="block font-normal text-amber-800" data-quote-copy>{quoteStamp(choice.pick.offer.copy_at)}</span>}
                </span>
              </button>
            )
          })}
          {analogs.length > shown.length && (
            <button type="button" onClick={() => setAll(true)} className="min-h-11 w-full py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 lg:min-h-9">Показати ще {analogs.length - shown.length}</button>
          )}
          {data && analogs.length > 0 && (data.offline || data.pending) && (
            <p className="border-t border-gray-100 px-3 py-1.5 text-[11px] text-amber-700">
              {data.offline ? 'Частину аналогів не вдалося перевірити.' : 'Частина кросів ще завантажується з Омеги.'}
            </p>
          )}
          {note && <p role="alert" className="border-t border-gray-100 px-3 py-1.5 text-xs font-medium text-red-700">{note}</p>}
        </div>
      )}
    </span>
  )
}
