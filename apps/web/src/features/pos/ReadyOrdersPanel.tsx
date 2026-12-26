import { parseCustomerMoney } from '@/features/customers/customerUi'
import { isDesktopAccessLocked } from '@/lib/desktopAccessState'
import { useDialogEscape } from '@/hooks/useDialogEscape'
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { canIssuePart, PartialIssueDialog } from './PartialIssueDialog'
import { OrderPaymentDialog } from './OrderPaymentDialog'
import { CashierOrderList } from './CashierOrderList'
import { CashierOrderSettlement, OrderProductWarning, type CashierPayment } from './CashierOrderSettlement'
import { checkoutPages, type Payer } from './cashierSearch'
import { Package, ChevronDown, Loader2, User } from 'lucide-react'
import { posOrderApi } from '@/features/pos/posOrderApi'
import { usePOSStore } from '@/stores/posStore'
import { formatMoney } from '@/lib/utils'
import { toast } from '@/components/ui/Toast'
import { posCustomerMoneyApi } from './posCustomerMoneyApi'
import { allItemsReadyToIssue, canIssueOrderFromPos, isUnpricedOrder, missingIssueProducts } from '@/features/orders/orderWorkflow'
import { issuePaymentRefusal, paymentIssueRights } from '@/features/orders/orderPaymentPreflight'
import { settlementRevision } from '@/features/orders/settlementRevision'
import { readOrderResult } from '@/features/orders/orderWriteResult'
import { desktopBridge } from '@/lib/desktopBridge'
import { customerOrdersSummary } from './customerOrdersSummary'
import { createReadPoller } from '@/lib/readPoller'
import { OrderHandoverItems } from './OrderHandoverItems'
import { orderDebtApproval, type DebtApproval } from './orderDebtApproval'
import { HandOverOrderButton, handOverConfirmText } from '@/features/orders/HandOverOrderButton'
import type { OrderShortcut } from '@/features/orders/orderSettlementText'

interface OrderItem {
  item_type?: string
  id: string
  product_id: string | null
  sku: string | null
  name: string
  source_type: 'warehouse' | 'supplier'
  sell_price: number
  qty: number
  item_status: string
  core_deposit_amount?: number
  core_return_status?: string
}

const PAYMENT_SAVED = 'forsage:order-payment-saved'
const ORDER_ISSUED = 'forsage:order-issued'

export interface ReadyOrder {
  id: string
  order_number?: number | null
  customer: { id: string; phone: string; full_name: string | null; card_barcode?: string | null; debt_balance?: number; bonus_balance?: number | null } | null
  total_amount: number
  discount_amount?: number
  prepayment: number
  total_paid: number
  items: OrderItem[]
  created_at: string
  updated_at?: string
  status: string
  pickup_cell: string | null
}

function OrderBreakdown({ order }: { order: ReadyOrder }) {
  const deposit = (order.items ?? []).reduce((sum, i) => ['returned', 'canceled'].includes(i.item_status) ? sum : sum + Math.round((i.core_deposit_amount ?? 0) * i.qty), 0)
  const discount = Math.min(order.total_amount, order.discount_amount ?? 0)
  if (!deposit && !discount) return null
  return <span className="block text-xs text-gray-300">
    Товари {formatMoney(order.total_amount - deposit)}
    {deposit > 0 && <> · застава +{formatMoney(deposit)}</>}
    {discount > 0 && <> · знижка −{formatMoney(discount)}</>}
  </span>
}

const READY_ORDER_READ_TIMEOUT_MS = 10_000
const READY_ORDER_WRITE_TIMEOUT_MS = 30_000
/** 22.11.2026 (етап 6): каса відмовила, бо такий самий платіж за це замовлення щойно вже внесено. */
export function isPaymentRepeatWarning(message: string): boolean {
  return message.includes('Такий самий платіж за це замовлення вже внесено щойно')
}
const ACTIVE_ORDER_STATUSES = 'lead,quoted,new,in_progress,ordered,arrived,called,no_answer,ready'
type PaymentAction = 'deposit' | 'full'

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

function payableTotal(order: ReadyOrder) {
  return Math.max(0, Number(order.total_amount) - Number(order.discount_amount ?? 0))
}

function remainingDue(order: ReadyOrder) {
  return Math.max(0, payableTotal(order) - Math.max(Number(order.total_paid) || 0, Number(order.prepayment) || 0))
}

function needsShelfPick(order: ReadyOrder) {
  return order.items?.some(i => i.source_type === 'warehouse' && i.item_status === 'pending' && i.item_type !== 'service')
}

function canIssueOrder(order: ReadyOrder) {
  return canIssueOrderFromPos(order)
}

/**
 * 25.11.2026 (власник: «долги, предоплата за заказ и выдача — в одном окне»): embeddedCustomerId вбудовує
 * список замовлень одного клієнта у вікно «Розрахунки клієнта». Оплата, передоплата й видача — ті самі
 * функції цієї панелі; вбудований список не слухає сканер і посилання (це робить саме вікно та головна панель).
 */
export interface OrderPaymentScope {
  orderId: string
  shiftId: string
  canIssue: boolean
  canPayDebt: boolean
  takeShortcut?: () => OrderShortcut | undefined
  refreshOrder?: () => void
  onSplit?: (rest: { id: string; number: number }) => void
}

