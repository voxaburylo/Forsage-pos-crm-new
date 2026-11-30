import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { api } from '@/lib/api'
import { toast } from '@/components/ui/Toast'
import { productApi } from '@/features/products/productApi'
import type { Product } from '@/types/product'
import { articleListSummary, isBareArticle, offerPick, resolveArticle, safeToReplaceName, shouldFillName, type ArticleFill, type ArticleLookupDeps } from './orderArticleLookup'
import { supplierOfferFields } from './orderAvailabilityModel'
import { availableStock } from './orderUx'
import type { OrderLine } from './OrderLineRow'
import type { SupplierOffer, SupplierOfferPick } from './SupplierOfferSuggestions'

/**
 * Назва за артикулом у бланку замовлення (30.11.2026; окремий файл — OrderFormPage.tsx понад 1 500 рядків).
 * Правила — у orderArticleLookup.ts. Дані: наш склад — база каси; постачальники — сервер (потрібен зв'язок).
 */
export const articleLookupDeps: ArticleLookupDeps = {
  searchOurs: async query => (await productApi.search(query, 20)).data ?? [],
  searchOffers: async query => (await api.get<{ data: SupplierOffer[] }>('/api/v1/supplier-offers/search?q=' + encodeURIComponent(query), { silent: true, timeoutMs: 10_000 })).data ?? [],
}

const lineKey = (row: OrderLine) => row.id ?? row.local_key ?? ''
const hasPrice = (value: string | undefined) => Number(String(value ?? '').replace(',', '.')) > 0

/** Поля рядка з товару постачальника; кількість і вже введену ціну продажу не чіпаємо. */
export function filledLine<T extends OrderLine>(row: T, pick: SupplierOfferPick, now = new Date()): T {
  const fields = supplierOfferFields(pick, now)
  return { ...row, ...fields, sell_price: hasPrice(row.sell_price) ? row.sell_price : fields.sell_price, sell_auto: hasPrice(row.sell_price) ? row.sell_auto : false }
}

export function useArticleNames<T extends OrderLine>(input: {
  setItems: Dispatch<SetStateAction<T[]>>
  /** Рядки бланка на цю мить (не знімок з минулого кадру). */
  rows: () => T[]
  addProduct: (product: Product) => void
  addOffer: (pick: SupplierOfferPick) => void
  addManual: (name: string) => void
  deps?: ArticleLookupDeps
}) {
  const deps = input.deps ?? articleLookupDeps
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  /** Назви, які вже шукали й не знайшли, — щоб не питати сервер при кожному виході з поля. */
  const missed = useRef(new Set<string>())

  /** У назві рядка вписали артикул — підставити назву, виробника, постачальника й ціну. */
  async function fillLineName(row: T): Promise<void> {
    const key = lineKey(row), query = row.name.trim()
    if (!key || !shouldFillName(row) || missed.current.has(query)) return
    missed.current.add(query)
    const fill = await resolveArticle(query, deps)
    // Немає зв'язку — це не «не знайдено»: кажемо як є і дозволяємо спробувати ще раз.
    if (fill.kind === 'none' && fill.offline) {
      missed.current.delete(query)
      if (isBareArticle(query)) toast.warning(`Немає зв'язку з базою постачальників — назву для «${query}» не підставлено. Допишіть вручну або спробуйте пізніше.`)
      return
    }
    if (fill.kind === 'none') { if (isBareArticle(query)) toast.warning(`«${query}» не знайдено в базі постачальників — допишіть назву вручну.`); return }
    if (fill.kind === 'ours') {
      const left = availableStock(fill.product)
      toast.warning(left > 0 ? `«${query}» є на нашому складі (${left} шт): ${fill.product.name}. Додайте його через пошук — тоді товар забронюється.`
        : `«${query}» — наша картка без залишку: ${fill.product.name}. Додайте через пошук або допишіть назву.`)
      return
    }
    const pick = fill.pick
    // Слово в назві не схоже на виробника знайденого товару («Лампа H7», «Масло 5W40») — це назва, а не артикул: не чіпаємо.
    if (!safeToReplaceName(query, pick)) return
    // Поки шукали, рядок могли змінити чи видалити: підставляємо лише в той самий рядок із тим самим текстом.
    const same = (item: T) => lineKey(item) === key && item.name.trim() === query && shouldFillName(item)
    if (!input.rows().some(same)) return
    input.setItems(rows => rows.map(item => same(item) ? filledLine(item, pick) : item))
    toast.success(`Назву підставлено: ${pick.offer.name}`)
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
        else if (fill.kind === 'offer') input.addOffer(fill.pick)
        // Не знайдений артикул лишається рядком як є; повторно його не шукаємо, коли курсор вийде з назви.
        else { if (!fill.offline) missed.current.add(fill.query.trim()); input.addManual(fill.query) }
      }
      const summary = articleListSummary(fills)
      if (fills.some(fill => fill.kind === 'none')) toast.warning(summary)
      else toast.success(summary)
    } finally { busyRef.current = false; setBusy(false) }
  }

  return { fillLineName, addArticleList, articlesBusy: busy, offerPick }
}
