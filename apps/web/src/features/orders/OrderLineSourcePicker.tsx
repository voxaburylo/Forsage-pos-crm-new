import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { productApi } from '@/features/products/productApi'
import type { Product } from '@/types/product'
import { copyLabel, searchSupplierOffers } from './supplierOfferSearch'
import {
  autoSourceOption, currentSourceKey, lineSourceOptions, loadLineSources, manyMakers, ourCardForLine, shownSources, sourceHint, sourceLabel, sourcePatch, withoutSupplierNote,
  type LineSourceData, type LineSourceDeps, type LineSourceRow,
} from './orderLineSources'
import { supplierNumberOfLine } from './orderLineArticle'
import { availableStock, orderNumber } from './orderUx'

/**
 * Список «Де взяти» в рядку замовлення (04.12.2026; правила — orderLineSources.ts). Замінив перемикач «Зі складу / Під
 * замовлення»: ті самі два пункти лишились, а між ними — склади постачальників цього номера від найменшої ціни.
 * Звичайний список браузера: стрілки й Enter працюють з клавіатури, на телефоні — рідне колесо вибору.
 */
export const lineSourceDeps: LineSourceDeps = {
  // 04.12.2026: без інтернету на ПК відповідає копія прайсів головного ПК (supplierOfferSearch.ts).
  searchOffers: async query => (await searchSupplierOffers(query)).offers,
  searchOurs: async query => (await productApi.search(query, 20)).data ?? [],
}

interface Props {
  compact?: boolean
  row: LineSourceRow & { stock?: number; id?: string }
  index: number
  showPurchase: boolean
  /** Назва постачальника рядка (картка програми або назва з підключення) — щоб вибраний склад лишався вибраним. */
  clientPrice?: string
  supplierName?: string
  onSelection?: (supplier: string) => void
  onShortage?: (warning: string) => void
  onPatch: (patch: Partial<LineSourceRow> & { supplier_hint?: string; sell_auto?: boolean }) => void
  /** Рядок без картки, а на нашому складі такий артикул є: зробити рядок складським. */
  onPickOurCard: (product: Product) => void
  deps?: LineSourceDeps
}

const EMPTY: LineSourceData = { offers: [], ours: [], offline: false }

