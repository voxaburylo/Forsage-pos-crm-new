import { canIssueOrderFromPos } from '@/features/orders/orderWorkflow'
import { formatMoney } from '@/lib/utils'

export function cashierMoney(cents: number) {
  return formatMoney(cents).replace(/,00(?=\s*₴)/, '')
}

export type Payer = {
  id: string
  full_name: string | null
  phone: string | null
  card_barcode?: string | null
  debt_balance?: number
}

export type SearchOrder = {
  id: string
  order_number?: number | null
  kp_number?: string | null
  pickup_cell: string | null
  status: string
  customer: Payer | null
  total_amount: number
  discount_amount?: number
  total_paid: number
  prepayment: number
  items: Array<{ name: string; sku: string | null; item_status: string; qty: number; source_type: string; product_id?: string | null }>
}

export function cashierAmounts(order: SearchOrder) {
  const total = Math.max(0, order.total_amount - (order.discount_amount || 0))
  const paid = Math.max(order.total_paid || 0, order.prepayment || 0)
  return { total, paid, due: Math.max(0, total - paid) }
}

const normalized = (value: string) => value.toLowerCase().trim().replace(/\s+/g, ' ')
const digits = (value: string) => value.replace(/\D/g, '')
const quote = (status: string) => ['lead', 'quoted'].includes(status)

export function checkoutMatches<T extends SearchOrder>(orders: T[], debtors: Payer[], raw: string, customerId?: string | null) {
  const text = normalized(raw)
  const code = /^(?:ord-?|№\s*|#)(\d+)$/.exec(text)?.[1]
  const phone = /^[+()\s\d.-]+$/.test(text) ? digits(text).replace(/^380(?=\d{9}$)/, '0') : ''
  const money = text.replace(/(?:грн\.?|₴)$/u, '').replace(/\s/g, '').replace(',', '.')
  const cents = /^\d+(?:\.\d{1,2})?$/.test(money) ? Math.round(Number(money) * 100) : -1
  const card = (c?: Payer | null) => !!text && !!c?.card_barcode && normalized(c.card_barcode) === text
  const contains = (value: string) => text === 'сто'
    ? /(?:^|[^\p{L}])сто(?:$|[^\p{L}])/u.test(normalized(value))
    : normalized(value).includes(text)
  const matches = (c: Payer | null) => !!c && (card(c) || contains(c.full_name || '')
    || (phone.length >= 3 && digits(c.phone || '').includes(phone)))
  const found = orders.flatMap(order => {
    const c = order.customer
    const number = String(order.order_number ?? '')
    const { total, due } = cashierAmounts(order)
    const items = (order.items || []).filter(i => !['canceled', 'returned', 'handed'].includes(i.item_status))
    const debt = c?.debt_balance || 0
    if (customerId ? c?.id !== customerId : code ? number !== code : text && !matches(c) &&
      !number.includes(text) && !normalized(order.kp_number || '').includes(text) && ![total, due].includes(cents) && !(debt > 0 && debt === cents) &&
      !contains(order.pickup_cell || '') && !items.some(i => contains(i.name + ' ' + (i.sku || '')))) return []
    const rank = card(c) ? -2 : text && ([total, due].includes(cents) || items.some(i => normalized(i.sku || '') === text)) ? -1
      : quote(order.status) ? 3 : due ? (canIssueOrderFromPos(order) ? 0 : 1) : 2
    return [{ order, items, total, due, debt, rank }]
  }).sort((a,b) => a.rank - b.rank)
  const linked = new Set(found.filter(row => row.debt > 0).map(row => row.order.customer?.id))
  const balances = debtors.filter(c => !linked.has(c.id) && (c.debt_balance || 0) > 0 &&
    (customerId ? c.id === customerId : !code && (!text || matches(c) || c.debt_balance === cents)))
  // Картка має пріоритет над випадковим збігом суми або номера.
  const exactCard = !customerId && !code && (found.some(x => card(x.order.customer)) || balances.some(card))
  return { found: exactCard ? found.filter(x => card(x.order.customer)) : found, balances: exactCard ? balances.filter(card) : balances }
}

export async function checkoutPages<T extends {id:string}>(
  read: (page: {limit:number; offset:number}) => Promise<T[]>, current: () => boolean,
) {
  const all = new Map<string,T>()
  const limit = 200
  for (let offset = 0; current(); offset += limit) {
    const rows = await read({ limit, offset })
    const before = all.size
    for (const row of rows) all.set(row.id, row)
    if (rows.length < limit) break
    if (all.size === before) throw Error('Для повного списку замовлень оновіть головну касу')
  }
  return Array.from(all.values())
}
