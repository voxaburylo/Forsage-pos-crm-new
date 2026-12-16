import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import { useWritesToMainPc, writesToMainPc } from '@/lib/mainPcData'
import { useAuthStore } from '@/stores/authStore'
import { useDialogEscape } from '@/hooks/useDialogEscape'
import { parseCustomerMoney } from '@/features/customers/customerUi'
import type { OrderPaymentScope } from '@/features/pos/ReadyOrdersPanel'
import type { PosMoneyCustomer } from '@/features/pos/posCustomerMoneyApi'
import { OrderCardSettlement, type PaymentOrder } from './OrderCardSettlement'
import { isCompletedOrderStatus } from './orderStatus'
import { itemReadyToHandOver } from './orderReadiness'
import { hasIssueProduct } from './orderWorkflow'
import { orderDue, orderPaidAmount } from './orderMoney'
import { managerSettlementAction, settlementAccess, orderShortcut, type OrderShortcut, type ManagerAccess } from './orderSettlementText'
import { formatMoney } from '@/lib/utils'

const Settlements = lazy(() => import('@/features/pos/DebtPaymentModal').then(m => ({ default: m.DebtPaymentModal })))
type Payment = { customer: PosMoneyCustomer; scope: OrderPaymentScope; debtOnly: boolean }
type CardAction = OrderShortcut | 'debt'
type Props = { order: PaymentOrder; onChanged: () => void; children?: ReactNode; compact?: boolean }

// Several order buttons in a customer's card share only an in-flight preview.
// prepare() always asks again before a new operation.
const previews = new Map<string, Promise<ReturnType<typeof settlementAccess>>>()
function accessPreview(actor: string, role: string) {
  if (role !== 'manager') return Promise.resolve(settlementAccess(role))
  let current = previews.get(actor)
  if (!current) {
    current = Promise.resolve(desktopBridge()?.staff?.myRights?.())
      .then(rights => settlementAccess(role, rights))
      .finally(() => previews.delete(actor))
    previews.set(actor, current)
  }
  return current
}

/** Never take the cashier's shift from the last POS screen. The hub checks the actor again on every write. */
async function prepare(order: PaymentOrder, actor: string, opening?: number, collectDebt = false): Promise<Payment | null | 'settled'> {
  const pc = desktopBridge()
  if (!pc?.orders?.get || !pc.pos?.getOpenShift) throw Error('Для оплати потрібен зв’язок із головним ПК.')
  const session = useAuthStore.getState().session
  const role = session?.user.app_metadata?.role
  if (!session || session.user.id !== actor || !writesToMainPc()) throw Error('Перевірте свій вхід у програму.')
  const rights = role === 'manager' ? await pc.staff?.myRights?.() : undefined
  const access = settlementAccess(role, rights)
  if (role === 'manager' && typeof rights?.order_payments !== 'boolean') throw Error('Оновіть програму на головному ПК для оплати із замовлення.')
  if (!access.pay) throw Error('Попросіть власника ввімкнути «Може приймати задаток» у правах менеджера.')
  const id = order.customer_id ?? order.customer?.id ?? ''
  const [row, customer, shift] = await Promise.all([
    pc.orders.get(order.id), id ? pc.pos.getCustomer?.(id) : null, pc.pos.getOpenShift(actor),
  ])
  if (!row || row.id !== order.id || row.lan_sync || row.status === 'canceled' ||
    (row.customer_id ?? row.customer?.id ?? '') !== id || (row.customer?.id ?? '') !== id ||
    isCompletedOrderStatus(row.status) !== isCompletedOrderStatus(order.status)) {
    throw Error('Замовлення змінилося або очікує синхронізації. Відкрийте його знову.')
  }
  if (id && (customer?.id !== id || !Number.isSafeInteger(customer.debt_balance))) throw Error('Не вдалося звірити борг клієнта.')
  const debtOnly = collectDebt || isCompletedOrderStatus(row.status)
  const canPayDebt = !!id && access.debt
  if (debtOnly && !canPayDebt) throw Error('Для погашення боргу потрібне право «Може продавати».')
  if (debtOnly && customer?.debt_balance === 0) return 'settled'
  if (debtOnly && !(customer?.debt_balance > 0)) throw Error('Перевірте баланс клієнта на касі.')
  if (!shift) {
    if (opening === undefined) return null
    await pc.pos.openShift({ cashier_id: actor, opening_cash: opening })
    window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
    return prepare(order, actor, undefined, collectDebt)
  }
  if (shift.status !== 'open' || shift.cashier_id !== actor || !shift.id) throw Error('Не вдалося підтвердити вашу зміну.')
  return {
    customer: { id, full_name: customer?.full_name ?? row.customer?.full_name ?? null,
      phone: customer?.phone ?? row.customer?.phone ?? null, debt_balance: customer?.debt_balance ?? 0,
      deposit_balance: customer?.deposit_balance ?? 0 },
    scope: { orderId: order.id, shiftId: shift.id, canIssue: access.issue, canPayDebt },
    debtOnly,
  }
}

