import { OrderSearchCompact, type PlainLine } from './OrderSearchCompact'
import { OrderSearchFocusList, type SearchFocusView } from './OrderSearchFocusList'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Product } from '@/types/product'
import { productApi } from '@/features/products/productApi'
import { normalizeAnalogs, queueAnalogLookup } from '@/features/pos/analogLookup'
import { formatMoney } from '@/lib/utils'
import type { SupplierOfferPick } from './SupplierOfferSuggestions'
import type { AvailabilityOurs } from './orderAvailabilityModel'
import { purchaseText, rowPurchase } from './orderPriceView'
import { bestWarehouse } from './orderSupplierRank'
import { primaryPick, type OrderSearchRow } from './orderSearchRows'
import { availableStock } from './orderUx'
import { copyNote, copyTime, dispatchNote, quoteStamp } from './supplierOfferSearch'
import { SupplierPhotoThumb } from './SupplierPhotoThumb'
import { searchMoreButton, type SearchMore } from './searchMoreButton'

/**
 * Одна таблиця результатів пошуку товару в бланку замовлення (30.11.2026, план замовлень, пакет Б, п. 8).
 * Замінила список наших товарів (OrderProductResults) і окрему таблицю «Де є» (OrderAvailability): рядок — товар,
 * колонки — «Наш склад» і кожен постачальник зі складами. Перша кнопка рядка — головна дія; Enter у полі пошуку
 * натискає її у вибраному рядку, ↓↑ вибирають рядок. Аналоги з власної бази показуються, лише коли вони є.
 */
const SHOWN_ROWS = 10
const CHIPS_PER_SUPPLIER = 3
const qtyText = (qty: number) => Number.isInteger(qty) ? String(qty) : qty.toFixed(2)

interface Props {
  showAll?: boolean
  onShowAll?: () => void
  query: string
  rows: OrderSearchRow[]
  columns: string[]
  /** Рядок, вибраний стрілками в полі пошуку. */
  activeIndex: number
  /** Заміна товару в рядку замовлення: лише наші картки. */
  replacing: boolean
  showPurchase: boolean
  /** copyAt (04.12.2026): немає інтернету — постачальники показані з копії прайсів головного ПК, звіреної в цей час. */
  status: { loading: boolean; offline: boolean; pending: boolean; article: boolean; copyAt?: string | null; crossesFailed?: boolean }
  onPickOurs: (ours: AvailabilityOurs) => void
  onPickProduct: (product: Product) => void
  onPickOffer: (pick: SupplierOfferPick) => void
  /** Телефон: позиція «під замовлення» лише з назвою й номером — постачальника менеджер вибере сам. */
  onPickPlain: (line: PlainLine) => void
  onSearch: (code: string) => void
  /** 05.12.2026: за номером показано лише сам товар (решта — за кнопкою); без цього — повна таблиця. */
  focus?: SearchFocusView
  /** 05.12.2026: у базі ще є товари за цим запитом — та сама кнопка «Показати ще» дочитує їх (таблиця лишається на місці). */
  more?: SearchMore
}

