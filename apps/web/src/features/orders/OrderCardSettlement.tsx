import type { ReactNode } from 'react'
import { Button } from '@/components/ui'
import { formatMoney } from '@/lib/utils'
import { canIssuePart } from '@/features/pos/PartialIssueDialog'
import { canHandOverHere } from './HandOverOrderButton'
import { orderDue } from './orderMoney'
import { isDraftOrder } from './orderQueues'
import { itemReadyToHandOver } from './orderReadiness'
import { isTerminalOrderStatus } from './orderStatus'
import { hasIssueProduct, isUnpricedOrder } from './orderWorkflow'
import type { CustomerOrder } from './ordersPageModel'
import type { ManagerAccess, OrderShortcut } from './orderSettlementText'

export type PaymentOrder = Pick<CustomerOrder, 'id' | 'customer_id' | 'customer' | 'status' | 'lan_sync' |
  'total_amount' | 'discount_amount' | 'total_paid' | 'prepayment' | 'updated_at' | 'items'>

type Props = {
  order: PaymentOrder; access: ManagerAccess; disabled: boolean
  start: (action: OrderShortcut | 'debt') => void; children?: ReactNode; debt?: number | null
}

export function OrderCardSettlement({ order, access, disabled, start, children, debt }: Props) {
  if (!access || order.lan_sync || isTerminalOrderStatus(order.status)) return null
  const due = orderDue(order)
  const unpriced = isUnpricedOrder(order)
  const deposit = access !== 'handover' && (due > 0 || unpriced)
  const pending = order.items.filter(i => !['canceled', 'returned', 'handed'].includes(i.item_status))
  const ready = pending.filter(i => hasIssueProduct(i) && itemReadyToHandOver(i, order.status))
  const whole = ready.length > 0 && ready.length === pending.length
  const shelf = ready.filter(i => i.source_type === 'warehouse' && i.item_status === 'pending').length
  const customer = Boolean(order.customer?.id)
  const part = access === 'sale' && !unpriced && canIssuePart(order)
  const handOver = canHandOverHere() && !isDraftOrder(order) && !unpriced && ready.length > 0
    && (customer || (whole && !due)) && (whole || !part)
  const needsCustomer = !customer && !isDraftOrder(order) && ready.length > 0 && (!whole || due > 0)
  const owes = customer && access === 'sale' && debt != null && debt > 0
  if (!deposit && !part && !handOver && !needsCustomer && !owes) return null

  return <section data-order-settlement aria-label="Оплата та видача" className="mt-4 border-t border-slate-200 bg-white pt-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h3 className="text-base font-semibold text-slate-900">{deposit ? (part || handOver ? 'Оплата та видача' : 'Оплата') : part || handOver || needsCustomer ? 'Видача' : 'Розрахунки'}</h3>
      <fieldset disabled={disabled} className="flex min-w-0 flex-wrap gap-2 disabled:opacity-60">
        {deposit && <Button type="button" variant={due ? 'secondary' : 'primary'} onClick={() => start('deposit')}>Передоплата</Button>}
        {deposit && due > 0 && <Button type="button" variant={part && !whole ? 'secondary' : 'primary'}
          className={part && !whole ? '' : 'bg-emerald-700 text-white hover:bg-emerald-800'} onClick={() => start('full')}>Повна оплата</Button>}
        {part && <Button type="button" variant={whole ? 'secondary' : 'primary'}
          className={whole ? '' : 'bg-emerald-700 text-white hover:bg-emerald-800'} onClick={() => start('partial')}>Видати частину</Button>}
        {handOver && children}
      </fieldset>
      {owes && <button type="button" disabled={disabled} onClick={() => start('debt')}
        title="Погасити загальний борг за виданий товар" className="py-1 text-sm font-semibold text-red-800 underline underline-offset-4 hover:text-red-950 sm:ml-auto">
        Борг клієнта · {formatMoney(debt)}
      </button>}
    </div>
    {needsCustomer ? <p className="mt-2 text-sm text-slate-600">Для видачі в борг або частинами виберіть клієнта в замовленні.</p>
      : part || handOver ? <p className="mt-2 text-sm text-slate-600 empty:hidden">
        {!whole && <>Можна видати {ready.length} із {pending.length} поз. </>}
        {shelf > 0 && <strong>Візьміть зі складу {shelf} поз. і звірте кількість. </strong>}
        {part && !whole ? 'За вибране можна заплатити зараз або взяти в борг. Решта перейде в нове замовлення.'
          : due > 0 ? 'При видачі в борг клієнт забирає товар зараз, а неоплачений залишок погашає пізніше.' : null}
      </p>
      : null}
  </section>
}
