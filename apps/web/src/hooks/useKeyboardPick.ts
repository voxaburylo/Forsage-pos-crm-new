import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'

/**
 * 27.11.2026, огляд каси: у пошуку каси й бланка замовлення Enter нічого не робив (хоча на картці написано «Enter щоб
 * додати»), стрілки по результатах не ходили — додати можна було лише мишею.
 *
 * Тепер: ↓/↑ — вибір рядка, Enter — додати вибраний (за замовчуванням перший). Якщо Enter натиснули, поки результати ще
 * від попереднього запиту (набрали й одразу Enter), — додаємо, щойно прийдуть результати саме цього запиту, а не старий
 * рядок. Сканер штрихкодів сюди не доходить: його Enter перехоплює usePOSBarcodeScanner раніше.
 */
export type KeyboardPickAction =
  | { kind: 'move'; active: number }
  | { kind: 'pick'; index: number }
  | { kind: 'wait' }
  | { kind: 'none' }

/** Що робити з клавішею. `settledQuery` — запит, для якого показано поточні результати. */
export function keyboardPickAction(key: string, state: { query: string; settledQuery: string; loading: boolean; count: number; active: number }): KeyboardPickAction {
  const { query, settledQuery, loading, count, active } = state
  if (key === 'ArrowDown' && count > 0) return { kind: 'move', active: Math.min(count - 1, active + 1) }
  if (key === 'ArrowUp' && count > 0) return { kind: 'move', active: Math.max(0, active - 1) }
  if (key !== 'Enter' || !query.trim()) return { kind: 'none' }
  if (loading || settledQuery.trim() !== query.trim()) return { kind: 'wait' }
  return count > 0 ? { kind: 'pick', index: Math.min(active, count - 1) } : { kind: 'none' }
}

export function useKeyboardPick<T>(options: { query: string; settledQuery: string; loading: boolean; items: readonly T[]; onPick: (item: T) => void
  selection?:{ index:number; move:(index:number)=>void } }) {
  const { query, settledQuery, loading, items, onPick } = options
  const [localIndex, setActive] = useState(0)
  const active = options.selection?.index ?? localIndex
  const move = options.selection?.move ?? setActive
  const pending = useRef<string | null>(null)
  const pickRef = useRef(onPick)
  useEffect(() => { pickRef.current = onPick })

  useEffect(() => { setActive(0) }, [items])
  useEffect(() => { if (pending.current !== null && pending.current.trim() !== query.trim()) pending.current = null }, [query])
  useEffect(() => {
    if (pending.current === null || loading || settledQuery.trim() !== query.trim() || pending.current.trim() !== query.trim()) return
    pending.current = null
    if (items[0]) pickRef.current(items[0])
  }, [items, loading, settledQuery, query])

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>): boolean => {
    // A saved part may still be loading or have disappeared. Never substitute row zero.
    if(event.key==='Enter' && active<0){event.preventDefault();return true}
    const action = keyboardPickAction(event.key, { query, settledQuery, loading, count: items.length, active })
    if (action.kind === 'none') return false
    event.preventDefault()
    if (action.kind === 'move') {pending.current=null;move(action.active)}
    else if (action.kind === 'wait') pending.current = query
    else { const item = items[action.index]; if (item) pickRef.current(item) }
    return true
  }, [query, settledQuery, loading, items, active,move])

  /** 05.12.2026: додати перший рядок, щойно прийдуть результати саме цього запиту (як Enter, натиснутий завчасно). */
  const pickWhenReady = useCallback((value: string) => { pending.current = value }, [])

  return { active, setActive, onKeyDown, pickWhenReady }
}
