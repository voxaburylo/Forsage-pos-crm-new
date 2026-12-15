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
  // A save shares the lookup already in progress for the selected supplier.
  const pending = useRef(new Map<string, Promise<Supplier | null>>())
  const createRef = useRef(create)
  useEffect(() => { createRef.current = create })
  function resolve(hint: string) {
    const active = pending.current.get(hint)
    if (active) return active
    const request = createRef.current(hint)
    pending.current.set(hint, request)
    return request
  }
  useEffect(() => {
    if (!ready) return
    if (linesWithKnownSuppliers(items, suppliers)) {
      setItems(current => linesWithKnownSuppliers(current, suppliers) ?? current)
    }
    for (const hint of missingSupplierHints(items, suppliers)) void resolve(hint)
  }, [items, suppliers, ready, setItems])

  return async function forSave<U extends Pick<OrderLine, 'supplier_id' | 'supplier_hint'>>(rows: U[]) {
    const linked = linesWithKnownSuppliers(rows, suppliers) ?? rows
    const hints = missingSupplierHints(linked, suppliers)
    if (!hints.length) return linked
    if (!ready) throw Error('Список постачальників ще не завантажився. Повторіть збереження.')
    const results = await Promise.all(hints.map(resolve))
    const missing = results.findIndex(result => !result?.id)
    if (missing >= 0) {
      pending.current.delete(hints[missing])
      throw Error('Не вдалося прив’язати постачальника «' + hints[missing] + '». Виберіть картку вручну або повторіть збереження.')
    }
    return linked.map(row => row.supplier_hint && !row.supplier_id
      ? { ...row, supplier_id: results[hints.indexOf(row.supplier_hint)]!.id, supplier_hint: '' } : row)
  }
}
