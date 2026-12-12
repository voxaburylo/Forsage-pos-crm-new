/**
 * Замовлення по днях (12.12.2026, слово власника до знімка «База замовлень»: «раздели заказы по дням, чтоб видно было,
 * добавь сортировку, поиск заказов по дням»).
 *
 * - Порядок: «Нові зверху» (типово) і «Старі зверху» — за днем створення замовлення, з заголовком кожного дня;
 *   «Останні зміни» — як список ішов раніше (за останньою зміною), без заголовків днів, бо дні там перемішані.
 * - День: вибраний у календарику день (місцевий час) іде касі й серверу межами «від — до» моментами ISO.
 * Ті самі значення сортування розуміють каса (apps/desktop/src/repositories/orders/orderListOrder.ts) і сервер
 * (server/src/routes/customerOrdersListOrder.ts).
 */
export type OrderListSort = 'created_desc' | 'created_asc' | 'updated_desc'

export const ORDER_LIST_SORTS: ReadonlyArray<{ id: OrderListSort; label: string }> = [
  { id: 'created_desc', label: 'Нові зверху' },
  { id: 'created_asc', label: 'Старі зверху' },
  { id: 'updated_desc', label: 'Останні зміни' },
]

export function orderListSortOf(raw: unknown): OrderListSort {
  return ORDER_LIST_SORTS.some(sort => sort.id === raw) ? raw as OrderListSort : 'created_desc'
}

/** Чи показувати заголовки днів: лише коли список іде за днем створення. */
export const sortGroupsByDay = (sort: OrderListSort) => sort !== 'updated_desc'

const pad = (value: number) => String(value).padStart(2, '0')

/** Місцевий день моменту — «2026-12-12»; зіпсована дата — ''. */
export function orderDayKey(at: string | null | undefined): string {
  const time = Date.parse(String(at ?? ''))
  if (!Number.isFinite(time)) return ''
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Межі місцевого дня «2026-12-11» моментами ISO: від початку дня до початку наступного. Зіпсований день — null. */
export function orderDayRange(day: string): { date_from: string; date_to: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const start = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  if (Number.isNaN(start.getTime()) || orderDayKey(start.toISOString()) !== day) return null
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
  return { date_from: start.toISOString(), date_to: end.toISOString() }
}

const WEEKDAYS = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', 'Пʼятниця', 'Субота']

/** «Сьогодні · 12.12.2026», «Вчора · 11.12.2026», «Середа · 10.12.2026». */
export function orderDayLabel(day: string, now: Date = new Date()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return 'Без дати'
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const shown = `${match[3]}.${match[2]}.${match[1]}`
  const today = orderDayKey(now.toISOString())
  const yesterday = orderDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toISOString())
  const name = day === today ? 'Сьогодні' : day === yesterday ? 'Вчора' : WEEKDAYS[date.getDay()]
  return `${name} · ${shown}`
}

/** Підряд ідучі замовлення одного дня — одна група (порядок списку не змінюємо). */
export function groupOrdersByDay<T extends { created_at: string }>(orders: readonly T[]): Array<{ day: string; orders: T[] }> {
  const groups: Array<{ day: string; orders: T[] }> = []
  for (const order of orders) {
    const day = orderDayKey(order.created_at)
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.orders.push(order)
    else groups.push({ day, orders: [order] })
  }
  return groups
}

/** Підпис кількості: «1 замовлення», «3 замовлення», «5 замовлень». */
export function ordersCountLabel(count: number): string {
  const tail = count % 100
  const last = count % 10
  if (tail >= 11 && tail <= 14) return `${count} замовлень`
  if (last === 1 || last === 2 || last === 3 || last === 4) return `${count} замовлення`
  return `${count} замовлень`
}