export function ManagerOrderPayment(props: Props) {
  const session = useAuthStore(s => s.session)
  const connected = useWritesToMainPc()
  const role = session?.user?.app_metadata?.role
  if (!session?.user?.id || !role || !settlementAccess(role).access || !connected ||
    props.order.lan_sync || props.order.status === 'canceled' ||
    (isCompletedOrderStatus(props.order.status) && !props.order.customer?.id)) return null
  if (!desktopBridge()?.orders?.addPayment) return <>{props.children}</>
  return <PaymentButton key={[session.user.id, role, props.order.id, props.order.customer?.id].join(':')}
    {...props} actor={session.user.id} role={role} />
}

function PaymentButton({ order, onChanged, actor, role, compact, children }: Props & { actor: string; role: string }) {
  const completed = isCompletedOrderStatus(order.status)
  const customerId = order.customer?.id
  const [debt, setDebt] = useState<number | null>(null)
  const [rest, setRest] = useState<{id:string; number:number} | null>(null)
  const [access, setAccess] = useState<ManagerAccess>(null)
  const [revision, setRevision] = useState(0)
  const [payment, setPayment] = useState<Payment | null>(null)
  const [opening, setOpening] = useState<{ shortcut?: CardAction } | null>(null)
  const [cash, setCash] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  useEffect(() => {
    if (completed) setOpening(null)
  }, [completed])
  // Only use this preview for labels. prepare() rechecks the user, order and balance before taking money.
  useEffect(() => {
    let generation = 0
    async function refresh() {
      const current = ++generation
      const pc = desktopBridge()
      try {
        const rights = await accessPreview(actor, role)
        if (current !== generation) return
        setAccess(rights.access)
        if (!compact && customerId && rights.debt) {
          const row = await pc?.pos?.getCustomer?.(customerId).catch(() => null)
          if (current === generation && !lock.current) setDebt(row?.id === customerId && Number.isSafeInteger(row.debt_balance) ? row.debt_balance : null)
        } else setDebt(null)
      } catch { if (current === generation) { setDebt(null); setAccess('handover') } }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('forsage:lan-orders-changed', refresh)
    return () => {
      generation++
      window.removeEventListener('focus', refresh)
      window.removeEventListener('forsage:lan-orders-changed', refresh)
    }
  }, [actor, role, compact, customerId, completed, revision])
  useDialogEscape(!!opening, () => setOpening(null), { disabled: busy })
  async function start(shortcut?: CardAction, amount?: number) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      const next = await prepare(order, actor, amount, shortcut === 'debt')
      if (next === 'settled') { setOpening(null); setDebt(0); toast.success('Борг уже погашено'); return }
      if (!next && amount !== undefined) throw Error('Перевірте, чи відкрилася зміна, перш ніж продовжити.')
      setOpening(next ? null : { shortcut })
      setPayment(next && { ...next, scope: { ...next.scope, takeShortcut: shortcut && shortcut !== 'debt' ? orderShortcut(shortcut) : undefined,
        refreshOrder: onChanged, onSplit: setRest } })
    } catch (e) {
      setOpening(null)
      toast.error(e instanceof Error ? e.message : 'Не вдалося перевірити замовлення на головному ПК.')
    } finally { lock.current = false; setBusy(false) }
  }
  const cents = cash.trim() ? parseCustomerMoney(cash) : 0
  const paid = orderDue(order) === 0 && orderPaidAmount(order) > 0
  const arrived = order.items?.some(item => hasIssueProduct(item) && itemReadyToHandOver(item, order.status)) ?? false
  const action = completed ? (debt ? `Борг клієнта зараз · ${formatMoney(debt)}` : 'Перевірити борг')
    : managerSettlementAction(access, paid, arrived)
  const disabled = busy || !!payment || !!opening
  function begin(shortcut?: CardAction) {
    setCash('')
    void start(shortcut)
  }
  return <>
    {completed ? <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3 empty:hidden">
      {rest && <Link to={`/orders/${encodeURIComponent(rest.id)}`} className="text-sm font-medium text-slate-700 underline underline-offset-4">Залишок · №{rest.number}</Link>}
      {access === 'sale' && (debt === 0
        ? <span className="text-sm font-medium text-emerald-800">Боргу немає</span>
        : <Button type="button" disabled={disabled} onClick={() => begin()} className="min-h-11 border border-slate-200 bg-white tabular-nums text-slate-800 hover:bg-slate-50 md:min-h-9 md:py-1.5">
            {busy ? 'Перевіряємо…' : debt && debt > 0 ? <span className="text-red-800">{action}</span> : action}
          </Button>)}
    </div> : compact
      ? action && <Button type="button" size="sm" className="min-h-11 text-sm md:min-h-9" variant="secondary" disabled={disabled} onClick={() => begin()}>{busy ? 'Перевіряємо…' : action}</Button>
      : <OrderCardSettlement order={order} access={access} debt={debt} disabled={disabled} start={begin}>{children}</OrderCardSettlement>}
    {opening && createPortal(<div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
      <div role="dialog" aria-modal="true" aria-label="Відкрити свою зміну" className="w-full max-w-sm rounded-xl bg-white p-5 text-gray-900 shadow-xl">
        <h2 className="text-lg font-bold">Відкрити свою зміну</h2>
        <p className="my-2 text-sm">Кошти підуть у вашу зміну. Вкажіть готівку на початок роботи.</p>
        <label>Початкова готівка, грн
          <input autoFocus inputMode="decimal" placeholder="0,00" value={cash} disabled={busy} onChange={e => setCash(e.target.value)}
            className="mt-1 w-full rounded-lg border p-3 text-lg" />
        </label>
        {cents === null && <p className="text-sm text-red-600">Вкажіть суму з точністю до копійок.</p>}
        <div className="mt-4 flex flex-wrap justify-end gap-2 [&>button]:min-h-11 md:[&>button]:min-h-9 md:[&>button]:py-1.5">
          <Button variant="secondary" disabled={busy} onClick={() => setOpening(null)}>Скасувати</Button>
          <Button disabled={busy || cents === null} onClick={() => { if (cents !== null) void start(opening.shortcut, cents) }}>Відкрити зміну</Button>
        </div>
      </div>
    </div>, document.body)}
    {payment && createPortal(<Suspense fallback={<div role="status" className="fixed inset-0 z-50 grid place-items-center bg-black/60 text-white">Відкриваємо розрахунки…</div>}>
      <Settlements open scope={payment.scope} initialCustomer={payment.customer}
        initialMode={payment.debtOnly ? 'debt' : 'orders'}
        onClose={() => setPayment(null)}
        onPaid={() => { setPayment(null); setDebt(null); setRevision(v => v + 1); onChanged() }} />
    </Suspense>, document.body)}
  </>
}
