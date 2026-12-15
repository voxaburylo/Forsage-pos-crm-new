import { useEffect, useState } from 'react'
import type { InventoryItem } from './InventoryRow'

// A full editor owns its own draft. Keep the same mounted row across scans,
// page changes and remote deletion until the user saves or cancels that edit.
export function useBusyCards(sessionId: string | undefined, rows: InventoryItem[], start: number, end: number) {
  const [cards, setCards] = useState<Map<string, InventoryItem>>(() => new Map())
  useEffect(() => { setCards(new Map()) }, [sessionId])
  const visible = rows.slice(start, end)
  const removed = new Set<string>()
  for (const [id, original] of cards) {
    if (visible.some(row => row.id === id && row.product)) continue
    const current = rows.find(row => row.id === id && row.product)
    if (!current) removed.add(id)
    const empty = visible.findIndex(row => row.id === id)
    if (empty >= 0) visible[empty] = original
    else visible.push(current ?? original)
  }
  function update(row: InventoryItem, busy: boolean) {
    setCards(previous => {
      if (previous.has(row.id) === busy) return previous
      const next = new Map(previous)
      if (busy) next.set(row.id, row)
      else next.delete(row.id)
      return next
    })
  }
  return { visible, removed, update, size: cards.size, first: cards.keys().next().value }
}
