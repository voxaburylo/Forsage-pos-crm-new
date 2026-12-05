import { useEffect, useRef, useState } from 'react'
import { productApi } from '@/features/products/productApi'
import type { Product } from '@/types/product'
import { copyLabel, offersCopyAt, searchSupplierOffers } from './supplierOfferSearch'
import {
  autoSourceOption, currentSourceKey, lineSourceOptions, loadLineSources, manyMakers, ourCardForLine, shownSources, sourceHint, sourceLabel, sourcePatch,
  type LineSourceData, type LineSourceDeps, type LineSourceOption, type LineSourceRow,
} from './orderLineSources'
import { supplierNumberOfLine } from './orderLineArticle'
import { availableStock } from './orderUx'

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
  row: LineSourceRow & { stock?: number; id?: string }
  index: number
  showPurchase: boolean
  /** Назва постачальника рядка (картка програми або назва з підключення) — щоб вибраний склад лишався вибраним. */
  supplierName?: string
  onPatch: (patch: Partial<LineSourceRow> & { supplier_hint?: string; sell_auto?: boolean }) => void
  /** Рядок без картки, а на нашому складі такий артикул є: зробити рядок складським. */
  onPickOurCard: (product: Product) => void
  deps?: LineSourceDeps
}

const EMPTY: LineSourceData = { offers: [], ours: [], offline: false }

export function OrderLineSourcePicker({ row, index, showPurchase, supplierName = '', onPatch, onPickOurCard, deps = lineSourceDeps }: Props) {
  const [data, setData] = useState<LineSourceData>(EMPTY)
  const [all, setAll] = useState(false)
  // За внутрішнім кодом нашої картки постачальників не питаємо: для них це число — інший товар (orderLineArticle.ts).
  const sku = supplierNumberOfLine(row)
  useEffect(() => {
    let active = true
    setData(EMPTY); setAll(false)
    // Чекаємо, поки номер доберуть до кінця: один запит на номер, а не на кожну літеру.
    const timer = window.setTimeout(() => { void loadLineSources(sku, deps).then(answer => { if (active) setData(answer) }) }, 500)
    return () => { active = false; window.clearTimeout(timer) }
  }, [sku, deps])

  const options = lineSourceOptions(row, data.offers)
  const ourCard = ourCardForLine(row, data.ours)
  const current = currentSourceKey(row, options, new Date(), supplierName)
  const shown = shownSources(options, current, all)
  const hidden = options.length - shown.length
  const copyAt = offersCopyAt(data.offers)
  const manyBrands = manyMakers(options)
  // 05.12.2026 (пакет 170): найдешевший постачальник — сам, один раз на номер; «вкажу сам» людини — не перебиваємо.
  const autoDone = useRef('')
  const manualChoice = useRef(false)
  useEffect(() => {
    if (manualChoice.current || autoDone.current === sku) return
    const auto = autoSourceOption(row, options, current)
    if (!auto) return
    autoDone.current = sku
    onPatch(sourcePatch(row, auto, options))
  })
  const hint = sourceHint(current, options, row.product_id ? (current === 'warehouse' ? 0 : row.stock ?? 0) : ourCard ? availableStock(ourCard) : 0)

  function choose(value: string) {
    if (value === 'more') { setAll(true); return }
    if (value === 'warehouse') { onPatch({ source_type: 'warehouse', supplier_id: '', supplier_hint: '', expected_date: '' }); return }
    if (value === 'supplier') { manualChoice.current = true; onPatch({ source_type: 'supplier', supplier_id: '', supplier_hint: '', expected_date: '' }); return }
    if (value === 'ours') { if (ourCard) onPickOurCard(ourCard); return }
    const option: LineSourceOption | undefined = options.find(item => item.key === value)
    if (option) onPatch(sourcePatch(row, option, options))
  }

  return (
    <span className="flex min-w-0 flex-col" data-order-line-source>
      <select aria-label={`Джерело позиції ${index + 1}`} title="Де взяти товар: наш склад або постачальник (найдешевший — першим)"
        value={current} onChange={event => choose(event.target.value)}
        className="max-w-[19rem] rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-300">
        {row.product_id && <option value="warehouse">Зі складу</option>}
        {ourCard && <option value="ours">Наш склад · {availableStock(ourCard)} шт · {(ourCard.retail_price / 100).toFixed(0)} грн</option>}
        {shown.map(option => <option key={option.key} value={option.key}>{sourceLabel(option, showPurchase, manyBrands)}</option>)}
        {hidden > 0 && <option value="more">Показати ще {hidden}…</option>}
        <option value="supplier">Під замовлення{options.length ? ' — постачальника вкажу сам' : ''}</option>
      </select>
      {hint && <span className="mt-0.5 max-w-[19rem] truncate text-[11px] text-blue-700" title={hint} data-order-line-source-hint>{hint}</span>}
      {copyAt !== null && options.length > 0 && (
        <span className="mt-0.5 max-w-[19rem] truncate text-[11px] text-amber-700" title="Немає звʼязку з сервером: ціни й залишки постачальників — на час цієї копії" data-order-line-source-copy>{copyLabel(copyAt)}</span>
      )}
    </span>
  )
}