export function ReadyOrdersPanel({ isMobileInline: mobileInline, onCloseMobile, embeddedCustomerId, onChanged, onOrderLockChange, onSummary, scope, onDismissShortcut }: {
  scope?: OrderPaymentScope
  onDismissShortcut?: () => void
  isMobileInline?: boolean; onCloseMobile?: () => void; embeddedCustomerId?: string; onChanged?: () => void
  onSummary?: (summary: { customerId: string; count: number; due: number; ready: number }) => void
  onOrderLockChange?: (locked: boolean) => void
} = {}) {
  const embedded = Boolean(embeddedCustomerId || scope)
  const isMobileInline = mobileInline || embedded
  const store = usePOSStore()
  const shiftId = scope?.shiftId ?? store.currentShift?.id
  const [searchParams, setSearchParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const [orders, setOrders] = useState<ReadyOrder[]>([])
  const hasRead = useRef(false)
  useEffect(() => {
    if (embeddedCustomerId != null && hasRead.current) onSummary?.({ customerId: embeddedCustomerId, ...customerOrdersSummary(orders) })
  }, [orders, embeddedCustomerId, onSummary])
  const [loading, setLoading] = useState(false)
  const loadGeneration = useRef(0)
  const [completing, setCompleting] = useState<string | null>(null)
  
  // Search & Payment states
  const [search, setSearch] = useState('')
  const [debtors, setDebtors] = useState<Payer[]>([])
  const [readError, setReadError] = useState('')
  const [staleOrders, setStaleOrders] = useState(false)
  const [scannedId, setScannedId] = useState<string | null>(null)
  const changeSearch = useCallback((text: string, scanCustomer?: string | null) => {
    setSearch(text)
    setScannedId(scanCustomer ?? null)
  }, [])
  const [payOrder, setPayOrder] = useState<ReadyOrder | null>(null)
  const [paymentError, setPaymentError] = useState('')
  const [orderError, setOrderError] = useState('')
  const [payAmount, setPayAmount] = useState('')
  const [payAction, setPayAction] = useState<PaymentAction>('deposit')
  const [closeAfterPayment, setCloseAfterPayment] = useState(false)
  const [payMethod, setPayMethod] = useState<'cash' | 'card' | 'transfer' | 'account' | 'bonus'>('transfer') // 23.12.2026: за замовлення найчастіше платять переказом
  const localOrderFiscalUnsupported = Boolean(desktopBridge())
  const [fiscal, setFiscal] = useState(() => {
    if (desktopBridge()) return false
    try {
      const saved = localStorage.getItem('forsage_order_fiscal_enabled')
      return saved === null ? true : saved === 'true'
    } catch {
      return true
    }
  })
  const [paying, setPaying] = useState(false)
  const paymentInFlight = useRef(false)
  const awaitingPaid = useRef(new Map<string, number>())
  const [partial, setPartial] = useState<ReadyOrder | null>(null)
  const locked = Boolean(partial || payOrder || paying || completing)
  const closeList = () => {
    if (locked) return
    setOpen(false)
    changeSearch('')
    if (mobileInline) onCloseMobile?.()
  }
  useDialogEscape(open && !isMobileInline, closeList, { disabled: locked })
  useDialogEscape(locked && !partial, cancelPayment, { disabled: paying || Boolean(completing) })
  useLayoutEffect(() => {
    if (!locked) return
    onOrderLockChange?.(true)
    const blockScan = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      toast.warning('Спочатку завершіть поточну операцію із замовленням')
    }
    window.addEventListener('forsage:pos-customer-scanned', blockScan, true)
    window.addEventListener('forsage:pos-pay-order', blockScan, true)
    return () => {
      window.removeEventListener('forsage:pos-customer-scanned', blockScan, true)
      window.removeEventListener('forsage:pos-pay-order', blockScan, true)
      onOrderLockChange?.(false)
    }
  }, [locked, onOrderLockChange])
  // Рахунок клієнта (передплата) — для оплати замовлення з балансу
  const [accountBalance, setAccountBalance] = useState<number | null>(null)
  const paymentAttemptRef = useRef<{ fingerprint: string; paymentId: string } | null>(null)
  const payOrderCustomerId = payOrder?.customer?.id
  // Рішення власника 20.11.2026: бонуси — гроші клієнта, ними можна оплатити замовлення повністю або частково.
  const bonusBalance = Math.max(0, Math.round(Number(payOrder?.customer?.bonus_balance ?? 0)))
  const selectedCustomerId = embeddedCustomerId ?? null

  useEffect(() => {
    paymentAttemptRef.current = null
  }, [payOrder?.id, payAmount, payAction, payMethod])

  useEffect(() => {
    try { localStorage.setItem('forsage_order_fiscal_enabled', String(fiscal)) } catch { /* localStorage недоступний */ }
  }, [fiscal])

  useEffect(() => {
    setAccountBalance(null)
    setPayMethod((current) => current === 'account' || current === 'bonus' ? 'transfer' : current)
    if (!payOrderCustomerId) return

    let cancelled = false
    posCustomerMoneyApi.getDeposit(payOrderCustomerId, { silent: true, timeoutMs: READY_ORDER_READ_TIMEOUT_MS })
      .then((r) => { if (!cancelled) setAccountBalance(r.data?.balance ?? 0) })
      .catch(() => { if (!cancelled) setAccountBalance(0) })
    return () => { cancelled = true }
  }, [payOrder?.id, payOrderCustomerId])

  // Поки відкритий список, скан має шукати тут і не додавати товар у чек.
  useEffect(() => {
    if (embedded || !(open || mobileInline)) return
    const capture = (event: Event) => {
      const detail = (event as CustomEvent<{ stage: string; code: string }>).detail
      if (detail?.stage !== 'captured' || !detail.code) return
      event.preventDefault()
      if (locked) toast.warning('Спочатку завершіть поточну операцію із замовленням')
      else changeSearch(detail.code)
    }
    window.addEventListener('forsage:pos-scanner-stage', capture)
    return () => window.removeEventListener('forsage:pos-scanner-stage', capture)
  }, [open, mobileInline, embedded, locked, changeSearch])

  // Скан картки клієнта при відкритій панелі «Видати» → показуємо ЙОГО замовлення
  useEffect(() => {
    if (embedded || !(open || isMobileInline)) return
    const handler = (event: Event) => {
      const c = (event as CustomEvent<any>).detail
      if (!c?.phone && !c?.full_name) return
      event.preventDefault()
      if (payOrder) { toast.warning('Спочатку завершіть або скасуйте оплату'); return }
      changeSearch(c.phone || c.full_name, c.id)
      toast.success(`Замовлення клієнта: ${c.full_name ?? c.phone}`)
    }
    window.addEventListener('forsage:pos-customer-scanned', handler)
    return () => window.removeEventListener('forsage:pos-customer-scanned', handler)
  }, [open, isMobileInline, embedded, payOrder, changeSearch])

  // Скан штрих-коду замовлення (ORD-1043) на касі → відкриває список з діями
  useEffect(() => {
    if (embedded) return
    const handler = (event: Event) => {
      const num = (event as CustomEvent<{ number?: string }>).detail?.number
      if (!num || !/^\d+$/.test(num)) return
      if (payOrder) { toast.warning('Спочатку завершіть або скасуйте оплату'); return }
      if (!mobileInline && window.matchMedia('(max-width: 767px)').matches) return
      changeSearch('ORD-' + num, null)
      setOpen(true)
    }
    window.addEventListener('forsage:pos-pay-order', handler)
    return () => window.removeEventListener('forsage:pos-pay-order', handler)
  }, [embedded, payOrder, mobileInline, changeSearch])

  useEffect(() => {
    if (embedded) return
    const orderQuery = (searchParams.get('order') ?? searchParams.get('customer') ?? '').trim()
    if (!orderQuery) return
    changeSearch(orderQuery)
    setOpen(true)
    const next = new URLSearchParams(searchParams)
    next.delete('order')
    next.delete('customer')
    setSearchParams(next, { replace: true })
  }, [embedded, searchParams, setSearchParams, changeSearch])

  const load = useCallback(async () => {
    if (isDesktopAccessLocked() || document.visibilityState === 'hidden') return
    const generation = ++loadGeneration.current
    setLoading(true)
    try {
      const local = desktopBridge()
      const fullList = !embedded && (open || mobileInline)
      const readPage = async (page: { limit: number; offset: number }): Promise<ReadyOrder[]> =>
        (await posOrderApi.listReady({ activeStatuses: ACTIVE_ORDER_STATUSES, customer_id: selectedCustomerId, ...page },
          { silent: true, timeoutMs: READY_ORDER_READ_TIMEOUT_MS })).data ?? []
      let data: ReadyOrder[]
      if (scope) {
        // Read by stable ID even when this client has more than one page of orders.
        const row = await local?.orders?.get?.(scope.orderId)
        if (!row || row.id !== scope.orderId || row.lan_sync ||
          (row.customer_id ?? row.customer?.id ?? '') !== selectedCustomerId ||
          (row.customer?.id ?? '') !== selectedCustomerId) {
          throw new Error('Перевірте замовлення та клієнта на головному ПК.')
        }
        data = [row]
      } else {
        data = fullList ? await checkoutPages(readPage, () => generation === loadGeneration.current)
          : await readPage({ limit: 80, offset: 0 })
      }
      if (generation !== loadGeneration.current) return
      const balances = fullList && local?.pos?.listDebtors ? await local.pos.listDebtors(10000).catch(() => null) : []
      if (generation !== loadGeneration.current) return
      setDebtors(balances ?? [])
      setReadError(balances ? '' : 'Борги не завантажилися. Перевірте зв’язок із касою.')
      for (const id of awaitingPaid.current.keys()) {
        if (!data?.some(row => row.id === id)) awaitingPaid.current.delete(id)
      }
      const active = data.filter(order => !['completed', 'canceled', 'archived'].includes(order.status))
      // Після підтвердження не показуємо старий залишок навіть із запізнілої відповіді.
      const next = active.map(order => {
        const paid = awaitingPaid.current.get(order.id)
        if (paid === undefined) return order
        if (Math.max(order.total_paid || 0, order.prepayment || 0) < paid) return { ...order, total_paid: paid }
        awaitingPaid.current.delete(order.id)
        return order
      })
      hasRead.current = true
      setStaleOrders(false)
      setOrders(next)
    } catch (e) {
      if (generation === loadGeneration.current && (open || isMobileInline)) {
        setStaleOrders(true)
        if (scope) setOrders([])
        setReadError('Не вдалося оновити замовлення. Перевірте зв’язок із касою.')
        toast.error(getErrorMessage(e, 'Не вдалося завантажити замовлення для видачі'))
      }
    } finally {
      if (generation === loadGeneration.current) setLoading(false)
    }
  }, [isMobileInline, open, selectedCustomerId, embedded, mobileInline, scope])

  useEffect(() => {
    const poller = createReadPoller({ read: load, intervalMs: open || isMobileInline ? 10_000 : 60_000,
      canRead: () => !isDesktopAccessLocked() && document.visibilityState !== 'hidden' })
    poller.wake()
    window.addEventListener('forsage:desktop-access-changed', poller.wake)
    window.addEventListener('forsage:desktop-sync-completed', poller.wake)
    document.addEventListener('visibilitychange', poller.wake)
    return () => {
      poller.stop()
      loadGeneration.current++
      window.removeEventListener('forsage:desktop-access-changed', poller.wake)
      window.removeEventListener('forsage:desktop-sync-completed', poller.wake)
      document.removeEventListener('visibilitychange', poller.wake)
    }
  }, [load])

  // Одна каса може одночасно мати основний список видачі й вікно розрахунків.
  useEffect(() => {
    function paymentSaved(event: Event) {
      const { id, paid } = (event as CustomEvent<{ id: string; paid: number }>).detail
      ++loadGeneration.current
      setLoading(false)
      if (orders.some(row => row.id === id)) awaitingPaid.current.set(id, paid)
      setOrders(rows => rows.map(row => row.id === id ? { ...row, total_paid: paid } : row))
      if (!paymentInFlight.current) void load()
    }
    function orderIssued(event: Event) {
      const { id } = (event as CustomEvent<{ id: string }>).detail
      ++loadGeneration.current
      setLoading(false)
      awaitingPaid.current.delete(id)
      setOrders(rows => rows.filter(row => row.id !== id))
    }
    window.addEventListener(PAYMENT_SAVED, paymentSaved)
    window.addEventListener(ORDER_ISSUED, orderIssued)
    return () => {
      window.removeEventListener(PAYMENT_SAVED, paymentSaved)
      window.removeEventListener(ORDER_ISSUED, orderIssued)
    }
  }, [load, orders])

  useEffect(() => {
    if (!payOrder || paying) return
    const updated = orders.find(row => row.id === payOrder.id)
    if (updated && !awaitingPaid.current.has(updated.id) && remainingDue(updated) === remainingDue(payOrder)
      && updated.customer?.id === payOrder.customer?.id && updated.updated_at === payOrder.updated_at
      && missingIssueProducts(updated) === missingIssueProducts(payOrder)
      && (!closeAfterPayment || canIssueOrder(updated))) return
    closePaymentModal()
    const change = updated && settlementRevision(payOrder,updated)
    const message = change || 'Замовлення змінилося. Перевірте залишок перед оплатою.'
    if (scope) setOrderError(message)
    else toast.warning(message)
  }, [orders, payOrder, paying, closeAfterPayment, scope])

  const openPayment = useCallback((order: ReadyOrder, action: PaymentAction, issueAfterPayment = false) => {
    if (locked || awaitingPaid.current.has(order.id)) return
    const remaining = remainingDue(order)
    if (action === 'full' && remaining <= 0) {
      toast.success('Замовлення вже сплачено повністю — можна видавати')
      return
    }
    setOrderError('')
    setPaymentError('')
    setPayMethod('transfer')
    setPayOrder(order)
    setPayAction(action)
    setCloseAfterPayment(action === 'full' && issueAfterPayment)
    setPayAmount(action === 'full' ? (remaining / 100).toFixed(2) : '')
  }, [locked])

  // A card shortcut can only open a form for the freshly loaded order.
  // The cashier still confirms the amount, method and any hand-over separately.
  useEffect(() => {
    const row = orders[0]
    if (!scope?.takeShortcut || !row || row.id !== scope.orderId || locked) return
    const action = scope.takeShortcut()
    if (!action) return
    if (action === 'partial') {
      if (scope.canIssue && canIssuePart(row)) { setPartial(row); return }
    } else if (remainingDue(row) > 0 || (action === 'deposit' && isUnpricedOrder(row))) {
      // 23.12.2026: усе приїхало — «Оплатити й видати» одним вікном, як і зі списку. Товар із полиці спершу звіряють.
      openPayment(row, action, action === 'full' && scope.canIssue && canIssueOrder(row) && !needsShelfPick(row))
      return
    }
    setOrderError('Замовлення змінилося. Перевірте доступні дії та залишок.')
  }, [orders, scope, locked, openPayment])

  function cancelPayment() {
    if (paymentInFlight.current || paying || completing) return
    if (onDismissShortcut) onDismissShortcut()
    else closePaymentModal()
  }

  function closePaymentModal() {
    if (paymentInFlight.current) return
    setPayOrder(null)
    setPayAmount('')
    setCloseAfterPayment(false)
    setPayAction('deposit')
  }

  const amountVal = payAction === 'full' && payOrder ? remainingDue(payOrder) : (parseCustomerMoney(payAmount) ?? 0)
  const canAcceptOpenDraftDeposit = !!payOrder && isUnpricedOrder(payOrder)
  function validationError() {
    if (!payOrder || (!payAmount && payAction === 'deposit')) return ''
    if (!Number.isSafeInteger(amountVal) || amountVal <= 0) return 'Вкажіть додатну суму з точністю до копійок.'
    if (!canAcceptOpenDraftDeposit && amountVal > remainingDue(payOrder)) return 'Сума перевищує залишок до сплати'
    if (payMethod === 'bonus' && amountVal > bonusBalance) return `У клієнта лише ${formatMoney(bonusBalance)} бонусів`
    if (payMethod === 'account' && amountVal > (accountBalance ?? 0)) return `На рахунку клієнта лише ${formatMoney(accountBalance ?? 0)}`
    return ''
  }
  const invalidPayment = validationError()

  async function handleAddPayment() {
    if (!payOrder || paying || paymentInFlight.current || awaitingPaid.current.has(payOrder.id) ||
        invalidPayment || amountVal <= 0) return
    return acceptPayment({ order: payOrder, method: payMethod, amount: amountVal,
      issue: closeAfterPayment, onDebt: false }, payAction)
  }

  async function settleAtTill(input: CashierPayment) {
    const { order, amount, issue, onDebt } = input
    if (locked || loading || staleOrders || !shiftId || paymentInFlight.current || awaitingPaid.current.has(order.id)) return
    const due = remainingDue(order)
    if (!Number.isSafeInteger(amount) || amount < 0 || (amount > due && !isUnpricedOrder(order))) return
    if (issue && !canIssueOrder(order)) return
    if (onDebt !== (issue && amount < due) || (onDebt && (!order.customer?.id || !posOrderApi.canHandOver()))) return
    if (issue && !onDebt && needsShelfPick(order) &&
      !window.confirm('Замовлення ще не зібрано. Ви взяли всі позиції з полиці та перевірили кількість?')) return
    if (amount > 0) {
      await acceptPayment(input, amount === due ? 'full' : 'deposit')
    } else if (issue) {
      paymentInFlight.current = true
      try {
        if (onDebt) await handOverOnDebt(order)
        else await completeOrder(order)
      } finally {
        paymentInFlight.current = false
      }
    }
  }

  async function acceptPayment(
    { order: payOrder, amount: amountVal, issue: closeAfterPayment, method: payMethod, onDebt, onSend }: CashierPayment,
    payAction: PaymentAction,
  ) {
    const remaining = remainingDue(payOrder)
    const canAcceptOpenDraftDeposit = isUnpricedOrder(payOrder)
    setPaymentError('')
    const orderToComplete = payOrder
    const shouldCompleteAfterPayment = payAction === 'full' && closeAfterPayment

    const paymentFingerprint = [
      payOrder.id, amountVal, payMethod, shiftId ?? '', payAction, fiscal,
    ].join('|')
    if (paymentAttemptRef.current?.fingerprint !== paymentFingerprint) {
      paymentAttemptRef.current = { fingerprint: paymentFingerprint, paymentId: crypto.randomUUID() }
    }
    const paymentId = paymentAttemptRef.current.paymentId

    paymentInFlight.current = true
    setPaying(true)
    let awaitingReply = false
    try {
      if (closeAfterPayment) {
        if (scope?.canIssue === false || !canIssueOrder(payOrder) || (!shouldCompleteAfterPayment && !onDebt)) {
          throw Error('Оплату не записано. Перевірте прив’язку та готовність товарів.')
        }
        if (!payOrder.updated_at) throw Error('Оновіть замовлення перед видачею.')
        await paymentIssueRights()
      }
      // Check the customer and agree the new debt BEFORE accepting money.
      const approval = onDebt ? await approveHandover(payOrder, remaining - amountVal, amountVal) : null
      if (onDebt && !approval) return
      if (!embedded && shiftId !== usePOSStore.getState().currentShift?.id) throw Error('Касова зміна змінилась. Перевірте оплату.')
      const payment = {
          ...(closeAfterPayment ? { issue_after_payment: true } : {}),
          ...(approval ? { debt_approval: approval } : {}),
          ...(payOrder.updated_at ? { expected_order: {
            customer_id: payOrder.customer?.id ?? null, updated_at: payOrder.updated_at,
            due: remaining, paid: Math.max(payOrder.prepayment || 0, payOrder.total_paid || 0),
          } } : {}),
          amount: amountVal,
          payment_id: paymentId,
          method: payMethod,
          is_fiscal: payMethod === 'bonus' ? false : fiscal,
          shift_id: shiftId || null,
          notes: payMethod === 'bonus'
            ? 'Оплата замовлення бонусами'
            : payMethod === 'account'
            ? 'Оплата замовлення з рахунку клієнта'
            : payAction === 'full'
              ? 'Касова повна оплата замовлення'
              : (canAcceptOpenDraftDeposit ? 'Касова передоплата чернетки' : 'Касова передоплата замовлення'),
        }
      const paymentOptions = { silent: true, timeoutMs: READY_ORDER_WRITE_TIMEOUT_MS }
      let result: unknown
      try {
        onSend?.()
        awaitingReply = true
        result = await posOrderApi.addPayment(payOrder.id, payment, paymentOptions)
      } catch (error) {
        // 22.11.2026 (етап 6): такий самий платіж щойно внесли (можливо, на іншому ПК) — питаємо, а не записуємо вдруге.
        const message = getErrorMessage(error, '')
        if (!isPaymentRepeatWarning(message) || !window.confirm(message + '\n\nВнести ще один такий самий платіж?')) throw error
        result = await posOrderApi.addPayment(payOrder.id, { ...payment, confirm_repeat: true }, paymentOptions)
      }

      awaitingReply = false
      const saved = (result as { order?: ReadyOrder } | null)?.order
      const paid = saved?.id === payOrder.id && Number.isSafeInteger(saved.total_paid)
        ? saved.total_paid : Math.max(payOrder.total_paid || 0, payOrder.prepayment || 0) + amountVal
      window.dispatchEvent(new CustomEvent(PAYMENT_SAVED, { detail: { id: payOrder.id, paid } }))
      paymentAttemptRef.current = null
      if (embedded) {
        paymentInFlight.current = false
        closePaymentModal()
      }

      if (approval) {
        try {
          if (remainingDue({ ...payOrder, total_paid: paid }) !== approval.amount) throw Error('Залишок замовлення змінився.')
          await issueApprovedDebt(saved?.id === payOrder.id ? saved : payOrder, approval, amountVal)
        } catch (error) {
          toast.error('Оплату збережено. Перевірте видачу на касі. Не повторюйте платіж. ' + getErrorMessage(error, ''))
          await load()
        }
      } else if (shouldCompleteAfterPayment) {
        const issued = await completeOrder(
          { ...orderToComplete, total_paid: paid, updated_at: saved?.id === orderToComplete.id ? saved.updated_at : undefined },
          { skipPaymentCheck: true, quietSuccess: true, method: payMethod === 'card' ? 'card' : 'cash' },
        )
        if (issued) toast.success(`Прийнято ${formatMoney(amountVal)}. Замовлення видано.`)
        else {
          const warning = 'Оплату збережено, але замовлення НЕ видано. Усуньте причину та повторіть лише видачу.'
          if (scope) {
            setOrderError(previous => [warning, previous].filter(Boolean).join(' '))
            scope.refreshOrder?.()
          }
          else { toast.error(warning); onChanged?.() }
          await load()
        }
      } else {
        const action = payMethod === 'bonus' ? 'Списано бонусів' : payMethod === 'account' ? 'Списано з рахунку' :
          payAction === 'full' ? 'Оплачено' : 'Передоплата'
        const due = Math.max(0,payableTotal(orderToComplete)-paid)
        toast.success(`${action} ${formatMoney(amountVal)}. ${canAcceptOpenDraftDeposit ? 'Суму ще не визначено' : 'Залишок '+formatMoney(due)}. Товар не видано.`)
        await load()
        onChanged?.()
      }
    } catch (e) {
      const raw = getErrorMessage(e, 'Помилка внесення оплати')
      const refusal = issuePaymentRefusal(raw)
      const check = awaitingReply && !refusal && !isPaymentRepeatWarning(raw) && !!desktopBridge()?.orders?.get
      const current = check ? await readOrderResult(payOrder) : null
      if (current?.issued) {
        window.dispatchEvent(new CustomEvent(ORDER_ISSUED, { detail: { id: payOrder.id } }))
        paymentInFlight.current = false
        closePaymentModal()
        toast.success(current.message)
        await load()
        onChanged?.()
        return
      }
      const message = current ? current.message || settlementRevision(payOrder,current.order) || raw
        : check ? 'Немає підтвердження від каси. Звірте попередній платіж перед повтором.' : refusal ?? raw
      if (check || message.includes('Замовлення або оплата змінилися') || refusal) {
        if (scope) { setOrderError(message); scope.refreshOrder?.() }
        else toast.error(message)
        paymentInFlight.current = false
        closePaymentModal()
        await load()
      } else if (embedded) setPaymentError(message)
      else {
        toast.error(message)
        await load()
      }
    } finally {
      paymentInFlight.current = false
      setPaying(false)
    }
  }

  async function completeOrder(
    order: ReadyOrder,
    options: { skipPaymentCheck?: boolean; quietSuccess?: boolean; method?: 'cash' | 'card' | 'mixed' } = {},
  ) {
    const remaining = remainingDue(order)
    if (!options.skipPaymentCheck && remaining > 0) {
      toast.error(`Залишок до оплати: ${formatMoney(remaining)}. Спочатку внесіть оплату в замовленні.`)
      return false
    }
    if (!options.skipPaymentCheck && !canIssueOrder(order)) {
      toast.error('Це замовлення не можна видати через касу')
      return false
    }

    setCompleting(order.id)
    try {
      if (!order.updated_at) throw Error('Оновіть замовлення перед видачею.')
      await posOrderApi.complete(
        order.id,
        {
          expected_updated_at: order.updated_at,
          payment_method: options.method ?? 'cash',
          cash_amount: 0,
          card_amount: 0,
          is_fiscal: fiscal,
          shift_id: shiftId || null,
        },
        { silent: true, timeoutMs: READY_ORDER_WRITE_TIMEOUT_MS },
      )
      window.dispatchEvent(new CustomEvent(ORDER_ISSUED, { detail: { id: order.id } }))
      if (!options.quietSuccess) toast.success('Замовлення видано!')
      await load()
      onChanged?.()
      return true
    } catch (e) {
      const current=await readOrderResult(order)
      if (current?.issued) {
        window.dispatchEvent(new CustomEvent(ORDER_ISSUED, { detail: { id: order.id } }))
        if (!options.quietSuccess) toast.success(current.message)
        await load()
        onChanged?.()
        return true
      }
      const message = getErrorMessage(e, 'Помилка видачі замовлення')
      if (!options.skipPaymentCheck) {
        scope?.refreshOrder?.()
        await load()
      }
      if (scope) setOrderError(message)
      else toast.error(message)
      return false
    } finally {
      setCompleting(null)
    }
  }

  function approveHandover(order: ReadyOrder, remaining: number, received = 0) {
    if (!order.customer?.id) throw Error('Неоплачене замовлення видається в борг лише клієнту')
    const checkPick = needsShelfPick(order) ? 'Збірку не підтверджено. Перевірте товар і кількість перед видачею.\n\n' : ''
    const before = received ? 'Прийняти ' + formatMoney(received) + ' зараз. ' : ''
    return orderDebtApproval(order.customer.id, remaining, checkPick + before + handOverConfirmText({
      number: '№' + (order.order_number ?? order.id.slice(0, 8)), customer: order.customer.full_name ?? order.customer.phone, remaining,
    }))
  }

  async function issueApprovedDebt(order: ReadyOrder, approval: DebtApproval, received = 0) {
    if (!embedded && shiftId !== usePOSStore.getState().currentShift?.id) throw Error('Касова зміна змінилась. Перевірте видачу.')
    const result = await posOrderApi.handOver(order.id, undefined, {...approval,expected_updated_at:order.updated_at})
    window.dispatchEvent(new CustomEvent(ORDER_ISSUED, { detail: { id: order.id } }))
    const debt = Number(result?.data?.debt_amount ?? 0)
    const paid = received ? 'Прийнято ' + formatMoney(received) + '. ' : ''
    toast.success(paid + (debt > 0 ? 'Замовлення видано. Борг клієнта: +' + formatMoney(debt) : 'Замовлення видано!'))
    await load()
    onChanged?.()
  }

  async function handOverOnDebt(order: ReadyOrder) {
    setCompleting(order.id)
    try {
      const approval = await approveHandover(order, remainingDue(order))
      if (approval) await issueApprovedDebt(order, approval)
    } catch (e) {
      const message = getErrorMessage(e, 'Помилка видачі замовлення')
      if (scope) setOrderError(message)
      else toast.error(message)
    } finally {
      setCompleting(null)
    }
  }

  function renderOrderActions(order: ReadyOrder, density: 'mobile' | 'desktop') {
    const actionsDisabled = locked || (loading && !embedded)
    const remaining = remainingDue(order)
    if (awaitingPaid.current.has(order.id)) {
      return <p role="status" className="text-sm text-amber-200">Оплату прийнято. Звіряємо замовлення з касою…</p>
    }
    const isCompleting = completing === order.id
    const isActive = !['completed', 'canceled', 'archived'].includes(order.status)
    const canDeposit = isActive && (remaining > 0 || isUnpricedOrder(order))
    const canFullPay = isActive && remaining > 0
    const canIssueAction = scope?.canIssue !== false && canIssueOrder(order)
    const canSplit = scope?.canIssue !== false && canIssuePart(order)
    const rounded = density === 'mobile' ? 'rounded-xl' : 'rounded-lg'
    const minHeight = density === 'mobile' ? { minHeight: 44 } : undefined

    if (!canDeposit && !canFullPay && !canIssueAction && !canSplit) {
      if (scope && allItemsReadyToIssue(order)) return null
      return <div className="text-xs text-gray-500 pt-1">Оплачено, чекає готовності</div>
    }

    return (
      <div className="grid grid-cols-2 gap-2">
        {canSplit && <button type="button" disabled={actionsDisabled} data-issue-part
          onClick={() => setPartial(order)}
          className={'col-span-2 rounded-lg py-2.5 text-sm font-semibold ' + (canIssueAction
            ? 'border border-emerald-500 text-emerald-200' : 'bg-emerald-700 text-white hover:bg-emerald-600')}>
          Видати частину
        </button>}
        {canDeposit && (
          <button
            disabled={actionsDisabled}
            onClick={() => openPayment(order, 'deposit')}
            style={minHeight}
            className={`py-2.5 text-sm ${rounded} bg-yellow-600 hover:bg-yellow-500 active:bg-yellow-700 text-white font-semibold transition-colors`}
          >
            Передоплата
          </button>
        )}
        {canFullPay && (
          <button
            disabled={actionsDisabled}
            onClick={() => openPayment(order, 'full', false)}
            style={minHeight}
            className={`py-2.5 text-sm ${rounded} bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-semibold transition-colors`}
          >
            Лише оплата
          </button>
        )}
        {canIssueAction && (
          <button
            onClick={() => {
              if (needsShelfPick(order) && !window.confirm('Замовлення ще не зібрано. Ви взяли всі позиції з полиці та перевірили кількість?')) return
              if (remaining > 0) openPayment(order, 'full', true)
              else void completeOrder(order)
            }}
            disabled={actionsDisabled}
            style={minHeight}
            className={`py-2.5 text-sm ${rounded} font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed bg-green-600 hover:bg-green-500 active:bg-green-700 text-white ${canDeposit || canFullPay ? '' : 'col-span-2'}`}
          >
            {isCompleting ? <Loader2 size={12} className="animate-spin mx-auto" /> : remaining>0 ? 'Оплата й видача' : 'Видати товар'}
          </button>
        )}
        {canIssueAction && remaining > 0 && order.customer?.id && posOrderApi.canHandOver() && (
          <button
            onClick={() => { void handOverOnDebt(order) }}
            disabled={actionsDisabled}
            data-order-hand-over-debt
            style={minHeight}
            title="Видати зараз; неоплачене стане боргом клієнта"
            className={`py-2.5 text-sm ${rounded} font-semibold transition-colors disabled:opacity-50 border border-red-500/60 text-red-200 hover:bg-red-900/40`}
          >
            Видати, решта в борг
          </button>
        )}
      </div>
    )
  }

  const paymentDialog = payOrder && <OrderPaymentDialog
    number={payOrder.order_number ?? payOrder.id.slice(0, 8)} name={payOrder.customer?.full_name || payOrder.customer?.phone || 'Без клієнта'}
    total={payableTotal(payOrder)} due={remainingDue(payOrder)} paid={Math.max(payOrder.total_paid || 0, payOrder.prepayment || 0)}
    breakdown={<OrderBreakdown order={payOrder} />} full={payAction === 'full'}
    amount={payAmount} amountCents={amountVal} unpriced={canAcceptOpenDraftDeposit}
    setAmount={value => { setPaymentError(''); setPayAmount(value) }}
    method={payMethod} setMethod={value => { setPaymentError(''); setPayMethod(value) }}
    account={payOrderCustomerId ? accountBalance ?? 0 : 0} bonus={payOrderCustomerId ? bonusBalance : 0}
    fiscalAvailable={!localOrderFiscalUnsupported} fiscal={fiscal} setFiscal={setFiscal}
    canIssue={scope?.canIssue !== false && payAction === 'full' && canIssueOrder(payOrder)}
    missingProducts={missingIssueProducts(payOrder)}
    issue={closeAfterPayment} setIssue={setCloseAfterPayment} shelf={!!needsShelfPick(payOrder)}
    error={invalidPayment || paymentError} invalid={!!invalidPayment} saving={paying} cancel={cancelPayment} submit={handleAddPayment}
  />

  const count = orders.length
  // Вбудований список не блимає під час фонового оновлення кожні 10 с.
  const spinner = loading && orders.length === 0

  const partialDialog = partial && <PartialIssueDialog order={partial} shiftId={shiftId ?? ''}
    close={onDismissShortcut ?? (() => { setPartial(null); void load() })}
    done={(message, rest) => {
      if (rest) scope?.onSplit?.(rest)
      window.dispatchEvent(new CustomEvent(ORDER_ISSUED, { detail: { id: partial.id } }))
      setPartial(null)
      toast.success(message)
      void load()
      onChanged?.()
    }} />

  if (scope && onDismissShortcut) {
    if (partialDialog || paymentDialog) return partialDialog || paymentDialog
    const warning = orderError || readError
    return <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
      <div role="dialog" aria-modal="true" aria-label="Оплата та видача" className="w-full max-w-md rounded-xl bg-white p-5 text-slate-900 shadow-xl">
        {warning ? <p role="alert" className="font-semibold text-red-800">{warning}</p>
          : <p role="status">{locked ? 'Завершуємо операцію…' : hasRead.current && !orders.length ? 'Замовлення вже закрито' : 'Звіряємо замовлення з касою…'}</p>}
        {!locked && <button type="button" onClick={onDismissShortcut} className="mt-3 rounded-lg border border-slate-300 px-4 py-2 font-semibold">До замовлення</button>}
      </div>
    </div>
  }
  if (scope) {
    const current = orders[0]
    const due = current ? remainingDue(current) : 0
    const paid = current ? Math.max(current.total_paid || 0, current.prepayment || 0) : 0
    return <div className="flex min-h-0 flex-1 flex-col text-white">
      {partialDialog}
      {paymentDialog}
      {current ? <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-700 pb-2">
          <div className="min-w-0 break-words">
            <b>№{current.order_number ?? current.id.slice(0, 8)} · {current.customer?.full_name || current.customer?.phone || 'Без клієнта'}</b>
            {current.customer?.full_name && <div className="text-sm text-gray-300">{current.customer.phone}</div>}
            {current.pickup_cell && <div className="text-sm text-blue-200">Комірка {current.pickup_cell}</div>}
          </div>
          <div className="text-sm">
            <div>Сума {formatMoney(payableTotal(current))}</div>
            <OrderBreakdown order={current} />
            <div className="text-emerald-300">Сплачено {formatMoney(paid)}</div>
          </div>
        </div>
        <div data-manager-items className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2">
          <OrderHandoverItems items={current.items} orderId={current.id} limit={current.items.length} />
        </div>
        <div className="shrink-0 border-t border-gray-700 pt-2">
          {orderError && <p role="alert" className="mb-2 max-h-[14dvh] overflow-auto rounded-lg bg-red-950 p-2 text-sm text-red-100">{orderError}</p>}
          <div className="mb-2 text-lg font-bold text-yellow-300">
            {isUnpricedOrder(current) ? 'Суму ще не визначено' : due > 0 ? 'За все замовлення до сплати ' + formatMoney(due) : 'Сплачено повністю'}
          </div>
          {renderOrderActions(current, 'mobile')}
          {scope.canIssue && !canIssueOrder(current) && allItemsReadyToIssue(current) && !locked &&
            !['lead','quoted'].includes(current.status) && !awaitingPaid.current.has(current.id) &&
            <div className="mt-2 flex justify-center"><HandOverOrderButton order={current} onDone={() => onChanged?.()} secondary /></div>}
        </div>
      </> : <p role="status" className="py-4 text-center text-gray-200">
        {spinner ? 'Перевіряємо замовлення…' : readError || 'Замовлення вже закрито'}
      </p>}
    </div>
  }

  const list = <CashierOrderList orders={orders} debtors={debtors} search={search}
    scannedId={scannedId} changeSearch={changeSearch} mobile={Boolean(mobileInline)}
    locked={locked} loading={loading} error={readError} close={closeList}
    openDebt={id => {
      closeList()
      setSearchParams(prev => {
        const next = new URLSearchParams(prev)
        next.set('customerMoney', id)
        next.set('customerMoneyTab', 'debt')
        return next
      }, { replace: true })
    }}
    details={order => <>
      <OrderHandoverItems items={order.items ?? []} orderId={order.id} compact />
      <CashierOrderSettlement order={order} shiftId={shiftId} locked={locked} loading={loading || staleOrders}
        reconciling={awaitingPaid.current.has(order.id)}
        fiscal={fiscal} setFiscal={setFiscal} fiscalAvailable={!localOrderFiscalUnsupported}
        breakdown={<OrderBreakdown order={order}/>} submit={settleAtTill}
        split={canIssuePart(order) ? () => setPartial(order) : undefined} />
    </>} />

  if (isMobileInline) {
    return (
      <div className={embedded ? 'flex flex-col text-white' : 'flex flex-col h-full min-h-0 bg-[#1A1A1A] text-white'}>
        {partialDialog}
        {!embedded ? list : <div className="pb-2">
          {spinner && (
            <div className="flex justify-center py-12">
              <Loader2 size={24} className="animate-spin text-gray-400" />
            </div>
          )}

          {!spinner && orders.length === 0 && (
            <div className="text-center py-12 text-gray-500 text-sm">
              {search.trim() ? 'Нічого не знайдено' : embedded ? 'У клієнта немає відкритих замовлень' : 'Немає активних замовлень'}
            </div>
          )}

          {!spinner && orders.map((order) => {
            const remaining = remainingDue(order)
            
            let statusLabel = order.status
            let statusColor = 'bg-gray-700 text-gray-300'
            if (order.status === 'ready') {
              statusLabel = needsShelfPick(order) ? 'Є на складі · ще не зібрано' : 'Готовий'
              statusColor = 'bg-green-900/60 text-green-300'
            } else if (order.status === 'lead') {
              statusLabel = 'Чернетка'
              statusColor = 'bg-yellow-950 text-yellow-300'
            } else if (order.status === 'in_progress') {
              statusLabel = 'В роботі'
              statusColor = 'bg-indigo-900/60 text-indigo-300'
            } else if (order.status === 'ordered') {
              statusLabel = 'Замовлено'
              statusColor = 'bg-purple-900/60 text-purple-300'
            } else if (order.status === 'arrived') {
              statusLabel = 'Приїхало'
              statusColor = 'bg-cyan-900/60 text-cyan-300'
            } else if (order.status === 'called' || order.status === 'no_answer') {
              statusLabel = order.status === 'called' ? 'Подзвонили' : 'Не відповів'
              statusColor = 'bg-orange-950 text-orange-300'
            } else if (order.status === 'quoted') {
              statusLabel = 'Пропозиція'
              statusColor = 'bg-amber-950 text-amber-300'
            } else if (order.status === 'new') {
              statusLabel = 'Новий'
              statusColor = 'bg-blue-900/60 text-blue-300'
            } else if (order.status === 'completed') {
              statusLabel = 'Виданий'
              statusColor = 'bg-gray-900 text-gray-500'
            }
            const missing = missingIssueProducts(order)
            if (missing) {
              statusLabel = 'Без картки товару · ' + missing + ' поз.'
              statusColor = 'bg-amber-950 text-amber-200'
            }
            
            return (
              <div
                key={order.id}
                className="px-4 py-4 border-b border-gray-800 hover:bg-[#252525] last:border-0"
              >
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-medium text-white">
                      <User size={13} className="text-gray-400" />
                      {order.customer?.full_name ?? order.customer?.phone ?? 'Без клієнта'}
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${statusColor}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-400 mt-1.5">
                      № {order.order_number ?? order.id.slice(0, 8)} &nbsp;·&nbsp; {formatMoney(order.total_amount)}<OrderBreakdown order={order} />
                      {remaining > 0 ? (
                        <span className="text-orange-400 ml-1">· залишок {formatMoney(remaining)}</span>
                      ) : (
                        <span className="text-green-400 ml-1">· Сплачено повністю</span>
                      )}
                    </div>
                    {order.pickup_cell && (
                      <div className="mt-1.5 inline-flex rounded-md bg-blue-900/50 px-2 py-1 text-[11px] font-semibold text-blue-200">
                        📍 Забрати з комірки: {order.pickup_cell}
                      </div>
                    )}
                  </div>
                </div>
                <OrderHandoverItems items={order.items ?? []} orderId={order.id} />
                {missing > 0 && <OrderProductWarning orderId={order.id} locked={locked}/>}
                {renderOrderActions(order, 'mobile')}
              </div>
            )
          })}
        </div>}

        {paymentDialog}
      </div>
    );
  }

  return (
    <div className="relative">
      {partialDialog}
      <button
        onClick={() => open ? closeList() : setOpen(true)}
        className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-bold
                   bg-yellow-500 hover:bg-yellow-400 text-black transition-colors"
      >
        <Package size={15} />
        <span className="whitespace-nowrap">Замовлення<span className="hidden xl:inline"> / передоплата</span></span>
        {count > 0 && (
          <span className="bg-black/20 text-black text-[10px] font-bold rounded-full
                           px-1.5 py-0.5 leading-none min-w-[18px] text-center"
            title={`Активних замовлень: ${count}${!open && count === 80 ? '+' : ''}`}>
            {count}{!open && count === 80 ? '+' : ''}
          </span>
        )}
        <ChevronDown size={13} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        // П. 17: промах повз вікно закривав його разом із набраною сумою. Закривають хрестик або Escape.
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3">
          <div className="h-[min(86dvh,820px)] w-full max-w-3xl">{list}</div>
        </div>
      )}

      {paymentDialog}
    </div>
  )
}
