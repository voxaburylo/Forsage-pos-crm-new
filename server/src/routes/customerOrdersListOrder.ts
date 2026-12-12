/**
 * Порядок і день у списку замовлень для вебу (12.12.2026, слово власника: «раздели заказы по дням, добавь сортировку,
 * поиск заказов по дням»). Ті самі значення, що й у списку каси (apps/desktop/src/repositories/orders/orderListOrder.ts).
 * Без sort — як було: за останньою зміною.
 */
export type OrderListSort = 'created_desc' | 'created_asc' | 'updated_desc'

const SORTS: Record<OrderListSort, { column: 'created_at' | 'updated_at'; ascending: boolean }> = {
  created_desc: { column: 'created_at', ascending: false },
  created_asc: { column: 'created_at', ascending: true },
  updated_desc: { column: 'updated_at', ascending: false },
}

export function orderListSortColumn(raw: unknown): { column: 'created_at' | 'updated_at'; ascending: boolean } {
  return typeof raw === 'string' && raw in SORTS ? SORTS[raw as OrderListSort] : SORTS.updated_desc
}

function moment(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null
  const time = Date.parse(raw)
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

export function orderListDay(from: unknown, to: unknown): { from: string | null; to: string | null } {
  return { from: moment(from), to: moment(to) }
}
