import { localDateKey } from '@/lib/utils'
import { orderDayRange } from './orderListDays'

type Expected = { item_status?:string; source_type?:string; expected_date?:string|null }

/** Arrival estimates designate a whole local calendar day, not an instant in UTC. */
export function OrderExpectedDate({item, now = new Date()}: {item: Expected; now?: Date}) {
  if (item.source_type!=='supplier' || !['ordered','pending'].includes(item.item_status ?? '')) return null
  const day = item.expected_date?.slice(0,10)
  if (!day || !orderDayRange(day)) return null
  const late = day < localDateKey(now)
  return <span className={late ? 'text-red-800 font-medium' : 'text-gray-600'}>
    Очікується: {day.split('-').reverse().join('.')}
  </span>
}