/** Стрілки ↑↓ (і ←→) — між кнопками таблиці, коли курсор уже в ній. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-avail-pick]')].filter(button => button.offsetParent !== null)
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (at < 0) return
  const next = buttons[at + step]
  if (next) { event.preventDefault(); next.focus() }
}

/** Аналоги нашої картки з власної бази. Посилання з'являється, лише коли аналоги є (раніше в кожному рядку стояло «Аналоги (0)»). */
function OurAnalogs({ product, detail, replacing, onPick }: { product: Product; detail: string; replacing: boolean; onPick: (product: Product) => void }) {
  const root = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [open, setOpen] = useState(false)
  const [analogs, setAnalogs] = useState<Product[] | null>(null)
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setVisible(true) })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) return
    let active = true
    // Лише видимі рядки, по одному запиту за раз, ті самі зв'язки каталогу, що й на касі.
    void queueAnalogLookup(() => active, () => productApi.getAnalogs(product.id))
      .then(result => { if (active && result) setAnalogs(normalizeAnalogs(product.id, result.analogs ?? [])) })
      .catch(() => { /* аналоги — підказка; без них рядок працює */ })
    return () => { active = false }
  }, [product.id, visible])
  return (
    <span ref={root} className="block">
      {/* Один рядок під назвою: код з етикетки, полиця й посилання на аналоги — щоб у таблиці вміщалось більше товарів. */}
      <span className="flex flex-wrap gap-x-2 text-[13px] text-gray-600">
        {detail && <span className="break-words">{detail}</span>}
        {analogs && analogs.length > 0 && (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="font-medium text-slate-700 hover:underline" data-search-analogs>
            {open ? 'згорнути аналоги' : `аналоги в нашій базі: ${analogs.length}`}
          </button>
        )}
      </span>
      {open && analogs && (
        <span className="mt-1 block divide-y divide-slate-100 rounded-lg border-l-2 border-slate-200 bg-slate-50/50">
          {analogs.map(analog => {
            const stock = availableStock(analog)
            return (
              <span key={analog.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5">
                <span className="min-w-0 flex-1 basis-40 break-words text-sm text-gray-800">{analog.name}</span>
                <span className={`text-[13px] ${stock > 0 ? 'text-green-700' : 'text-orange-700'}`}>{stock > 0 ? `${qtyText(stock)} ${analog.unit ?? 'шт'}` : 'немає'}</span>
                <span className="text-sm font-semibold tabular-nums">{formatMoney(analog.retail_price)}</span>
                <button type="button" data-avail-pick onClick={() => onPick(analog)} className="min-h-11 rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm font-medium text-gray-800 hover:bg-gray-50 lg:min-h-9">{replacing ? 'Замінити' : 'Додати'}</button>
              </span>
            )
          })}
        </span>
      )}
    </span>
  )
}

