/**
 * Порядок і день у списку замовлень (12.12.2026, слово власника до знімка «База замовлень»: «раздели заказы по дням,
 * чтоб видно было, добавь сортировку, поиск заказов по дням»).
 *
 * Було: список завжди йшов за останньою зміною (updated_at), тож №49, №48, №39, №44… стояли впереміш, і день
 * замовлення не видно. Тепер екран просить порядок: «Нові зверху» / «Старі зверху» — за днем створення, або
 * «Останні зміни» — як було. І може попросити один день (date_from ≤ створено < date_to; межі дня рахує екран
 * у місцевому часі й передає моментами ISO).
 * Без параметрів усе як раніше (updated_at): так список читають картка клієнта, чати й інші місця.
 * Дати в базі каси — ISO з «Z» або «+00:00»; julianday розуміє обидва, тож порівнюємо через нього.
 */
export type OrderListSort = 'created_desc' | 'created_asc' | 'updated_desc'

const SORTS: Record<OrderListSort, string> = {
  created_desc: 'julianday(o.created_at) DESC, o.id DESC',
  created_asc: 'julianday(o.created_at) ASC, o.id ASC',
  updated_desc: 'o.updated_at DESC, o.id DESC',
}

export function orderListSort(raw: unknown): OrderListSort {
  return typeof raw === 'string' && raw in SORTS ? raw as OrderListSort : 'updated_desc'
}

export function orderListOrderBy(raw: unknown): string {
  return SORTS[orderListSort(raw)]
}

/** Момент ISO або null — усе інше відкидаємо, щоб у запит не потрапило сміття. */
export function orderListMoment(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 40) return null
  const time = Date.parse(raw)
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

/** Умова дня для SQL: лише ті межі, що прийшли й читаються як дата. */
export function orderListDateSql(input: { date_from?: unknown; date_to?: unknown }): { sql: string; params: string[] } {
  const from = orderListMoment(input.date_from)
  const to = orderListMoment(input.date_to)
  let sql = ''
  const params: string[] = []
  if (from) { sql += ' AND julianday(o.created_at) >= julianday(?)'; params.push(from) }
  if (to) { sql += ' AND julianday(o.created_at) < julianday(?)'; params.push(to) }
  return { sql, params }
}

/** Те саме для рядка в памʼяті (замовлення ПК менеджера, що ще не дійшли до головного ПК). */
export function orderRowInDay(row: { created_at?: string | null }, input: { date_from?: unknown; date_to?: unknown }): boolean {
  const from = orderListMoment(input.date_from)
  const to = orderListMoment(input.date_to)
  if (!from && !to) return true
  const at = Date.parse(String(row.created_at ?? ''))
  if (!Number.isFinite(at)) return false
  return (!from || at >= Date.parse(from)) && (!to || at < Date.parse(to))
}