export function OrderLineSourcePicker({ row, index, showPurchase, compact, clientPrice = row.sell_price, onSelection, onShortage, supplierName = '', onPatch, onPickOurCard, deps = lineSourceDeps }: Props) {
  const [result, setResult] = useState<{ sku: string; data: LineSourceData }>()
  const [all, setAll] = useState(false)
  // За внутрішнім кодом нашої картки постачальників не питаємо: для них це число — інший товар (orderLineArticle.ts).
  const autoDone = useRef('')
  const manualChoice = useRef(false)
  const sku = supplierNumberOfLine(row)
  useEffect(() => {
    let active = true
    setAll(false); manualChoice.current = false; autoDone.current = ''
    // Чекаємо, поки номер доберуть до кінця: один запит на номер, а не на кожну літеру.
    const timer = window.setTimeout(() => { void loadLineSources(sku, deps).then(answer => { if (active) setResult({ sku, data: answer }) }) }, 500)
    return () => { active = false; window.clearTimeout(timer) }
  }, [sku, deps])

  const data = result?.sku === sku ? result.data : EMPTY
  const options = lineSourceOptions(row, data.offers)
  const ourCard = ourCardForLine(row, data.ours)
  const current = currentSourceKey(row, options, new Date(), supplierName)
  const selected = options.find(option => option.key === current)
  useEffect(() => { onSelection?.(selected?.supplier ?? '') }, [selected?.supplier, onSelection])
  const need = orderNumber(row.qty ?? '1') || 1
  const shortage = selected && selected.qty < need ? 'Доступно ' + selected.qty + ' з ' + need + ' шт.'
    : current === 'supplier' && options.length > 0 && options.every(option => option.qty < need)
      ? 'Бракує товару · потрібно ' + need + ' шт.' : ''
  useEffect(() => { onShortage?.(shortage) }, [shortage, onShortage])
  const shown = shownSources(options, current, all)
  const hidden = options.length - shown.length
  const copyAt = selected?.copy_at ?? null
  const manyBrands = manyMakers(options)
  // 05.12.2026 (пакет 170): найдешевший постачальник — сам, один раз на номер; «вкажу сам» людини — не перебиваємо.
  useEffect(() => {
    if (manualChoice.current || autoDone.current === sku || row.article_warning) return
    const auto = autoSourceOption(row, options, current)
    if (!auto) return
    autoDone.current = sku
    onPatch(sourcePatch(row, auto, options))
  })
  const hint = sourceHint(current, options, row.product_id ? (current === 'warehouse' ? 0 : row.stock ?? 0) : ourCard ? availableStock(ourCard) : 0, need)

  function choose(value: string) {
    if (value === 'more') { setAll(true); return }
    if (value === 'ours') { if (ourCard) onPickOurCard(ourCard); return }
    const name = row.name_manual ? row.name : withoutSupplierNote(row.name, options, supplierName)
    manualChoice.current = true
    if (value === 'warehouse' || value === 'supplier') {
      onPatch({ name, source_manual: true, source_type: value, supplier_id: '', supplier_hint: '', expected_date: '' })
      return
    }
    const option = options.find(item => item.key === value)
    if (option) onPatch({ name, ...sourcePatch({ ...row, name }, option, options), source_manual: true })
  }

  return (
    <span className="flex min-w-0 max-w-full flex-col lg:max-w-[22rem]" data-order-line-source>
      <span className={compact ? 'relative flex min-h-11 items-center justify-between gap-2 rounded-lg focus-within:ring-2 focus-within:ring-gray-400' : 'contents'}>
      {compact && <>
        <span className="text-sm">{current === 'warehouse' ? 'Зі складу' : 'Постачальник'}</span>
        <span className="break-words text-right text-sm font-semibold">
          {current === 'warehouse' ? 'Доступно ' + (row.stock ?? '—') : selected?.supplier || supplierName || 'Вибрати'} <ChevronDown size={16} className="inline" />
        </span>
      </>}
      <select aria-label={`Джерело позиції ${index + 1}`} title="Де взяти товар: наш склад або постачальник (спочатку ті, у кого вистачає товару)"
        value={current} onChange={event => choose(event.target.value)}
        className={compact ? 'absolute inset-0 h-full w-full cursor-pointer opacity-0' : 'min-h-11 max-w-full truncate rounded-lg border border-gray-200 bg-white pl-2 pr-6 py-1 text-base lg:min-h-9 lg:max-w-[22rem] focus:outline-none focus:ring-1 focus:ring-gray-400'}>
        {row.product_id && <option value="warehouse">Зі складу</option>}
        {ourCard && <option value="ours">Наш склад · {availableStock(ourCard)} шт · {(ourCard.retail_price / 100).toFixed(0)} грн</option>}
        {shown.map(option => <option key={option.key} value={option.key}>{sourceLabel(option, showPurchase, manyBrands, compact || option.key !== current)}{option.qty < need ? ' · лише ' + option.qty + ' шт' : ''}</option>)}
        {hidden > 0 && <option value="more">Показати ще {hidden}…</option>}
        <option value="supplier">{current === 'supplier' && supplierName ? supplierName : options.length ? 'Під замовлення — постачальника вкажу сам' : 'Під замовлення'}</option>
      </select>
      </span>
      {selected && selected.sell > 0 && selected.sell !== Math.round(orderNumber(clientPrice) * 100) && (
        <span className="text-sm text-gray-700" data-offer-price>Пропозиція {(selected.sell / 100).toLocaleString('uk-UA')} грн · клієнту {(orderNumber(clientPrice) || 0).toLocaleString('uk-UA')} грн</span>
      )}
      {current === 'supplier' && shortage &&
        <span className="text-sm text-amber-800">{shortage}</span>}
      {hint && <span className={'mt-0.5 max-w-full break-words text-sm ' + (shortage ? 'text-amber-800' : 'text-gray-600')} title={hint} data-order-line-source-hint>{hint}</span>}
      {copyAt !== null && (
        <span className="mt-0.5 break-words text-sm text-amber-700" title="Звірте ціну й залишок вибраного постачальника">
          {selected?.supplier} · <span data-order-line-source-copy>{copyLabel(copyAt)}</span>
        </span>
      )}
    </span>
  )
}
