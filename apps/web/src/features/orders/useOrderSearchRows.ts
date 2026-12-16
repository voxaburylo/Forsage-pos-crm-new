import { useEffect, useMemo, useState } from 'react'
import type { Product } from '@/types/product'
import { FOCUS_WAIT_MS, focusSearchRows } from './orderSearchFocus'
import { buildOrderSearchRows, searchSupplierColumns } from './orderSearchRows'
import { useSupplierAnswers } from './useSupplierAnswers'

/**
 * Рядки таблиці пошуку в бланку замовлення (05.12.2026; винесено з OrderFormPage.tsx за правилом власника 26.11 — файл
 * понад 1 500 рядків, а правка зачепила саме цей шматок).
 *
 * Наші картки з пошуку каси + товари постачальників і аналоги (orderSearchRows.ts), а зверху — правило «за номером
 * показуємо сам товар» (orderSearchFocus.ts). Enter і стрілки в полі пошуку ходять по тих самих рядках, які видно.
 * Під час заміни товару в рядку — лише наші картки, постачальників не питаємо.
 */
export function useOrderSearchRows(input: { search: string; searchResults: Product[]; replacing: boolean; expanded?:boolean }) {
  const { search, searchResults, replacing } = input
  const supplierAnswers = useSupplierAnswers(search, !replacing)
  const allRows = useMemo(() => {
    const rows = buildOrderSearchRows({ query: search, local: searchResults, direct: supplierAnswers.direct, crosses: supplierAnswers.crosses })
    return replacing ? rows.filter(row => row.kind === 'ours') : rows
  }, [search, searchResults, supplierAnswers.direct, supplierAnswers.crosses, replacing])

  // «Показати схожі й аналоги» діє для цього запиту; новий запит знову показує лише сам товар.
  const [expandedFor, setExpandedFor] = useState<string | null>(null)
  const needle = search.trim()
  // Постачальників чекаємо недовго: інтернет буває повільний, а порожнє місце під пошуком гірше за повний перелік.
  const [patient, setPatient] = useState(true)
  useEffect(() => {
    setPatient(true)
    const timer = window.setTimeout(() => setPatient(false), FOCUS_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [needle])

  const focus = useMemo(
    () => focusSearchRows({ query: search, rows: allRows, expanded: input.expanded || expandedFor === needle, waiting: supplierAnswers.directLoading && patient }),
    [search, allRows, expandedFor, needle, input.expanded, supplierAnswers.directLoading, patient],
  )
  // Спочатку точні збіги, далі підтверджені аналоги. Не підставляємо схожий номер замість точного.
  const searchRows = useMemo(() => {
    if (!focus.focused || focus.waiting || replacing) return focus.rows
    const exact = new Set(focus.rows)
    return [...focus.rows, ...allRows.filter(row => !exact.has(row) && (row.mark === 'analog' || row.mark === 'cross'))]
  }, [focus, allRows, replacing])
  const searchColumns = useMemo(() => searchSupplierColumns(searchRows), [searchRows])
  const searchFocus = useMemo(
    () => ({ focused: focus.focused, exactCount: focus.focused ? focus.rows.length : 0,
      hidden: allRows.length - searchRows.length, waiting: focus.waiting, onExpand: () => setExpandedFor(needle) }),
    [focus, allRows.length, searchRows.length, needle],
  )
  return { supplierAnswers, searchRows, searchColumns, searchFocus }
}
