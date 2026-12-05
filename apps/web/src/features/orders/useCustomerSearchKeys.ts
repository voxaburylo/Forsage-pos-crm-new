import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'
import { customerEnterAction } from './orderFormKeys'

/**
 * Клавіатура пошуку клієнта в бланку замовлення (30.11.2026, план замовлень, пакет А; окремим файлом, не в OrderFormPage.tsx).
 *
 *  - курсор у пошуку клієнта, щойно він на екрані (новий бланк на ПК, «Змінити» клієнта): раніше курсор стояв у пошуку
 *    товару нижче екрана, і телефон клієнта набирався туди;
 *  - Enter: один знайдений — вибрати; кілька — перейти на список (далі Tab / Enter); пошук ще йде — виконати, щойно
 *    прийдуть результати саме цього запиту;
 *  - ↓ — на перший рядок списку.
 */
export function useCustomerSearchKeys<T>(options: {
  query: string; loading: boolean; customers: readonly T[]; onPick: (customer: T) => void; focusWhen: boolean
  /** 05.12.2026: Enter, а клієнта за запитом немає (пошук завершено) — напр., скан штрихкоду товару не в те поле. */
  onNoMatch?: (query: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const pending = useRef(false)
  const latest = useRef(options)
  useEffect(() => { latest.current = options })

  const focusList = () => { listRef.current?.querySelector('button')?.focus() }
  const run = useCallback(() => {
    const { query, loading, customers, onPick, onNoMatch } = latest.current
    const action = customerEnterAction({ query, loading, count: customers.length })
    pending.current = action === 'wait'
    if (action === 'pick') onPick(customers[0])
    else if (action === 'focus-list') focusList()
    else if (!loading && customers.length === 0 && query.trim()) onNoMatch?.(query.trim())
  }, [])

  useEffect(() => { if (pending.current && !options.loading) run() }, [options.loading, options.customers, run])
  useEffect(() => { if (options.focusWhen) inputRef.current?.focus() }, [options.focusWhen])

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && latest.current.customers.length > 0) { event.preventDefault(); focusList(); return }
    if (event.key !== 'Enter') return
    event.preventDefault()
    run()
  }, [run])
  /** Новий набір скасовує Enter, що чекав результатів попереднього запиту. */
  const onType = useCallback(() => { pending.current = false }, [])

  return { inputRef, listRef, onKeyDown, onType }
}
