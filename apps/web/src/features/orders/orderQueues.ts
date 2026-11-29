import { isReadyOrderStatus } from './orderUx'

export interface QueueOrder {
  status: string
  source?: string | null
  items?: Array<{ is_draft_note?: boolean }>
}

/**
 * 28.11.2026 (план замовлень, пакет 6; власник: «роби як рекомендуєш»): «Ліди» і «Чернетки» — одна черга.
 * Чернетка = будь-яке ще не оформлене замовлення (lead чи quoted): товар не бронює, доки менеджер не натисне
 * «Оформити замовлення». Раніше lead із форми вважався «лідом» і бронював склад, як оформлене замовлення.
 */
export const DRAFT_ORDER_STATUSES = ['lead', 'quoted'] as const
export function isDraftOrder(order: QueueOrder): boolean {
  return (DRAFT_ORDER_STATUSES as readonly string[]).includes(order.status)
}
export function orderActionCounts(orders: QueueOrder[]) {
  return {
    drafts: orders.filter(isDraftOrder).length,
    ready: orders.filter(order => isReadyOrderStatus(order.status)).length,
  }
}

export const ACTION_ROUTES = {
  ready: '/orders?tab=ready&search=', drafts: '/orders?tab=drafts&search=',
  debts: '/customers?has_debt=true', waitlist: '/waitlist',
} as const

// Bounded, fresh reads only. Never present a truncated/failed read as an exact zero.
export async function readActionPages<T extends { id: string }>(
  read: (page: number, offset: number) => Promise<{ data: T[]; hasMore: boolean }>,
  isCurrent: () => boolean,
): Promise<T[] | null> {
  const rows = new Map<string, T>()
  let offset = 0
  for (let page = 1; page <= 50; page++) {
    if (!isCurrent()) return null
    const result = await read(page, offset)
    if (!isCurrent()) return null
    const previousSize = rows.size
    for (const row of result.data) rows.set(row.id, row)
    if (!result.hasMore) return [...rows.values()]
    if (rows.size === previousSize) throw new Error('Не вдалося прочитати повну вибірку. Повторіть завантаження.')
    offset += result.data.length
  }
  throw new Error('Вибірка завелика для точного підсумку. Відкрийте відповідний список.')
}
