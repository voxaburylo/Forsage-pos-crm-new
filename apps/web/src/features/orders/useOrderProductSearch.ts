import { useEffect, useState } from 'react'
import { productApi } from '@/features/products/productApi'
import type { Product } from '@/types/product'
import { stockFirst } from './orderUx'
import { looksLikeArticle } from './SupplierOfferSuggestions'

/**
 * Пошук товару в бланку замовлення (винесено з OrderFormPage.tsx за правилом власника 26.11 — файл понад 1 500 рядків).
 * 27.11.2026, огляд каси: запит-артикул («W712/95») не пересортовуємо «наявні першими» — порядок каси вже ставить
 * точний артикул першим, навіть без залишку; запит словами — як і раніше, наявні першими.
 * `settledQuery` — для якого запиту показано результати (Enter не має взяти рядок від попереднього запиту).
 */
export const ORDER_SEARCH_PAGE = 50, ORDER_SEARCH_MAX = 300

export function orderSearchOrder<T extends Pick<Product, 'qty_available' | 'qty_on_hand'>>(query: string, products: T[]): T[] {
  return looksLikeArticle(query) ? products : stockFirst(products)
}

export function useOrderProductSearch() {
  const [search, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Product[]>([])
  const [searchLimit, setSearchLimit] = useState(ORDER_SEARCH_PAGE)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [settledQuery, setSettledQuery] = useState('')
  function setSearch(value:string, limit=ORDER_SEARCH_PAGE) {
    setQuery(value)
    setSearchLimit(Math.min(Math.max(limit,ORDER_SEARCH_PAGE),ORDER_SEARCH_MAX))
  }

  useEffect(() => {
    const q = search.trim()
    if (q.length < 2) { setSearchResults([]); setSearchLoading(false); setSearchError(''); setSettledQuery(q); return }
    setSearchLoading(true)
    setSearchError('')
    let cancelled = false
    const t = window.setTimeout(async () => {
      try {
        const r = await productApi.search(q, searchLimit)
        if (!cancelled) setSearchResults(orderSearchOrder(q, r.data ?? []))
      } catch {
        if (!cancelled) {
          setSearchResults([])
          setSearchError('Не вдалося виконати пошук. Перевірте з’єднання та повторіть.')
        }
      } finally {
        if (!cancelled) { setSearchLoading(false); setSettledQuery(q) }
      }
    }, 180)
    return () => { cancelled = true; window.clearTimeout(t) }
  }, [search, searchLimit])

  // 05.12.2026 (власник: «натискаю "показати ще 69" — замість розгортання вибирається якийсь товар»): дочитування того
  // самого запиту не прибирає таблицю — раніше вона на мить зникала й згорталась до 10 рядків, сторінка підскакувала,
  // і під мишею опинявся чужий рядок.
  const loadingMore = searchLoading && settledQuery === search.trim() && searchResults.length > 0
  const canLoadMore = searchResults.length >= searchLimit && searchLimit < ORDER_SEARCH_MAX
  const loadMore = () => setSearchLimit(limit => Math.min(limit + ORDER_SEARCH_PAGE, ORDER_SEARCH_MAX))

  return { search, setSearch, searchResults, setSearchResults, searchLimit, setSearchLimit, searchLoading, searchError, settledQuery, loadingMore, canLoadMore, loadMore }
}
