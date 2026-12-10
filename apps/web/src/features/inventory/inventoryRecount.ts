import type { InventoryItem } from './InventoryRow'

export function recountNotice(items: InventoryItem[]) {
  const stale = items.filter(item => item.needs_recount)
  if (!stale.length) return null
  const examples = stale.slice(0, 5).map(item => item.product?.sku || item.product?.name || 'картку не знайдено')
  return {
    id: stale[0].id,
    message: `Після руху товару перерахуйте ${stale.length} поз. · ${examples.join(', ')}${stale.length > 5 ? '…' : ''}. Введіть фактичну кількість заново.`,
  }
}
