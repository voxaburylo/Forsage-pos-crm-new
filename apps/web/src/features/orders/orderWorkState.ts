import { ACTIVE_ORDER_STATUSES } from './orderStatus'

const active = new Set(ACTIVE_ORDER_STATUSES.split(','))
type Line = { source_type?: string; product_id?: string | null; item_status: string; item_type?: string; is_draft_note?: boolean }
type Candidate = { status: string; items: readonly Line[]; lan_sync?: unknown; sale_id?: string | null }

export type WorkState = { label: string; ready: number; count: number; pending: number }
export function orderWorkState(order: Candidate): WorkState | null {
  if (!active.has(order.status) || order.lan_sync || order.sale_id ||
    order.items.some(i => i.is_draft_note || i.item_status === 'handed' || i.item_status === 'returned')) return null
  const goods = order.items.filter(i=>i.item_type !== 'service' && i.item_status !== 'canceled')
  const pending = goods.filter(i => i.source_type === 'warehouse' && i.item_status === 'pending' && i.product_id).length
  const ready = goods.filter(i => i.item_status === 'arrived' && i.product_id).length
  const incoming=goods.some(i=>i.source_type==='supplier' && i.item_status==='ordered')
  const needsCard=goods.some(i=>i.source_type==='supplier' && i.item_status==='arrived' && !i.product_id)
  if (!pending && !ready && !incoming && !needsCard) return null
  const count = goods.length
  const label = pending ? 'Зібрати' : ready === count ? 'До видачі' : ready ? 'Видати частину' : incoming ? 'Чекаємо' : 'Без картки'
  return { label, pending, ready, count }
}

export type IssueResult = { message: string; rest?: { id: string; number: number } }
export interface WorkControl {
  verified?: import('./ordersPageModel').CustomerOrder
  id: string
  state: WorkState
  keepStage: boolean
  outsidePage?: boolean
  waiting: number
  arrive: () => void
  expanded: boolean
  disabled: boolean
  toggle: () => void
}

/** Keep an independent contact reminder or a supplier action that picking cannot replace. */
export function needsSeparateStage(order:Candidate) {
  return ['called','no_answer','arrived'].includes(order.status)
    || order.items.some(i => i.source_type==='supplier' && i.item_type!=='service'
      && i.item_status==='pending')
}

/** Retain the open order's place when sorting by the last edit. Other orders still get fresh data. */
export function keepWorkPosition<T extends {id: string}>(rows:T[], current:{id:string;index:number}|null):T[] {
  if (!current) return rows
  const index=rows.findIndex(row=>row.id===current.id)
  if (index<0 || index===current.index) return rows
  const next=rows.slice()
  next.splice(current.index,0,...next.splice(index,1))
  return next
}
