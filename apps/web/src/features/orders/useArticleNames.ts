import { explicitMaker } from './orderMakerHint'
import { orderNumber } from './orderUx'
import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from '@/components/ui/Toast'
import { productApi } from '@/features/products/productApi'
import type { Product } from '@/types/product'
import { articleListSummary, createArticleMemory, isBareArticle, noneMessage, oursMessage, resolveArticle, safeToReplaceName, type ArticleFill, type ArticleLookupDeps } from './orderArticleLookup'
import { linesWithRefillCard, missedLinePatch, refillOfferPatch, refillQuery, type RefillField } from './orderLineRefill'
import { plainLineName, type PlainLine } from './OrderSearchCompact'
import type { OrderLine } from './OrderLineRow'
import type { SupplierOfferPick } from './SupplierOfferSuggestions'
import { copySuffix, searchSupplierOffers } from './supplierOfferSearch'

/**
 * Товар за артикулом у бланку замовлення (30.11.2026; окремий файл — OrderFormPage.tsx понад 1 500 рядків).
 * Правила — у orderArticleLookup.ts і orderLineRefill.ts. Дані: наш склад — база каси; постачальники — сервер, а без
 * інтернету — копія прайсів на головному ПК.
 */
export const articleLookupDeps: ArticleLookupDeps = {
  searchOurs: async query => (await productApi.search(query, 20)).data ?? [],
  // 04.12.2026: без інтернету на ПК відповідає копія прайсів головного ПК (supplierOfferSearch.ts).
  searchOffers: async query => (await searchSupplierOffers(query)).offers,
}

const lineKey = (row: OrderLine) => row.id ?? row.local_key ?? ''

/** Позиція з товару постачальника без складу й закупки — для короткого переліку на телефоні (OrderSearchCompact.tsx). */
export function plainFromOffer(pick: SupplierOfferPick): PlainLine {
  const offer = pick.offer
  return { name: plainLineName({ name: offer.name, brand: offer.brand ?? '', code: offer.number }), sku: offer.number, price: offer.retail_price > 0 ? offer.retail_price : null }
}

