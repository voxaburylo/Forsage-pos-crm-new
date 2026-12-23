import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatMoney } from '@/lib/utils'
import { CollapsibleSection } from './CollapsibleSection'
import { loadOrderAttention, type OrderAttention } from './orderAnalyticsModel'

/**
 * «Що потребує уваги» вгорі «Огляду» (12.12.2026, план аналітики, пункт 1; слово власника «виконуй все по аналітиці»).
 * Плитки з кількістю, клік відкриває потрібний список. Попередження, що раніше стояли внизу «Огляду» (борги, прострочена
 * видача, ходові товари закінчуються), — тепер тут, разом із замовленнями. Плитки з нулем не показуємо.
 * Замовлення, мінус і відкриті зміни рахує головний ПК; у браузері без нього цих плиток немає.
 */
export interface AttentionFacts {
  debt: { count: number; total: number }
  overdueCount: number
  /** Ходові товари закінчуються (null — не показувати: власнику на касі це вже в зведенні на ранок). */
  lowStock: number | null
  canSeeShifts: boolean
}

interface Tile { key: string; label: string; value: string; note?: string; to: string; tone: 'red' | 'amber' | 'blue' | 'green' }

const plural = (n: number, one: string, few: string, many: string) => {
  const tail = n % 100, last = n % 10
  return tail >= 11 && tail <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many
}

export function attentionTiles(orders: OrderAttention | null, facts: AttentionFacts): Tile[] {
  const tiles: Tile[] = []
  if (orders?.ready.orders) tiles.push({ key: 'ready', label: 'До видачі — клієнт не забрав', tone: 'green', to: '/orders?tab=ready',
    value: `${orders.ready.orders} ${plural(orders.ready.orders, 'замовлення', 'замовлення', 'замовлень')}`, note: formatMoney(orders.ready.sum) })
  if (orders?.to_order.lines) tiles.push({ key: 'to_order', label: 'Ще не замовлено постачальнику', tone: 'amber', to: '/supplier-order',
    value: `${orders.to_order.lines} поз.`, note: `у ${orders.to_order.orders} ${plural(orders.to_order.orders, 'замовленні', 'замовленнях', 'замовленнях')}` })
  if (orders?.ordered.lines) tiles.push({ key: 'ordered', label: 'Замовлено, ще не приїхало', tone: orders.ordered.late_lines ? 'red' : 'blue', to: '/orders?tab=active',
    value: `${orders.ordered.lines} поз.`, note: orders.ordered.late_lines ? `з них після очікуваної дати: ${orders.ordered.late_lines}` : `у ${orders.ordered.orders} замовл.` })
  if (facts.overdueCount > 0) tiles.push({ key: 'overdue', label: 'Минув строк видачі', tone: 'red', to: '/orders?tab=ready',
    value: `${facts.overdueCount} ${plural(facts.overdueCount, 'замовлення', 'замовлення', 'замовлень')}` })
  if (facts.debt.count > 0) tiles.push({ key: 'debt', label: 'Борги клієнтів', tone: 'amber', to: '/customers?has_debt=true',
    value: formatMoney(facts.debt.total), note: `${facts.debt.count} ${plural(facts.debt.count, 'клієнт', 'клієнти', 'клієнтів')}` })
  if (orders?.negative_products) tiles.push({ key: 'negative', label: 'Товари в мінусі', tone: 'red', to: '/analytics/recount',
    value: `${orders.negative_products}`, note: 'перерахувати на полиці' })
  if (facts.lowStock) tiles.push({ key: 'low', label: 'Ходові закінчуються', tone: 'amber', to: '/analytics/control?tab=running',
    value: `${facts.lowStock}`, note: 'лишилось 1 шт або менше' })
  if (facts.canSeeShifts && orders?.open_shifts) tiles.push({ key: 'shifts', label: 'Відкриті зміни', tone: 'blue', to: '/shifts',
    value: `${orders.open_shifts}` })
  return tiles
}

const TONES: Record<Tile['tone'], string> = {
  red: 'border-red-200 bg-red-50 text-red-900', amber: 'border-amber-200 bg-amber-50 text-amber-900',
  blue: 'border-sky-200 bg-sky-50 text-sky-900', green: 'border-emerald-200 bg-emerald-50 text-emerald-900',
}

export function AttentionTiles(facts: AttentionFacts & { loading?: boolean }) {
  const [orders, setOrders] = useState<OrderAttention | null>(null)
  useEffect(() => {
    let alive = true
    loadOrderAttention().then(data => { if (alive) setOrders(data) }).catch(() => { if (alive) setOrders(null) })
    return () => { alive = false }
  }, [])
  const tiles = attentionTiles(orders, facts)
  return (
    <CollapsibleSection id="overview-attention" title="Що потребує уваги" summary={facts.loading ? '' : tiles.length ? `${tiles.length}` : 'усе гаразд'}>
      {tiles.length === 0
        ? <p className="text-sm text-gray-500">Нічого не чекає: замовлення видані або в дорозі за планом, боргів і мінусів немає.</p>
        : <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-attention-tiles>
          {tiles.map(tile => (
            <Link key={tile.key} to={tile.to} data-attention={tile.key} className={'rounded-xl border p-3 hover:shadow-sm ' + TONES[tile.tone]}>
              <div className="text-xs font-semibold opacity-80">{tile.label}</div>
              <div className="mt-1 text-xl font-bold">{tile.value}</div>
              {tile.note && <div className="text-xs opacity-80">{tile.note}</div>}
            </Link>
          ))}
        </div>}
    </CollapsibleSection>
  )
}
