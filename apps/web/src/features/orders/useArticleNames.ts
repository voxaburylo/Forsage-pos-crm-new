import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { api } from '@/lib/api'
import { toast } from '@/components/ui/Toast'
import { productApi } from '@/features/products/productApi'
import type { Product } from '@/types/product'
import { articleListSummary, isBareArticle, offerPick, resolveArticle, safeToReplaceName, shouldFillFromSku, shouldFillName, type ArticleFill, type ArticleLookupDeps } from './orderArticleLookup'
import { kopecksToHryvnia } from '@/types/product'
import { plainLineName, type PlainLine } from './OrderSearchCompact'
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

/**
 * Позиція з товару постачальника — лише назва, номер і орієнтовна ціна продажу (30.11.2026, слово власника: «не треба
 * складів… замовляти ми можемо де завгодно»). Постачальника, склад, закупку й дату менеджер ставить сам.
 */
export function plainFromOffer(pick: SupplierOfferPick): PlainLine {
  const offer = pick.offer
  return { name: plainLineName({ name: offer.name, brand: offer.brand ?? '', code: offer.number }), sku: offer.number, price: offer.retail_price > 0 ? offer.retail_price : null }
}

/** Поля рядка з товару постачальника; кількість і вже введену ціну продажу не чіпаємо. */
export function filledLine<T extends OrderLine>(row: T, pick: SupplierOfferPick): T {
  const plain = plainFromOffer(pick)
  const price = plain.price ? kopecksToHryvnia(plain.price) : row.sell_price
  return { ...row, name: plain.name, sku: plain.sku, source_type: 'supplier', sell_price: hasPrice(row.sell_price) ? row.sell_price : price, sell_auto: hasPrice(row.sell_price) ? row.sell_auto : false }
}

export function useArticleNames<T extends OrderLine>(input: {
  setItems: Dispatch<SetStateAction<T[]>>
  /** Рядки бланка на цю мить (не знімок з минулого кадру). */
  rows: () => T[]
  addProduct: (product: Product) => void
  addPlain: (line: PlainLine) => void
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
    // Поки шукали, рядок могли змінити чи видалити: підставляємо лише в той самий рядок із тим самим текстом.
    const same = (item: T) => lineKey(item) === key && item.name.trim() === query && shouldFillName(item)
    if (fill.kind === 'ours') {
      // 02.12.2026 (власник: «за артикулом не підтягує номенклатуру з бази»): раніше лише підказка «додайте через пошук».
      // Тепер рядок стає нашою карткою — як вибір у пошуку (є на складі — зі складу й з бронню, немає — під замовлення).
      if (!input.rows().some(same)) return
      input.setItems(rows => rows.filter(item => !same(item)))
      input.addProduct(fill.product)
      const left = availableStock(fill.product)
      toast.success(left > 0 ? `З нашого складу (${left} шт): ${fill.product.name}` : `Наша картка, під замовлення: ${fill.product.name}`)
      return
    }
    const pick = fill.pick
    // Слово в назві не схоже на виробника знайденого товару («Лампа H7», «Масло 5W40») — це назва, а не артикул: не чіпаємо.
    if (!safeToReplaceName(query, pick)) return
    if (!input.rows().some(same)) return
    input.setItems(rows => rows.map(item => same(item) ? filledLine(item, pick) : item))
    toast.success(`Назву підставлено: ${pick.offer.name}`)
  }

  /**
   * 03.12.2026: номер вписали в поле «Артикул / OEM» при порожній назві — та сама підстановка, що й з поля назви:
   * наша картка (за артикулом, номером у назві чи кросом) або назва з бази постачальників.
   */
  async function fillFromSku(row: T): Promise<void> {
    const key = lineKey(row), query = row.sku.trim()
    if (!key || !shouldFillFromSku(row) || missed.current.has('sku:' + query)) return
    missed.current.add('sku:' + query)
    const fill = await resolveArticle(query, deps)
    if (fill.kind === 'none') {
      if (fill.offline) missed.current.delete('sku:' + query)
      toast.warning(fill.offline ? `Немає зв'язку з базою постачальників — назву для «${query}» не підставлено. Допишіть вручну або спробуйте пізніше.`
        : `«${query}» не знайдено ні на складі, ні в базі постачальників — допишіть назву вручну.`)
      return
    }
    const same = (item: T) => lineKey(item) === key && item.sku.trim() === query && shouldFillFromSku(item)
    if (!input.rows().some(same)) return
    if (fill.kind === 'ours') {
      input.setItems(rows => rows.filter(item => !same(item)))
      input.addProduct(fill.product)
      const left = availableStock(fill.product)
      toast.success(left > 0 ? `З нашого складу (${left} шт): ${fill.product.name}` : `Наша картка, під замовлення: ${fill.product.name}`)
      return
    }
    input.setItems(rows => rows.map(item => same(item) ? filledLine(item, fill.pick) : item))
    toast.success(`Назву підставлено: ${fill.pick.offer.name}`)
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
        else if (fill.kind === 'offer') input.addPlain(plainFromOffer(fill.pick))
        // Не знайдений артикул лишається рядком як є; повторно його не шукаємо, коли курсор вийде з назви.
        else { if (!fill.offline) missed.current.add(fill.query.trim()); input.addManual(fill.query) }
      }
      const summary = articleListSummary(fills)
      if (fills.some(fill => fill.kind === 'none')) toast.warning(summary)
      else toast.success(summary)
    } finally { busyRef.current = false; setBusy(false) }
  }

  return { fillLineName, fillFromSku, addArticleList, articlesBusy: busy, offerPick }
}