export function useArticleNames<T extends OrderLine>(input: {
  setItems: Dispatch<SetStateAction<T[]>>
  /** Рядки бланка на цю мить (не знімок з минулого кадру). */
  rows: () => T[]
  addProduct: (product: Product) => void
  addPlain: (line: PlainLine) => void
  /** Нова позиція з товару постачальника: склад, закупка, ціна за сіткою. */
  addOffer?: (pick: SupplierOfferPick) => void
  addManual: (name: string) => void
  deps?: ArticleLookupDeps
}) {
  const deps = input.deps ?? articleLookupDeps
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(new Set<string>())
  const busyRef = useRef(false)
  /** Номери, яких справді немає ні в нас, ні в постачальників, і пошуки в дорозі (правила — createArticleMemory). */
  const memoryRef = useRef<ReturnType<typeof createArticleMemory> | null>(null)
  const memory = memoryRef.current ??= createArticleMemory()

  /**
   * У назву чи в «Артикул / OEM» рядка вписали номер — рядок стає цим товаром: наша картка з каси або найдешевший товар
   * постачальника з точно таким номером. 05.12.2026 (пакет 167): працює й у заповненому рядку — новий номер замінює
   * попередній товар цілком (назва, артикул, закупка, ціна, постачальник); кількість лишається.
   */
  async function refill(row: T, field: RefillField, changed: boolean): Promise<void> {
    const key = lineKey(row), query = refillQuery(row, field, changed || !!row.article_warning)
    if (!key || !query) return
    const text = (item: T) => (field === 'name' ? item.name : item.sku).trim()
    // Поки шукали, рядок могли змінити чи видалити: підставляємо лише в той самий рядок із тим самим текстом.
    const same = (item: T) => lineKey(item) === key && text(item) === query && item.product_id === row.product_id
      && item.name === row.name && item.sku === row.sku && item.supplier_id === row.supplier_id
      && item.source_type === row.source_type && item.supplier_hint === row.supplier_hint && item.source_manual === row.source_manual
    const bare = field === 'sku' || isBareArticle(query) || (!!explicitMaker(query) && /\d/.test(query))
    // Номера немає: у рядку лишається він сам, а дані попереднього товару (ціни, постачальник, картка) прибираємо.
    // Рядок, де вже стоїть лише цей номер, не чіпаємо (інакше кожен прохід курсором стирав би введену ціну).
    const onlyNumber = (item: T) => !item.product_id && item.name.trim() === query && item.sku.trim() === query
    const mark = field + ':' + query
    const edits = (item: T) => ({
      ...(item.sell_manual && (!row.sell_manual || item.sell_price !== row.sell_price)
        ? { sell_price: item.sell_price, sell_manual: true, sell_auto: false } : {}),
      ...(item.buy_price !== row.buy_price || (item.buy_manual && !row.buy_manual)
        ? { buy_price: item.buy_price, buy_manual: item.buy_manual } : {}),
    }) as Partial<T>
    const leaveNumber = (warning = '') => {
      if (!bare) return
      input.setItems(rows => rows.map(item => {
        if (!same(item)) return item
        const clear = !onlyNumber(item) && (!warning || !!item.product_id || !!item.supplier_id || !!item.supplier_hint || (changed && !!item.name.trim() && item.name !== query))
        return { ...item, ...(clear ? missedLinePatch(query) : {}), ...edits(item), article_warning: warning }
      }))
    }
    if (memory.isMissed(mark)) { leaveNumber(); return }
    const flight = key + '|' + mark
    if (inFlight.current.has(flight)) return
    inFlight.current.add(flight)
    const fill = await memory.find(mark, key, query, deps, orderNumber(row.qty) || 1)
      .finally(() => inFlight.current.delete(flight))
    if (!fill || !input.rows().some(same)) return
    if (fill.kind === 'none') {
      // Немає зв'язку — це не «не знайдено»: кажемо як є й рядок не чіпаємо; запит не запам'ятовано, можна повторити.
      if (fill.insufficient) {
        const warning = 'У постачальника недостатньо товару. Перевірте кількість і повторіть пошук.'
        leaveNumber(warning)
        toast.warning(warning)
        return
      }
      if (fill.offline) {
        leaveNumber('Номер не перевірено. Для повтору натисніть Enter в артикулі або заповніть вручну.')
        if (bare || fill.noTill) toast.warning(noneMessage(fill, ''))
        return
      }
      leaveNumber()
      if (bare) toast.warning(noneMessage(fill, 'ні на складі, ні в базі постачальників'))
      return
    }
    if (fill.kind === 'ours') {
      input.setItems(rows => { const at = rows.findIndex(same); return at < 0 ? rows : linesWithRefillCard(rows, at, fill.product, query, edits(rows[at])) })
      toast.success(oursMessage(fill.product, fill.analog))
      return
    }
    const pick = fill.pick
    // Слово в назві не схоже на виробника знайденого товару («Лампа H7», «Масло 5W40») — це назва, а не артикул: не чіпаємо
    // й більше за цією назвою не питаємо.
    if (field === 'name' && !safeToReplaceName(query, pick)) { memory.skip(mark); return }
    input.setItems(rows => rows.map(item => same(item) ? { ...item, ...refillOfferPatch(pick), ...edits(item) } : item))
    toast.success(`Підставлено: ${pick.offer.name} — ${pick.offer.supplier}${copySuffix(pick.offer)}`)
  }

  /** Вставили список артикулів — кожен стає позицією. */
  async function addArticleList(lines: readonly string[]): Promise<void> {
    if (busyRef.current || !lines.length) return
    busyRef.current = true; setBusy(true)
    try {
      const fills: ArticleFill[] = []
      for (const line of lines) fills.push(await resolveArticle(line, deps))
      for (const fill of fills) {
        if (fill.kind === 'ours') input.addProduct(fill.product)
        else if (fill.kind === 'offer') { if (input.addOffer) input.addOffer(fill.pick); else input.addPlain(plainFromOffer(fill.pick)) }
        // Не знайдений артикул лишається рядком як є; повторно його не шукаємо, коли курсор вийде з назви.
        else { if (!fill.offline) memory.skip('name:' + fill.query.trim()); input.addManual(fill.query) }
      }
      const summary = articleListSummary(fills)
      if (fills.some(fill => fill.kind === 'none')) toast.warning(summary)
      else toast.success(summary)
    } finally { busyRef.current = false; setBusy(false) }
  }

  return { refill, addArticleList, articlesBusy: busy, checking: () => busyRef.current || inFlight.current.size > 0 }
}
