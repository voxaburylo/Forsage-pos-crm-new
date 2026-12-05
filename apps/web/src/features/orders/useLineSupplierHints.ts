import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { OrderLine } from './OrderLineRow'
import { sameSupplierName } from './orderSupplierRank'
import type { Supplier } from './SupplierQuickPicker'

/**
 * Постачальник у рядку ставиться сам (05.12.2026, пакет 167).
 *
 * Було: підключення постачальників (Омега, Автотехнікс, GPL) не прив'язані до карток постачальників програми, тому
 * після вибору складу поле «Постачальник» лишалось порожнім, а список «Де взяти» повертався на «постачальника вкажу
 * сам». Такі рядки не групувались у «Замовити постачальникам».
 * Тепер рядок несе назву постачальника з підключення (supplier_hint), а бланк знаходить картку з такою назвою («GPL» =
 * «Гпл») або створює її штатним шляхом — один раз на назву. Не вдалося створити (немає права) — рядок лишається як був.
 */

/** Рядки з проставленим постачальником для тих підказок, чия картка вже є. */
export function linesWithKnownSuppliers<T extends Pick<OrderLine, 'supplier_id' | 'supplier_hint'>>(rows: readonly T[], suppliers: readonly Supplier[]): T[] | null {
  let touched = false
  const next = rows.map(row => {
    if (!row.supplier_hint || row.supplier_id) return row
    const known = suppliers.find(supplier => sameSupplierName(supplier.name, row.supplier_hint))
    if (!known) return row
    touched = true
    return { ...row, supplier_id: known.id, supplier_hint: '' }
  })
  return touched ? next : null
}

/** Назви з підключень, для яких картки постачальника ще немає. */
export function missingSupplierHints(rows: readonly Pick<OrderLine, 'supplier_id' | 'supplier_hint'>[], suppliers: readonly Supplier[]): string[] {
  const hints = rows.filter(row => row.supplier_hint && !row.supplier_id).map(row => row.supplier_hint as string)
  return [...new Set(hints)].filter(hint => !suppliers.some(supplier => sameSupplierName(supplier.name, hint)))
}

export function useLineSupplierHints<T extends OrderLine>(input: {
  items: T[]
  setItems: Dispatch<SetStateAction<T[]>>
  suppliers: Supplier[]
  /** Список постачальників уже прочитано (інакше створили б дубль наявної картки). */
  ready: boolean
  create: (name: string) => Promise<Supplier | null>
}) {
  const { items, setItems, suppliers, ready, create } = input
  const tried = useRef(new Set<string>())
  const createRef = useRef(create)
  useEffect(() => { createRef.current = create })
  useEffect(() => {
    if (!ready) return
    const known = linesWithKnownSuppliers(items, suppliers)
    if (known) { setItems(known); return }
    for (const hint of missingSupplierHints(items, suppliers)) {
      if (tried.current.has(hint)) continue
      tried.current.add(hint)
      // Нова картка потрапить у список постачальників — і наступний прохід проставить її в рядки.
      void createRef.current(hint)
    }
  }, [items, suppliers, ready, setItems])
}
