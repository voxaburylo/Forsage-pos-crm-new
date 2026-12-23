import type { ReactNode } from 'react'
import { Button } from '@/components/ui'
import { formatMoney } from '@/lib/utils'
import { canIssuePart } from '@/features/pos/PartialIssueDialog'
import { canHandOverHere } from './HandOverOrderButton'
import { orderDue } from './orderMoney'
import { receivedUnits } from './receivedUnits'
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
  const received=pending.find(receivedUnits)
  const needsCustomer = !customer && !isDraftOrder(order) && (ready.length > 0 || !!received) && (!whole || due > 0)
  const owes = customer && access === 'sale' && debt != null && debt > 0
  if (!deposit && !part && !handOver && !needsCustomer && !owes) return null

  return <section data-order-settlement aria-label="Оплата та видача" className="mt-4 border-t border-slate-200 bg-white pt-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h3 className="text-sm font-semibold text-slate-900">{deposit ? (part || handOver ? 'Оплата та видача' : 'Оплата') : part || handOver || needsCustomer ? 'Видача' : 'Розрахунки'}</h3>
      <fieldset disabled={disabled} className="flex min-w-0 flex-wrap gap-x-4 gap-y-2 disabled:opacity-60 [&_button]:min-h-11 md:[&_button]:min-h-9 md:[&_button]:py-1.5">
        {deposit && <div role="group" aria-label="Прийняти оплату" className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => start('deposit')}>Передоплата</Button>
          {due > 0 && <Button type="button" variant={part && !whole ? 'secondary' : 'primary'}
            onClick={() => start('full')}>Повна оплата</Button>}
        </div>}
        {(part || handOver) && <div role="group" aria-label="Видати товар" className="flex flex-wrap gap-2 md:[&:not(:first-child)]:border-l md:[&:not(:first-child)]:border-slate-200 md:[&:not(:first-child)]:pl-4">
          {part && <Button type="button" variant={whole ? 'secondary' : 'primary'}
            onClick={() => start('partial')}>Видати частину</Button>}
          {handOver && children}
        </div>}
      </fieldset>
      {owes && <button type="button" disabled={disabled} onClick={() => start('debt')}
        title="Погасити загальний борг за виданий товар" className="min-h-11 py-1 text-sm font-medium tabular-nums text-red-800 underline decoration-red-200 underline-offset-4 hover:text-red-950 sm:ml-auto md:min-h-9">
        Борг клієнта зараз · {formatMoney(debt)}
      </button>}
    </div>
    {needsCustomer ? <p className="mt-2 text-sm text-slate-600">Для видачі в борг або частинами виберіть клієнта в замовленні.</p>
      : part || handOver ? <p className="mt-2 text-sm text-slate-600 empty:hidden">
        {!whole && (received ? pending.length===1 ? <>Приїхало {receivedUnits(received)} з {received.qty} шт. </> : <>Звірте неповний прихід. </>
          : <>Можна видати {ready.length} із {pending.length} поз. </>)}
        {shelf > 0 && <strong>Візьміть зі складу {shelf} поз. і звірте кількість. </strong>}
        {part && !whole ? 'За вибране можна заплатити зараз або взяти в борг. Решта перейде в нове замовлення.'
          : due > 0 ? 'При видачі в борг клієнт забирає товар зараз, а неоплачений залишок погашає пізніше.'
            : handOver && !shelf ? 'Оплачено повністю. Залишилося видати товар.' : null}
      </p>
      : null}
  </section>
}