export function OrderSearchTable({ query, rows, columns, activeIndex, replacing, showPurchase, status, onPickOurs, onPickProduct, onPickOffer, onPickPlain, onSearch, focus, more, showAll, onShowAll }: Props) {
  const needle = query.trim()
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [comparison, setComparison] = useState<{ query: string; index?: number } | null>(null)
  const comparing = comparison?.query === needle
  useEffect(() => { setAll(false); setOpen(new Set()); setComparison(null) }, [needle])
  useEffect(() => {
    if (comparison?.index == null) return
    const row = document.querySelectorAll<HTMLElement>('[data-order-search-table] table [data-search-row]')[comparison.index]
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [comparison])
  useEffect(() => {
    if (activeIndex > 0) document.querySelectorAll<HTMLElement>('[data-search-active="true"]').forEach(node => {
      if (!node.offsetParent) return
      const footer=document.querySelector<HTMLElement>('[data-order-form-actions],[data-order-product-footer]')
      const before=node.style.scrollMarginBottom
      node.style.scrollMarginBottom=((footer?.offsetHeight ?? 0)+12)+'px'
      node.scrollIntoView({block:'nearest',behavior:'instant'})
      node.style.scrollMarginBottom=before
    })
  }, [activeIndex])

  const list = replacing ? rows.filter(row => row.kind === 'ours') : rows
  const suppliers = replacing ? [] : columns
  if (!list.length && !focus?.waiting) {
    if (!status.article || replacing) return null
    if (status.loading) return <p className="mt-2 text-sm text-gray-400" data-search-status>Шукаю в постачальників і аналоги…</p>
    if (typeof status.copyAt === 'string') return <>
      <p className="mt-2 text-sm text-amber-700" data-search-status data-search-copy>У локальній копії прайсів{copyTime(status.copyAt) ? ` від ${copyTime(status.copyAt)}` : ''} такого номера немає.</p>
      {status.crossesFailed && <p className="text-sm text-amber-800" role="status" data-cross-error>Аналоги не вдалося перевірити</p>}
    </>
    if (status.crossesFailed) return <p role="status" className="mt-2 text-sm text-amber-800" data-search-status data-cross-error>Аналоги не вдалося перевірити</p>
    if (status.offline) return <p className="mt-2 text-sm text-gray-400" data-search-status>Постачальників зараз не видно (немає інтернету чи звʼязку з сервером).</p>
    return status.pending ? <p className="mt-2 text-sm text-gray-400" data-search-status>Кроси для цього артикула ще завантажуються з Омеги — спробуйте за хвилину.</p> : null
  }
  // Вибраний стрілками рядок завжди на виду, навіть якщо він далі за перші десять.
  const shown = all || showAll ? list.length : Math.min(list.length, Math.max(SHOWN_ROWS, activeIndex + 1))
  const visible = list.slice(0, shown)
  const hidden = list.length - shown
  const moreButton = searchMoreButton(hidden, more)
  const showMore = () => { setAll(true); onShowAll?.(); if (more?.can && !more.loading) more.load() }
  if (focus && (!comparing || focus.waiting)) {
    return <OrderSearchFocusList query={query} rows={visible} activeIndex={activeIndex} replacing={replacing} showPurchase={showPurchase} focus={focus} status={status}
      more={moreButton ? { ...moreButton, onClick: showMore } : undefined} compare={index => setComparison({ query: needle, index })}
      onPick={row => pickSearchRow(row, replacing, onPickOurs, onPickOffer)} onPickPlain={onPickPlain} />
  }
  const toggle = (key: string) => setOpen(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next })
  const verb = replacing ? 'замінити' : 'під замовлення'

  const oursCell = (row: OrderSearchRow) => {
    const item = row.ours
    if (!item) return <span className="text-gray-300">—</span>
    const has = row.oursQty > 0 || row.service
    if (!has && row.kind !== 'ours') return <span className="text-gray-300">—</span>
    return (
      <button type="button" data-avail-pick data-search-ours={has ? 'stock' : 'empty'} onClick={() => onPickOurs(item)}
        title={(has ? 'Додати зі складу магазину: ' : 'Картка є, на складі немає — додати під замовлення: ') + item.name}
        className={has
          ? 'min-h-10 whitespace-nowrap rounded-lg bg-green-50 px-2 py-1 text-sm font-semibold text-green-800 ring-1 ring-green-300 hover:bg-green-100 focus:outline-none focus:ring-2 focus:ring-green-500'
          : 'min-h-10 whitespace-nowrap rounded-lg bg-white px-2 py-1 text-sm text-orange-800 ring-1 ring-orange-300 hover:bg-orange-50 focus:outline-none focus:ring-2 focus:ring-orange-500'}>
        {row.service ? 'послуга' : has ? qtyText(row.oursQty) + ' ' + (item.product?.unit ?? 'шт') : 'немає · ' + verb}{has && item.price ? ' · ' + formatMoney(item.price) : ''}
      </button>
    )
  }
  const supplierCell = (row: OrderSearchRow, supplier: string) => {
    const offers = row.offers.filter(offer => offer.supplier === supplier && offer.total_qty > 0)
    if (!offers.length) return <span className="text-gray-300">—</span>
    // 04.12.2026: ціна в кожній плашці; дешевший товар постачальника — першим.
    // 05.12.2026 (пакет 169, власник: «Київ, Дніпро не треба… просто ціну Омеги чи Автотехнікса»): плашка — товар
    // постачальника, а не його склад; склад програма вибирає сама (де товару найбільше).
    const chips = [...offers].sort((a, b) => a.retail_price - b.retail_price).flatMap(offer => { const rest = bestWarehouse(offer); return rest ? [{ offer, rest }] : [] })
    const shownChips = open.has(row.key + supplier) ? chips : chips.slice(0, CHIPS_PER_SUPPLIER)
    return (
      <div className="flex flex-wrap gap-1">
        {shownChips.map(({ offer, rest }) => (
          <button key={offer.external_id} type="button" data-avail-pick onClick={() => onPickOffer({ offer, warehouse: rest })}
            title={`${supplier}: ${offer.name} — є ${qtyText(offer.total_qty)} шт. Додати під замовлення.`}
            className="min-h-10 rounded-lg bg-white px-2 py-1 text-left text-sm text-emerald-900 ring-1 ring-emerald-300 hover:bg-emerald-50 focus:outline-none focus:ring-2 focus:ring-emerald-500">
            {/* 05.12.2026 (пакет 169): у плашці — ціна продажу й закупка; без складу, кількості й строку. */}
            {offer.retail_price > 0 ? <span className="font-semibold" data-chip-price>{formatMoney(offer.retail_price)}</span> : 'ціну не вказано'}
            {purchaseText(offer.purchase_price, showPurchase) && <span className="block text-[13px] text-gray-600" data-chip-purchase>{purchaseText(offer.purchase_price, showPurchase)}</span>}
            {offer.copy_at != null && <span className="block text-sm text-amber-800" data-quote-copy>{quoteStamp(offer.copy_at)}</span>}
            {comparing && <span className="block text-sm text-slate-600">{qtyText(rest.qty)} шт
              {dispatchNote(rest.days_to_ship, offer.copy_at) && <span className="block" data-quote-dispatch>{dispatchNote(rest.days_to_ship, offer.copy_at)}</span>}
            </span>}
          </button>
        ))}
        {chips.length > CHIPS_PER_SUPPLIER && (
          <button type="button" onClick={() => toggle(row.key + supplier)} className="px-1 text-sm text-emerald-700 underline">
            {open.has(row.key + supplier) ? 'менше' : `ще ${chips.length - CHIPS_PER_SUPPLIER}`}
          </button>
        )}
      </div>
    )
  }
  const title = (row: OrderSearchRow) => {
    const head = [row.brand, row.code].filter(Boolean).join(' ')
    return (
      <div className="flex min-w-0 items-start gap-2">
      {/* 04.12.2026: фото від постачальника — спершу з диска головного ПК (працює без інтернету). */}
      {!replacing && <SupplierPhotoThumb url={row.offers.find(offer => offer.image_url)?.image_url} title={row.name} />}
      <div className="min-w-0">
        <p className="break-words text-sm leading-snug">
          {row.mark === 'exact' && <span className="mr-1 rounded bg-gray-100 px-1 text-sm font-medium text-gray-800">шукали</span>}
          {row.mark === 'cross' && <span className="mr-1 rounded bg-slate-50 px-1 text-sm font-medium text-slate-700" data-search-cross>за крос-номером {needle}</span>}
          {row.mark === 'analog' && <span className="mr-1 rounded bg-slate-50 px-1 text-[13px] text-slate-700">аналог</span>}
          {head && <span className="mr-1.5 font-semibold text-gray-900">{head}</span>}
          <span className={head ? 'text-gray-700' : 'font-semibold text-gray-900'}>{row.name}</span>
        </p>
        {row.detail && !(row.kind === 'ours' && row.ours?.product) && <p className="break-words text-[13px] text-gray-600">{row.detail}</p>}
        {/* Категорія й опис від постачальника (GPL дає їх у прайсі). */}
        {!replacing && row.offers.filter(offer => offer.category_name || offer.description).slice(0, 1).map(offer => (
          <p key="info" className="line-clamp-1 break-words text-[13px] text-gray-600" title={offer.description ?? undefined}>{[offer.category_name, offer.description].filter(Boolean).join(' · ')}</p>
        ))}
        {row.kind === 'ours' && row.ours?.product && <OurAnalogs product={row.ours.product} detail={row.detail} replacing={replacing} onPick={onPickProduct} />}
        {row.kind === 'analog' && !replacing && <button type="button" onClick={() => onSearch(row.code)} className="text-[13px] text-slate-700 hover:underline">шукати цей номер</button>}
      </div>
      </div>
    )
  }
  const rowClass = (row: OrderSearchRow, index: number) => (index === activeIndex ? 'bg-slate-50 ring-1 ring-inset ring-slate-400 ' : '') + (row.inStock || row.kind === 'ours' ? '' : 'opacity-60')

  return (
    <section className="mt-3 rounded-xl border border-gray-200 bg-white" data-order-search-table onKeyDown={moveFocus} aria-label="Результати пошуку товару">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-gray-100 px-3 py-1.5">
        {comparing ? <button type="button" onClick={() => setComparison(null)} data-search-close-comparison
          className="min-h-10 text-sm font-semibold text-slate-700">← До списку</button> :
          <p className="text-sm font-semibold text-gray-800">Знайдено: {list.length}<span className="hidden md:inline">{suppliers.length ? ' · наш склад, ' + suppliers.join(', ') : ''}</span></p>}
        <p className="text-[13px] text-gray-600">
          {!replacing && status.loading ? 'ще шукаю в постачальників… ' : ''}{!replacing && status.offline ? 'постачальників зараз не видно. ' : ''}{!replacing && status.pending ? 'частина кросів ще завантажується з Омеги. ' : ''}
          <span className="hidden md:inline">Enter — {replacing ? 'замінити' : 'додати'} вибраний рядок · ↓↑ — вибір</span>
        </p>
        {!replacing && status.crossesFailed && <p role="status" className="text-sm text-amber-800" data-cross-error>Аналоги не вдалося перевірити</p>}
        {!replacing && typeof status.copyAt === 'string' && (
          <p className="w-full rounded-md bg-amber-50 px-2 py-1 text-[13px] font-medium text-amber-800" data-search-copy>{copyNote(status.copyAt)}</p>
        )}
      </div>

      {/* ПК: рядок на товар, колонка на кожного постачальника. */}
      <div className="max-w-full overflow-x-auto">
      <table className={comparing ? 'block w-full text-left md:table' : 'hidden w-full text-left md:table'} data-search-rows>
        <thead className="hidden bg-gray-50 text-[13px] uppercase tracking-wide text-gray-600 md:table-header-group">
          <tr>
            <th className="px-3 py-1.5 font-semibold">Товар</th>
            <th className="px-2 py-1.5 font-semibold">Наш склад</th>
            {suppliers.map(supplier => <th key={supplier} className="px-2 py-1.5 font-semibold">{supplier}</th>)}
            <th className="px-3 py-1.5 text-right font-semibold">Ціна{suppliers.length ? ' від' : ''}{showPurchase ? ' / закупка' : ''}</th>
          </tr>
        </thead>
        <tbody className="block divide-y divide-gray-100 align-top md:table-row-group">
          {visible.map((row, index) => (
            <tr key={row.key} className={'block py-2 md:table-row ' + rowClass(row, index)} data-order-result-key={row.key} data-search-row={row.kind} data-search-active={index === activeIndex ? 'true' : undefined}>
              <td className="block px-3 py-1.5 md:table-cell">{title(row)}</td>
              <td className={(row.ours ? 'flex' : 'hidden') + ' items-center justify-between gap-2 px-3 py-1.5 md:table-cell md:px-2'}>
                <span className="text-sm md:hidden">Наш склад</span>{oursCell(row)}
              </td>
              {suppliers.map(supplier => <td key={supplier} className={(row.offers.some(offer => offer.supplier === supplier && offer.total_qty > 0) ? 'flex' : 'hidden') + ' items-center justify-between gap-2 px-3 py-1.5 md:table-cell md:px-2'}>
                <span className="break-words text-sm md:hidden">{supplier}</span>{supplierCell(row, supplier)}
              </td>)}
              <td className={(row.ours ? 'block' : 'hidden') + ' whitespace-nowrap px-3 py-1.5 text-right text-sm font-semibold tabular-nums md:table-cell'}>{row.price != null ? formatMoney(row.price) : '—'}
                {purchaseText(rowPurchase(row), showPurchase) && <span className="block text-[13px] font-normal text-gray-600" data-search-purchase>{purchaseText(rowPurchase(row), showPurchase)}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      {/* Телефон: короткий перелік «назва · виробник і номер» без складів (OrderSearchCompact.tsx). Під час заміни товару — лише наші картки. */}
      {!comparing && <OrderSearchCompact rows={list} all={all} onAll={showMore} more={more}
        onPickRow={row => pickSearchRow(row, replacing, onPickOurs, onPickOffer)} onPickPlain={onPickPlain} />}

      {moreButton && (
        <button type="button" onClick={showMore} disabled={moreButton.disabled} className={(comparing ? '' : 'hidden md:block ') + 'w-full border-t border-gray-100 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60'} data-search-more>
          {moreButton.label}
        </button>
      )}
    </section>
  )
}

/** Головна дія рядка для Enter у полі пошуку (див. primaryPick). */
export function pickSearchRow(row: OrderSearchRow, replacing: boolean, onPickOurs: (ours: AvailabilityOurs) => void, onPickOffer: (pick: SupplierOfferPick) => void): boolean {
  const pick = primaryPick(row, replacing)
  if (!pick) return false
  if (pick.kind === 'ours') onPickOurs(pick.ours)
  else onPickOffer(pick.pick)
  return true
}
