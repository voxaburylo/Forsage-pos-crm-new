import { useRef, useState } from 'react'
import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import { requestDesktopSync } from '@/features/products/productApi'
import type { CustomerOrder, OrderItem as CustomerOrderItem } from './ordersPageModel'
import { isDraftOrder } from './orderQueues'
import { isTerminalOrderStatus } from './orderStatus'
import { itemsToMarkArrived } from './orderBulkOrdered'

function canWork(order: CustomerOrder) {
  return !order.lan_sync && !order.sale_id && !isDraftOrder(order) && !isTerminalOrderStatus(order.status)
    && !order.items.some(i=>i.is_draft_note || i.item_status==='handed' || i.item_status==='returned')
}

export function hasArrivalSwitch(order: CustomerOrder, item: CustomerOrderItem) {
  return canWork(order) && !item.partial_received_qty && item.source_type==='supplier' && item.item_type!=='service'
    && (item.item_status==='ordered' || item.item_status==='arrived')
}

async function arrivalTill(order: CustomerOrder) {
  const pc=desktopBridge()
  if (!canWork(order) || !order.updated_at) throw Error('Оновіть замовлення перед прийманням.')
  if (!pc || !(await pc.staff?.myRights?.())?.order_picking)
    throw Error('Потрібне підключення до оновленого головного ПК.')
  return { orders:pc.orders,version:order.updated_at }
}

export async function arriveAll(order:CustomerOrder, ids:string[]) {
  const expected=itemsToMarkArrived([order])
  if (!ids.length || ids.length!==expected.length || new Set(ids).size!==ids.length ||
      expected.some(i=>!ids.includes(i.itemId))) throw Error('Перевірте позиції постачальника.')
  const {orders:local,version}=await arrivalTill(order)
  if (!local?.bulkArrival) throw Error('Оновіть програму на головному ПК.')
  const result=await local.bulkArrival(ids,undefined,{order_id:order.id,expected_updated_at:version})
  if (result?.updated!==ids.length) throw Error('Каса не підтвердила всі позиції. Оновіть замовлення.')
  requestDesktopSync()
}

export function useOrderArrival() {
  const lock=useRef(false)
  const [busy,setBusy]=useState(false)
  async function change(order:CustomerOrder,item:CustomerOrderItem,status:'ordered'|'arrived',reload:()=>unknown) {
    if (lock.current || !hasArrivalSwitch(order,item) || status===item.item_status) return
    lock.current=true
    setBusy(true)
    try {
      if (status==='ordered' && item.can_undo_arrival!==true) throw Error('Звірте прихід за накладною.')
      const {orders:local,version}=await arrivalTill(order)
      if (!local?.updateItemStatus) throw Error('Перевірте з’єднання з касою.')
      const saved:CustomerOrder=await local.updateItemStatus(order.id,item.id,status,undefined,version)
      if (saved?.id!==order.id || !saved.updated_at || saved.updated_at===order.updated_at ||
          !saved.items?.some(i=>i.id===item.id && i.item_status===status)) throw Error('Каса не підтвердила зміну. Звірте позицію.')
      requestDesktopSync()
    } catch(e) { toast.error(e instanceof Error ? e.message : 'Перевірте стан товару.') }
    finally {
      try { await reload() } finally { lock.current=false;setBusy(false) }
    }
  }
  return {change,busy}
}
