import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isUnpricedOrder, canIssueOrderFromPos, missingIssueProducts } from '@/features/orders/orderWorkflow'
import { useStaffRights } from '@/lib/staffRights'
import { parseMoneyInput } from '@/lib/parseMoneyInput'
import { useOrderCashChange } from '@/features/orders/useOrderCashChange'
import { settlementRevision } from '@/features/orders/settlementRevision'
import { cashierAmounts, cashierMoney as money } from './cashierSearch'
import { orderPaymentMethods } from './OrderPaymentDialog'
import { posCustomerMoneyApi } from './posCustomerMoneyApi'
import { posOrderApi } from './posOrderApi'
import type { ReadyOrder } from './ReadyOrdersPanel'

type Method = keyof typeof orderPaymentMethods
export type CashierPayment = {
  order: ReadyOrder
  amount: number
  method: Method
  issue: boolean
  onDebt: boolean
  onSend?: () => void
}
type Props = {
  order: ReadyOrder
  shiftId?: string
  locked: boolean
  loading: boolean
  reconciling: boolean
  fiscalAvailable: boolean
  fiscal: boolean
  setFiscal: (value: boolean) => void
  breakdown: ReactNode
  split?: () => void
  submit: (payment: CashierPayment) => Promise<void>
}

function reviewKey(order: ReadyOrder, shiftId?: string) {
  return JSON.stringify([order.id, shiftId, order.customer?.id, order.status, order.updated_at, order.total_amount,
    order.discount_amount, order.total_paid, order.prepayment,
    (order.items ?? []).map(i => [i.id, i.product_id, i.qty, i.item_status, i.sell_price, i.source_type])])
}

function useAccount(id?: string, updated?: string) {
  const [balance, setBalance] = useState(0)
  useEffect(() => {
    setBalance(0)
    if (!id) return
    let cancelled = false
    posCustomerMoneyApi.getDeposit(id, { silent: true, timeoutMs: 10000 })
      .then(res => { if (!cancelled) setBalance(res.data?.balance ?? 0) })
      .catch(() => { if (!cancelled) setBalance(0) })
    return () => { cancelled = true }
  }, [id, updated])
  return balance
}

export function OrderProductWarning({ orderId, locked }: { orderId: string; locked: boolean }) {
  const { orders } = useStaffRights()
  return <div data-order-missing-product role="status" className="text-sm font-medium text-amber-200">
    {orders && !locked
      ? <Link className="inline-flex min-h-10 items-center font-semibold underline underline-offset-4"
          to={'/orders/' + encodeURIComponent(orderId)}>Пов’язати товар у замовленні</Link>
      : <span>{orders ? 'Для видачі потрібна картка товару.' : 'Щоб пов’язати товар, зверніться до менеджера.'}</span>}
  </div>
}

