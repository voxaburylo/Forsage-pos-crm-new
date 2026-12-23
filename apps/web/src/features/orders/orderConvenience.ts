/** A failed read is not evidence that a customer or their history is absent. */
export async function readOrderList<T>(read: () => Promise<{ data: T[] }>, error: string): Promise<{ data: T[]; error?: never } | { error: string; data?: never }> {
  try {
    const result = await read()
    return Array.isArray(result?.data) ? { data: result.data } : { error }
  } catch (cause) {
    // 25.11.2026 (ПК менеджера: «не підтягує авто»): причину відмови показуємо — інакше її не бачить ніхто.
    const reason = cause instanceof Error ? cause.message.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    return { error: reason && !error.includes(reason) ? `${error} Причина: ${reason}` : error }
  }
}

export function orderItemPreview<T extends { name: string; sku?: string | null; is_draft_note?: boolean; item_status?: string | null }>(items: readonly T[], search: string, limit = 3, includeDraftNotes = false) {
  const positions = items.filter(item => includeDraftNotes || !item.is_draft_note)
  const tokens = search.trim().toLocaleLowerCase('uk-UA').split(/\s+/).filter(Boolean)
  const matches = (item: T) => {
    const text = `${item.name} ${item.sku ?? ''}`.toLocaleLowerCase('uk-UA')
    return tokens.length > 0 && tokens.every(token => text.includes(token))
  }
  // 23.12.2026: приїхала частина — першим показуємо саме те, що вже лежить («Готово 1 з 4» показувало три, яких немає).
  const priority = (item: T) => {
    const status = item.item_status
    const state = status === 'canceled' || status === 'returned' ? 3
      : status === 'handed' ? 2 : status === 'arrived' ? 0 : 1
    return state + (matches(item) ? 0 : 4)
  }
  const sorted = positions.sort((a, b) => priority(a) - priority(b))
  const visible = sorted.slice(0, limit)
  return { items: visible, total: positions.length, remaining: positions.length - visible.length }
}