export function CashierOrderSettlement(p: Props) {
  const { order, locked, loading, shiftId } = p
  const { total, paid, due } = cashierAmounts(order)
  const unpriced = isUnpricedOrder(order)
  const ready = canIssueOrderFromPos(order)
  const missing = missingIssueProducts(order)
  const canCharge = unpriced || due > 0
  const key = reviewKey(order, shiftId)
  const customerId = order.customer?.id
  const [reviewed, review] = useState({ key, customerId, shiftId, order })
  const stale = key !== reviewed.key
  const entry = useRef<'initial' | 'edited' | 'sent'>('initial')
  const initial = unpriced ? '' : String(due / 100).replace('.', ',')
  const [raw, setRaw] = useState(initial)
  const [method, setMethod] = useState<Method>('transfer')
  const [issue, setIssue] = useState(ready)
  const [payOnly, setPayOnly] = useState(false)
  // Касир сам зняв «Видати товар» або дані замовлення змінились — галочку вдруге не ставимо.
  const issueDeclined = useRef(false)
  function reconcile() {
    const samePayer = customerId === reviewed.customerId && shiftId === reviewed.shiftId
    // A missing reply does not mean the previous payment failed.
    if (!canCharge) setRaw('0')
    else if (!samePayer || entry.current === 'sent') setRaw('')
    else if (entry.current === 'initial') setRaw(initial)
    if (!samePayer || entry.current === 'sent' || !canCharge) {
      setMethod('transfer')
      entry.current = 'edited'
    }
    setIssue(ready && !canCharge)
    issueDeclined.current = true
    setPayOnly(false)
    review({ key, customerId, shiftId, order })
  }
  const account = useAccount(order.customer?.id, key)
  const bonus = Math.max(0, Math.round(Number(order.customer?.bonus_balance ?? 0)))
  const parsed = parseMoneyInput(raw)
  const amount = parsed ?? 0
  const remainder = Math.max(0, due - amount)
  const allowDebt = !!order.customer?.id && posOrderApi.canHandOver()
  const onDebt = issue && remainder > 0
  const confirmOnly = missing > 0 && due > 0 && amount === due
  const invalid = !shiftId ? 'Спочатку відкрийте касову зміну.'
    : parsed == null ? (raw ? 'Перевірте суму. Після коми — до двох цифр.' : 'Вкажіть суму оплати.')
    : !unpriced && amount > due ? 'Сума перевищує залишок до сплати.'
    : method === 'account' && amount > account ? 'На рахунку лише ' + money(account)
    : method === 'bonus' && amount > bonus ? 'Бонусів лише ' + money(bonus)
    : onDebt && !allowDebt ? 'Видача в борг доступна лише для клієнта на касі.'
    : !amount && !issue ? (ready && allowDebt ? 'Для видачі без оплати позначте видачу в борг.' : 'Вкажіть додатну суму.')
    : ''
  const change = useOrderCashChange(method === 'cash' && !invalid && !stale && !p.reconciling && canCharge ? key : null, amount, true, locked)
  const action = method === 'account' ? 'Списати з рахунку' : method === 'bonus' ? 'Списати бонуси' :
    !issue && (remainder || unpriced) ? 'Прийняти аванс' : 'Прийняти'
  const caption = !amount ? (issue ? (onDebt ? 'Видати в борг на ' + money(remainder) : 'Видати товар') : 'Вкажіть суму')
    : action + ' ' + money(amount) + (issue ? ' і видати' : ' без видачі')
  const submitClass = 'min-h-12 w-full rounded-xl bg-accent px-3 py-2 text-base font-bold text-black hover:bg-accent-dark disabled:opacity-50'

  return <div className="space-y-3 pt-1 text-sm">
    {p.breakdown}
    <dl className="space-y-1.5 tabular-nums text-gray-300">
      <div className="flex justify-between gap-2"><dt>Замовлення</dt><dd>{unpriced ? 'Суму ще не визначено' : money(total)}</dd></div>
      <div className="flex justify-between gap-2"><dt>Внесено</dt><dd>{money(paid)}</dd></div>
      {!unpriced && <div className="flex items-baseline justify-between gap-2 text-base font-semibold text-white">
        <dt>{due ? 'До сплати' : 'Сплачено повністю'}</dt>
        {due > 0 && <dd className="text-lg font-bold text-yellow-300">{money(due)}</dd>}
      </div>}
    </dl>
    {missing > 0 && <OrderProductWarning orderId={order.id} locked={locked}/>}
    {p.reconciling ? <p role="status" className="text-amber-200">Оплату прийнято. Звіряємо замовлення з касою…</p> : stale ? <>
      <p className="break-words text-amber-200" role="status" data-cashier-difference>Дані змінилися. {settlementRevision(reviewed.order,order) || 'Перевірте товари й залишок.'}</p>
      <button type="button" className={submitClass} disabled={locked || loading}
        onClick={reconcile}>Продовжити розрахунок</button>
    </> : <>
      {p.split && <button type="button" data-issue-part className="min-h-9 font-semibold text-emerald-300 underline underline-offset-4"
        disabled={locked || loading || !shiftId} onClick={p.split}>Видати частину</button>}
      {canCharge && <div className="grid grid-cols-2 gap-2">
        <select aria-label="Спосіб оплати" disabled={locked || parsed === 0} value={method}
          onChange={e => setMethod(e.target.value as Method)}
          className="min-h-11 w-full min-w-0 rounded-lg border border-gray-600 !bg-[#1d2129] px-2 text-base font-semibold !text-white">
          {(Object.keys(orderPaymentMethods) as Method[]).map(key => {
            const balance = key === 'account' ? account : key === 'bonus' ? bonus : undefined
            if (balance !== undefined && !balance && method !== key) return null
            return <option key={key} value={key}>{orderPaymentMethods[key]}{balance !== undefined ? ' · ' + money(balance) : ''}</option>
          })}
        </select>
        <label className="flex min-h-11 items-center gap-1 rounded-lg border border-gray-600 px-2 text-gray-300 focus-within:border-yellow-400">
          Зараз
          <input type="text" aria-label="Сума зараз" data-scanner-ignore="true" inputMode="decimal" autoComplete="off" disabled={locked}
            className="min-w-0 flex-1 !bg-transparent text-right text-base font-semibold !text-white focus:!outline-none" value={raw}
            onFocus={e => e.currentTarget.select()}
            onChange={e => { entry.current = 'edited'; setRaw(e.target.value); setPayOnly(false)
              // П. 5: ту саму повну суму, набрану руками, лишаємо з видачею; інша сума — без видачі, як і було.
              setIssue(ready && !unpriced && !issueDeclined.current && parseMoneyInput(e.target.value) === due) }}/>
          ₴
        </label>
      </div>}
      {change.field}
      {(canCharge || ready) && <div className="flex flex-wrap items-center justify-between gap-2">
        {ready && due > 0 && (!remainder || allowDebt) && <label className={'flex min-h-9 items-center gap-2 font-medium ' + (remainder ? 'text-amber-200' : '')}>
          <input className="h-5 w-5 shrink-0 accent-yellow-400" type="checkbox" disabled={locked || parsed == null || amount > due}
            checked={issue} onChange={e => { issueDeclined.current = !e.target.checked; setIssue(e.target.checked) }}/>
          {remainder ? (issue ? 'Видати товар · у борг ' + money(remainder) : 'Видати товар у борг') : 'Видати товар'}
        </label>}
        {confirmOnly && <label className="flex min-h-10 items-center gap-2 font-medium text-amber-200">
          <input className="size-5 accent-yellow-400" type="checkbox" disabled={locked} checked={payOnly}
            onChange={e=>setPayOnly(e.target.checked)}/>Лише оплата без видачі
        </label>}
        {!ready && !unpriced && !missing && <span className="text-gray-300">Очікуємо готовності до видачі</span>}
        {p.fiscalAvailable && method !== 'bonus'
          ? <label className="flex items-center gap-2"><input type="checkbox" disabled={locked} checked={p.fiscal}
              onChange={e => p.setFiscal(e.target.checked)}/>Фіскальний чек</label>
          : <span className="text-gray-300">Без фіскального чека</span>}
      </div>}
      {invalid && (canCharge || ready) && <p role="alert" className="text-amber-200">{invalid}</p>}
      {!invalid && remainder > 0 && !onDebt && <p className="text-gray-200">Залишиться до сплати {money(remainder)}</p>}
      {(canCharge || ready) && <button type="button" data-cashier-submit className={submitClass}
        disabled={locked || loading || !!invalid || change.blocked || (issue && !ready) || (confirmOnly && !payOnly)}
        onClick={() => void p.submit({ order, amount, method, issue, onDebt, onSend: () => { entry.current = 'sent' } })}>{caption}</button>}
    </>}
  </div>
}
