import { parseCustomerMoney } from '@/features/customers/customerUi'
import { isDesktopAccessLocked } from '@/lib/desktopAccessState'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Package, X, ChevronDown, Loader2, User } from 'lucide-react'
import { posOrderApi } from '@/features/pos/posOrderApi'
import { usePOSStore } from '@/stores/posStore'
import { formatMoney } from '@/lib/utils'
import { toast } from '@/components/ui/Toast'
import { posCustomerMoneyApi } from './posCustomerMoneyApi'
import { canIssueOrderFromPos, isUnpricedOrder } from '@/features/orders/orderWorkflow'
import { desktopBridge } from '@/lib/desktopBridge'
import { createReadPoller } from '@/lib/readPoller'
import { OrderHandoverItems } from './OrderHandoverItems'
import { handOverConfirmText } from '@/features/orders/HandOverOrderButton'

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

interface ReadyOrder {
  id: string
  order_number?: number | null
  customer: { id: string; phone: string; full_name: string | null; card_barcode?: string | null; bonus_balance?: number | null } | null
  total_amount: number
  discount_amount?: number
  prepayment: number
  total_paid: number
  items: OrderItem[]
  created_at: string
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
export function ReadyOrdersPanel({ isMobileInline: mobileInline, onCloseMobile, embeddedCustomerId, onChanged }: {
  isMobileInline?: boolean; onCloseMobile?: () => void; embeddedCustomerId?: string; onChanged?: () => void
} = {}) {
  const embedded = Boolean(embeddedCustomerId)
  const isMobileInline = mobileInline || embedded
  const store = usePOSStore()
  const [searchParams, setSearchParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const [orders, setOrders] = useState<ReadyOrder[]>([])
  const [loading, setLoading] = useState(false)
  const loadGeneration = useRef(0)
  const [completing, setCompleting] = useState<string | null>(null)
  
  // Search & Payment states
  const [search, setSearch] = useState('')
  const [scan, setScan] = useState<{ id: string | null; serial: number } | null>(null)
  const lastScan = useRef(0)
  const notified = useRef(0)
  function changeSearch(text: string, scanCustomer?: string | null) {
    if (text === search && scanCustomer === undefined && !scan) return
    ++loadGeneration.current
    setOrders([])
    setSearch(text)
    setScan(scanCustomer === undefined ? null : { id: scanCustomer, serial: ++lastScan.current })
  }
  const [payOrder, setPayOrder] = useState<ReadyOrder | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payAction, setPayAction] = useState<PaymentAction>('deposit')
  const [closeAfterPayment, setCloseAfterPayment] = useState(false)
  const [payMethod, setPayMethod] = useState<'cash' | 'card' | 'transfer' | 'account' | 'bonus'>('cash')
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
  // Рахунок клієнта (передплата) — для оплати замовлення з балансу
  const [accountBalance, setAccountBalance] = useState<number | null>(null)
  const paymentAttemptRef = useRef<{ fingerprint: string; paymentId: string } | null>(null)
  const payOrderCustomerId = payOrder?.customer?.id
  // Рішення власника 20.11.2026: бонуси — гроші клієнта, ними можна оплатити замовлення повністю або частково.
  const bonusBalance = Math.max(0, Math.round(Number(payOrder?.customer?.bonus_balance ?? 0)))
  const selectedCustomerId = embeddedCustomerId ?? store.customer?.id ?? null

  useEffect(() => {
    paymentAttemptRef.current = null
  }, [payOrder?.id, payAmount, payAction, payMethod])

  useEffect(() => {
    try { localStorage.setItem('forsage_order_fiscal_enabled', String(fiscal)) } catch { /* localStorage недоступний */ }
  }, [fiscal])

  useEffect(() => {
    setAccountBalance(null)
    setPayMethod((current) => current === 'account' || current === 'bonus' ? 'cash' : current)
    if (!payOrderCustomerId) return

    let cancelled = false
    posCustomerMoneyApi.getDeposit(payOrderCustomerId, { silent: true, timeoutMs: READY_ORDER_READ_TIMEOUT_MS })
      .then((r) => { if (!cancelled) setAccountBalance(r.data?.balance ?? 0) })
      .catch(() => { if (!cancelled) setAccountBalance(0) })
    return () => { cancelled = true }
  }, [payOrder?.id, payOrderCustomerId])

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
  }, [open, isMobileInline, embedded, payOrder])

  // Скан штрих-коду замовлення (ORD-1043) на касі → відкриває список з діями
  useEffect(() => {
    if (embedded) return
    const handler = (event: Event) => {
      const num = (event as CustomEvent<{ number?: string }>).detail?.number
      if (!num || !/^\d+$/.test(num)) return
      if (payOrder) { toast.warning('Спочатку завершіть або скасуйте оплату'); return }
      changeSearch('ORD-' + num, null)
      setOpen(true)
    }
    window.addEventListener('forsage:pos-pay-order', handler)
    return () => window.removeEventListener('forsage:pos-pay-order', handler)
  }, [embedded, payOrder])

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
  }, [embedded, searchParams, setSearchParams])

  const load = useCallback(async () => {
    if (isDesktopAccessLocked() || document.visibilityState === 'hidden') return
    const generation = ++loadGeneration.current
    setLoading(true)
    try {
      const exact = /^ORD-?(\d+)$/i.exec(search.trim())?.[1]
      const { data } = await posOrderApi.listReady(
        search.trim()
          ? { search: exact && !desktopBridge() ? exact : search.trim(), customer_id: scan ? scan.id : selectedCustomerId, limit: 50 }
          : { activeStatuses: ACTIVE_ORDER_STATUSES, customer_id: selectedCustomerId, limit: 80 },
        { silent: true, timeoutMs: READY_ORDER_READ_TIMEOUT_MS },
      ) as { data: ReadyOrder[] }
      if (generation !== loadGeneration.current) return
      const active = (data ?? []).filter(order => !['completed', 'canceled', 'archived'].includes(order.status)
        && (!exact || String(order.order_number) === exact)
        && (!scan?.id || order.customer?.id === scan.id))
      setOrders(exact && active.length !== 1 ? [] : active)
      if (exact && scan && notified.current !== scan.serial) {
        notified.current = scan.serial
        if (active.length === 1) toast.success('Знайдено замовлення №' + exact)
        else toast.error(active.length ? 'Кілька замовлень з однаковим номером. Уточніть клієнта.' : 'Відкрите замовлення №' + exact + ' не знайдено')
      }
    } catch (e) {
      if (generation === loadGeneration.current && (open || isMobileInline || search.trim())) {
        toast.error(getErrorMessage(e, 'Не вдалося завантажити замовлення для видачі'))
      }
    } finally {
      if (generation === loadGeneration.current) setLoading(false)
    }
  }, [isMobileInline, open, search, selectedCustomerId, scan])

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

  function payableTotal(order: ReadyOrder) {
    return Math.max(0, Number(order.total_amount) - Number(order.discount_amount ?? 0))
  }

  function remainingDue(order: ReadyOrder) {
    return Math.max(0, payableTotal(order) - Math.max(Number(order.total_paid) || 0, Number(order.prepayment) || 0))
  }

  function openPayment(order: ReadyOrder, action: PaymentAction, issueAfterPayment = false) {
    const remaining = remainingDue(order)
    if (action === 'full' && remaining <= 0) {
      toast.success('Замовлення вже сплачено повністю — можна видавати')
      return
    }
    setPayMethod('cash')
    setPayOrder(order)
    setPayAction(action)
    setCloseAfterPayment(action === 'full' && issueAfterPayment && canIssueOrder(order))
    setPayAmount(action === 'full' ? (remaining / 100).toFixed(2) : '')
  }

  function closePaymentModal() {
    if (paymentInFlight.current) return
    setPayOrder(null)
    setPayAmount('')
    setCloseAfterPayment(false)
    setPayAction('deposit')
  }

  async function handleAddPayment() {
    if (!payOrder || paying || paymentInFlight.current) return
    const remaining = remainingDue(payOrder)
    const amountVal = payAction === 'full' ? remaining : (parseCustomerMoney(payAmount) ?? 0)
    if (!Number.isSafeInteger(amountVal) || amountVal <= 0) {
      toast.error(payAction === 'full' ? 'Замовлення вже сплачено' : 'Перевірте суму. Вкажіть не більше двох знаків після коми.')
      return
    }

    const canAcceptOpenDraftDeposit = isUnpricedOrder(payOrder)
    if (!canAcceptOpenDraftDeposit && amountVal > remaining) {
      toast.error('Сума перевищує залишок до сплати')
      return
    }
    if (payAction === 'full' && amountVal !== remaining) {
      toast.error('Для повної оплати потрібно закрити весь залишок')
      return
    }
    if (payMethod === 'bonus' && amountVal > bonusBalance) {
      toast.error(`У клієнта лише ${formatMoney(bonusBalance)} бонусів`)
      return
    }
    if (payMethod === 'account' && amountVal > (accountBalance ?? 0)) {
      toast.error(`На рахунку клієнта лише ${formatMoney(accountBalance ?? 0)}`)
      return
    }

    const orderToComplete = payOrder
    const shouldCompleteAfterPayment = payAction === 'full' && closeAfterPayment && canIssueOrder(orderToComplete)

    const paymentFingerprint = [
      payOrder.id, amountVal, payMethod, store.currentShift?.id ?? '', payAction, fiscal,
    ].join('|')
    if (paymentAttemptRef.current?.fingerprint !== paymentFingerprint) {
      paymentAttemptRef.current = { fingerprint: paymentFingerprint, paymentId: crypto.randomUUID() }
    }
    const paymentId = paymentAttemptRef.current.paymentId

    paymentInFlight.current = true
    setPaying(true)
    try {
      const payment = {
          amount: amountVal,
          payment_id: paymentId,
          method: payMethod,
          is_fiscal: payMethod === 'bonus' ? false : fiscal,
          shift_id: store.currentShift?.id || null,
          notes: payMethod === 'bonus'
            ? 'Оплата замовлення бонусами'
            : payMethod === 'account'
            ? 'Оплата замовлення з рахунку клієнта'
            : payAction === 'full'
              ? 'Касова повна оплата замовлення'
              : (canAcceptOpenDraftDeposit ? 'Касова передоплата чернетки' : 'Касова передоплата замовлення'),
        }
      const paymentOptions = { silent: true, timeoutMs: READY_ORDER_WRITE_TIMEOUT_MS }
      try {
        await posOrderApi.addPayment(payOrder.id, payment, paymentOptions)
      } catch (error) {
        // 22.11.2026 (етап 6): такий самий платіж щойно внесли (можливо, на іншому ПК) — питаємо, а не записуємо вдруге.
        const message = getErrorMessage(error, '')
        if (!isPaymentRepeatWarning(message) || !window.confirm(message + '\n\nВнести ще один такий самий платіж?')) throw error
        await posOrderApi.addPayment(payOrder.id, { ...payment, confirm_repeat: true }, paymentOptions)
      }

      paymentAttemptRef.current = null
      paymentInFlight.current = false
      closePaymentModal()

      if (shouldCompleteAfterPayment) {
        const issued = await completeOrder(
          { ...orderToComplete, total_paid: (orderToComplete.total_paid ?? 0) + amountVal },
          { skipPaymentCheck: true, quietSuccess: true, method: payMethod === 'card' ? 'card' : 'cash' },
        )
        if (issued) toast.success('Оплату внесено, замовлення видано!')
        else toast.error('Оплату збережено, але замовлення НЕ видано. Усуньте причину та повторіть лише видачу.')
      } else {
        toast.success(payAction === 'full' ? 'Повну оплату внесено!' : (payMethod === 'bonus' ? 'Оплачено бонусами!' : payMethod === 'account' ? 'Списано з рахунку клієнта!' : 'Передоплату внесено!'))
        await load()
        onChanged?.()
      }
    } catch (e) {
      toast.error(getErrorMessage(e, 'Помилка внесення оплати'))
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
      await posOrderApi.complete(
        order.id,
        {
          payment_method: options.method ?? 'cash',
          cash_amount: 0,
          card_amount: 0,
          is_fiscal: fiscal,
          shift_id: store.currentShift?.id || null,
        },
        { silent: true, timeoutMs: READY_ORDER_WRITE_TIMEOUT_MS },
      )
      if (!options.quietSuccess) toast.success('Замовлення видано!')
      await load()
      onChanged?.()
      return true
    } catch (e) {
      toast.error(getErrorMessage(e, 'Помилка видачі замовлення'))
      return false
    } finally {
      setCompleting(null)
    }
  }

  /** 25.11.2026 (рішення власника): видати без повної оплати — неоплачене одразу борг клієнта. */
  async function handOverOnDebt(order: ReadyOrder) {
    const remaining = remainingDue(order)
    if (!order.customer?.id) { toast.error('Неоплачене замовлення видається в борг лише клієнту'); return }
    const checkPick = needsShelfPick(order) ? 'Збірку не підтверджено. Перевірте товар і кількість перед видачею.\n\n' : ''
    if (!window.confirm(checkPick + handOverConfirmText({ number: '№' + (order.order_number ?? order.id.slice(0, 8)), customer: order.customer.full_name ?? order.customer.phone, remaining }))) return
    setCompleting(order.id)
    try {
      const result = await posOrderApi.handOver(order.id)
      const debt = Number(result?.data?.debt_amount ?? 0)
      toast.success(debt > 0 ? `Замовлення видано. Борг клієнта: +${formatMoney(debt)}` : 'Замовлення видано!')
      await load()
      onChanged?.()
    } catch (e) {
      toast.error(getErrorMessage(e, 'Помилка видачі замовлення'))
    } finally {
      setCompleting(null)
    }
  }

  function renderOrderActions(order: ReadyOrder, density: 'mobile' | 'desktop') {
    const remaining = remainingDue(order)
    const isCompleting = completing === order.id
    const refreshing = loading && !embedded
    const isActive = !['completed', 'canceled', 'archived'].includes(order.status)
    const canDeposit = isActive && (remaining > 0 || isUnpricedOrder(order))
    const canFullPay = isActive && remaining > 0
    const canIssueAction = canIssueOrder(order)
    const rounded = density === 'mobile' ? 'rounded-xl' : 'rounded-lg'
    const minHeight = density === 'mobile' ? { minHeight: 44 } : undefined

    if (!canDeposit && !canFullPay && !canIssueAction) {
      return <div className="text-xs text-gray-500 pt-1">Оплачено, чекає готовності</div>
    }

    return (
      <div className="grid grid-cols-2 gap-2">
        {canDeposit && (
          <button
            onClick={() => openPayment(order, 'deposit')}
            disabled={refreshing}
            style={minHeight}
            className={`py-2.5 text-sm ${rounded} bg-yellow-600 hover:bg-yellow-500 active:bg-yellow-700 text-white font-semibold transition-colors`}
          >
            Передоплата
          </button>
        )}
        {canFullPay && (
          <button
            onClick={() => openPayment(order, 'full', false)}
            disabled={refreshing}
            style={minHeight}
            className={`py-2.5 text-sm ${rounded} bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-semibold transition-colors`}
          >
            Повна оплата
          </button>
        )}
        {canIssueAction && (
          <button
            onClick={() => {
              if (needsShelfPick(order) && !window.confirm('Замовлення ще не зібрано. Ви взяли всі позиції з полиці та перевірили кількість?')) return
              if (remaining > 0) openPayment(order, 'full', true)
              else void completeOrder(order)
            }}
            disabled={isCompleting || refreshing}
            style={minHeight}
            className={`py-2.5 text-sm ${rounded} font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed bg-green-600 hover:bg-green-500 active:bg-green-700 text-white ${canDeposit || canFullPay ? '' : 'col-span-2'}`}
          >
            {isCompleting ? <Loader2 size={12} className="animate-spin mx-auto" /> : 'Видати товар'}
          </button>
        )}
        {canIssueAction && remaining > 0 && order.customer?.id && posOrderApi.canHandOver() && (
          <button
            onClick={() => { void handOverOnDebt(order) }}
            disabled={isCompleting || refreshing}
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

  const count = orders.length
  // Заміна рядків індикатором кожні 10 с скидала прокрутку на початок.
  const spinner = loading && orders.length === 0

  if (isMobileInline) {
    return (
      <div className={embedded ? 'flex flex-col text-white' : 'flex flex-col h-full bg-[#1A1A1A] text-white'}>
        {!embedded && <>
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-gray-800 shrink-0 bg-[#0D0D0D]">
          <span className="text-base font-bold tracking-wide">Замовлення / передоплата</span>
          {onCloseMobile && (
            <button onClick={onCloseMobile} aria-label="Закрити видачу" className="text-gray-400 hover:text-white p-1">
              <X size={20} />
            </button>
          )}
        </div>
        
        <div className="px-4 py-3 border-b border-gray-850 shrink-0 bg-[#151515]">
          <input
            type="text"
            value={search}
            onChange={(e) => changeSearch(e.target.value)}
            placeholder="№ замовлення, телефон, клієнт або штрихкод картки..."
            className="w-full bg-[#2C2C2C] text-white placeholder-gray-500 text-sm rounded-xl px-4 py-2.5 
                       border border-gray-700 focus:outline-none focus:border-yellow-400"
          />
        </div>
        </>}

        <div className={embedded ? 'pb-2' : 'flex-1 overflow-y-auto pb-4'}>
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

          {orders.map((order) => {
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
                {renderOrderActions(order, 'mobile')}
              </div>
            )
          })}
        </div>

        {/* Модалка оплати замовлення */}
        {payOrder && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100] p-4">
            <div className="bg-gray-800 border border-gray-700 rounded-2xl p-5 w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain shadow-2xl">
              <h3 className="text-white font-semibold text-sm mb-4">{payAction === 'full' ? 'Повна оплата замовлення' : 'Передоплата замовлення'} №{payOrder.order_number ?? payOrder.id.slice(0, 8)}</h3>
              
              <div className="text-xs text-gray-400 mb-4 space-y-1">
                <div>Клієнт: {payOrder.customer?.full_name ?? payOrder.customer?.phone}</div>
                <OrderBreakdown order={payOrder} />
                <div>До сплати за замовлення: {formatMoney(payableTotal(payOrder))}</div>
                <div>Вже сплачено: {formatMoney(Math.max(payOrder.total_paid || 0, payOrder.prepayment || 0))}</div>
                <div className="text-white font-medium">Залишок до сплати: {formatMoney(remainingDue(payOrder))}</div>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs text-gray-400 mb-1">{payAction === 'full' ? 'Повна оплата (₴)' : 'Сума передоплати (₴)'}</label>
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    readOnly={payAction === 'full'}
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full bg-gray-900 border border-gray-700 text-white text-lg font-semibold rounded-xl px-3 py-3
                               focus:outline-none focus:border-yellow-500"
                  />
                </div>

                <div>
                  <label className="block text-xs text-gray-400 mb-1">Спосіб оплати</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPayMethod('cash')}
                      className={`flex-1 py-3 text-sm font-semibold rounded-xl border transition-colors ${
                        payMethod === 'cash'
                          ? 'bg-yellow-600 text-white border-yellow-500'
                          : 'bg-gray-900 text-gray-400 border-gray-700 hover:bg-gray-750'
                      }`}
                    >
                      Готівка
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('card')}
                      className={`flex-1 py-3 text-sm font-semibold rounded-xl border transition-colors ${
                        payMethod === 'card'
                          ? 'bg-yellow-600 text-white border-yellow-500'
                          : 'bg-gray-900 text-gray-400 border-gray-700 hover:bg-gray-750'
                      }`}
                    >
                      Термінал
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('transfer')}
                      className={`py-3 text-sm font-semibold rounded-xl border transition-colors ${
                        payMethod === 'transfer'
                          ? 'bg-yellow-600 text-white border-yellow-500'
                          : 'bg-gray-900 text-gray-400 border-gray-700 hover:bg-gray-750'
                      }`}
                    >
                      Переказ
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('account')}
                      disabled={!payOrder.customer?.id || (accountBalance ?? 0) <= 0}
                      className={`py-3 text-sm font-semibold rounded-xl border transition-colors disabled:opacity-40 ${
                        payMethod === 'account'
                          ? 'bg-emerald-600 text-white border-emerald-500'
                          : 'bg-gray-900 text-emerald-300 border-gray-700 hover:bg-gray-750'
                      }`}
                    >
                      З рахунку {accountBalance != null ? `(${formatMoney(accountBalance)})` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayMethod('bonus')}
                      disabled={!payOrder.customer?.id || bonusBalance <= 0}
                      className={`py-3 text-sm font-semibold rounded-xl border transition-colors disabled:opacity-40 ${
                        payMethod === 'bonus'
                          ? 'bg-purple-600 text-white border-purple-500'
                          : 'bg-gray-900 text-purple-300 border-gray-700 hover:bg-gray-750'
                      }`}
                    >
                      Бонуси ({formatMoney(bonusBalance)})
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-amber-700/60 bg-amber-950/30 px-3 py-3 text-xs leading-relaxed text-amber-100">
                  {localOrderFiscalUnsupported ? 'Цей канал оплати замовлень не створює фіскальний чек. Оплата записується в локальну касу без ПРРО.' : 'Фіскальний режим для цієї оплати.'}
                </div>
                <label className="flex items-center gap-3 rounded-lg border border-amber-700/60 bg-amber-950/30 px-3 py-3 text-xs text-amber-100">
                  <input type="checkbox" disabled={localOrderFiscalUnsupported} checked={fiscal} onChange={(e) => setFiscal(e.target.checked)} className="h-4 w-4 accent-yellow-500" />
                  Фіскальний чек (ПРРО)
                </label>
                {payAction === 'full' && canIssueOrder(payOrder) && (
                  <label className="flex items-center gap-3 rounded-xl border border-green-800/60 bg-green-950/30 px-3 py-3 text-sm text-green-100">
                    <input type="checkbox" checked={closeAfterPayment} onChange={(e) => setCloseAfterPayment(e.target.checked)}
                      className="h-4 w-4 accent-green-500" />
                    {needsShelfPick(payOrder) ? 'Взято з полиці, кількість перевірено — видати після оплати' : 'Оплатити і одразу видати товар'}
                  </label>
                )}

                <div className="sticky -bottom-5 flex gap-2 py-2 bg-gray-800 z-10">
                  <button
                    type="button"
                    onClick={closePaymentModal}
                    className="flex-1 py-3 text-sm rounded-xl bg-gray-700 hover:bg-gray-600 text-gray-300 font-semibold"
                  >
                    Скасувати
                  </button>
                  <button
                    type="button"
                    onClick={handleAddPayment}
                    disabled={paying}
                    className="flex-1 py-3 text-sm rounded-xl bg-green-600 hover:bg-green-500 text-white font-semibold
                               disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
                  >
                    {paying ? <Loader2 size={12} className="animate-spin" /> : payAction === 'full' ? (closeAfterPayment ? 'Оплатити і видати товар' : 'Прийняти оплату') : 'Внести передоплату'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      <button
        onClick={() => { setOpen((v) => !v); if (!open) load() }}
        className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-bold
                   bg-yellow-500 hover:bg-yellow-400 text-black transition-colors"
      >
        <Package size={15} />
        <span>Замовлення / передоплата</span>
        {count > 0 && (
          <span className="bg-black/20 text-black text-[10px] font-bold rounded-full
                           px-1.5 py-0.5 leading-none min-w-[18px] text-center">
            {count}
          </span>
        )}
        <ChevronDown size={13} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1 w-[380px] max-w-[calc(100vw-1.5rem)] bg-gray-800 border border-gray-700
                        rounded-xl shadow-2xl z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-700">
            <span className="text-sm font-semibold text-white">Замовлення / передоплата</span>
            <button onClick={() => setOpen(false)} aria-label="Закрити видачу" className="text-gray-400 hover:text-white">
              <X size={15} />
            </button>
          </div>
          
          <div className="px-4 py-2 border-b border-gray-700">
            <input
              type="text"
              value={search}
              onChange={(e) => changeSearch(e.target.value)}
              placeholder="№ замовлення, телефон, клієнт або штрихкод картки..."
              className="w-full bg-gray-900 text-white placeholder-gray-500 text-xs rounded-lg px-3 py-1.5 
                         border border-gray-700 focus:outline-none focus:border-yellow-500"
            />
          </div>

          <div className="max-h-[420px] overflow-y-auto">
            {spinner && (
              <div className="flex justify-center py-8">
                <Loader2 size={20} className="animate-spin text-gray-400" />
              </div>
            )}

            {!loading && orders.length === 0 && (
              <div className="text-center py-8 text-gray-500 text-sm">
                {search.trim() ? 'Нічого не знайдено' : 'Немає активних замовлень'}
              </div>
            )}

            {orders.map((order) => {
              const remaining = remainingDue(order)
              
              // Helper to style status label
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
              
              return (
                <div
                  key={order.id}
                  className="px-4 py-3 border-b border-gray-700 hover:bg-gray-750 last:border-0"
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-medium text-white">
                        <User size={13} className="text-gray-400" />
                        {order.customer?.full_name ?? order.customer?.phone ?? 'Без клієнта'}
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${statusColor}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-1">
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
                {renderOrderActions(order, 'desktop')}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Модалка оплати замовлення */}
      {payOrder && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100] p-4">
          <div className="bg-gray-800 border border-gray-700 rounded-xl p-5 w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain shadow-2xl">
            <h3 className="text-white font-semibold text-sm mb-4">{payAction === 'full' ? 'Повна оплата замовлення' : 'Передоплата замовлення'} №{payOrder.order_number ?? payOrder.id.slice(0, 8)}</h3>
            
            <div className="text-xs text-gray-400 mb-4 space-y-1">
              <div>Клієнт: {payOrder.customer?.full_name ?? payOrder.customer?.phone}</div>
              <OrderBreakdown order={payOrder} />
                <div>До сплати за замовлення: {formatMoney(payableTotal(payOrder))}</div>
              <div>Вже сплачено: {formatMoney(Math.max(payOrder.total_paid || 0, payOrder.prepayment || 0))}</div>
              <div className="text-white font-medium">Залишок до сплати: {formatMoney(remainingDue(payOrder))}</div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs text-gray-400 mb-1">{payAction === 'full' ? 'Повна оплата (₴)' : 'Сума передоплати (₴)'}</label>
                <input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  readOnly={payAction === 'full'}
                    value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full bg-gray-900 border border-gray-700 text-white text-lg font-semibold rounded-lg px-3 py-3
                             focus:outline-none focus:border-yellow-500"
                />
              </div>

              <div>
                <label className="block text-xs text-gray-400 mb-1">Спосіб оплати</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPayMethod('cash')}
                    className={`flex-1 py-3 text-sm font-semibold rounded-lg border transition-colors ${
                      payMethod === 'cash'
                        ? 'bg-yellow-600 text-white border-yellow-500'
                        : 'bg-gray-900 text-gray-400 border-gray-700 hover:bg-gray-750'
                    }`}
                  >
                    Готівка
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayMethod('card')}
                    className={`flex-1 py-3 text-sm font-semibold rounded-lg border transition-colors ${
                      payMethod === 'card'
                        ? 'bg-yellow-600 text-white border-yellow-500'
                        : 'bg-gray-900 text-gray-400 border-gray-700 hover:bg-gray-750'
                    }`}
                  >
                    Термінал
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayMethod('transfer')}
                    className={`py-3 text-sm font-semibold rounded-lg border transition-colors ${
                      payMethod === 'transfer'
                        ? 'bg-yellow-600 text-white border-yellow-500'
                        : 'bg-gray-900 text-gray-400 border-gray-700 hover:bg-gray-750'
                    }`}
                  >
                    Переказ
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayMethod('account')}
                    disabled={!payOrder.customer?.id || (accountBalance ?? 0) <= 0}
                    className={`py-3 text-sm font-semibold rounded-lg border transition-colors disabled:opacity-40 ${
                      payMethod === 'account'
                        ? 'bg-emerald-600 text-white border-emerald-500'
                        : 'bg-gray-900 text-emerald-300 border-gray-700 hover:bg-gray-750'
                    }`}
                  >
                    З рахунку {accountBalance != null ? `(${formatMoney(accountBalance)})` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayMethod('bonus')}
                    disabled={!payOrder.customer?.id || bonusBalance <= 0}
                    className={`py-3 text-sm font-semibold rounded-lg border transition-colors disabled:opacity-40 ${
                      payMethod === 'bonus'
                        ? 'bg-purple-600 text-white border-purple-500'
                        : 'bg-gray-900 text-purple-300 border-gray-700 hover:bg-gray-750'
                    }`}
                  >
                    Бонуси ({formatMoney(bonusBalance)})
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 px-3 py-3 text-xs leading-relaxed text-amber-100">
                {localOrderFiscalUnsupported ? 'Цей канал оплати замовлень не створює фіскальний чек. Оплата записується в локальну касу без ПРРО.' : 'Фіскальний режим для цієї оплати.'}
              </div>
                <label className="flex items-center gap-3 rounded-lg border border-amber-700/60 bg-amber-950/30 px-3 py-3 text-xs text-amber-100">
                  <input type="checkbox" disabled={localOrderFiscalUnsupported} checked={fiscal} onChange={(e) => setFiscal(e.target.checked)} className="h-4 w-4 accent-yellow-500" />
                  Фіскальний чек (ПРРО)
                </label>
                {payAction === 'full' && canIssueOrder(payOrder) && (
                  <label className="flex items-center gap-3 rounded-lg border border-green-800/60 bg-green-950/30 px-3 py-3 text-sm text-green-100">
                    <input type="checkbox" checked={closeAfterPayment} onChange={(e) => setCloseAfterPayment(e.target.checked)}
                      className="h-4 w-4 accent-green-500" />
                    {needsShelfPick(payOrder) ? 'Взято з полиці, кількість перевірено — видати після оплати' : 'Оплатити і одразу видати товар'}
                  </label>
                )}

                <div className="sticky -bottom-5 flex gap-2 py-2 bg-gray-800 z-10">
                <button
                  type="button"
                  onClick={closePaymentModal}
                  className="flex-1 py-3 text-sm rounded-lg bg-gray-700 hover:bg-gray-600 text-gray-300 font-semibold"
                >
                  Скасувати
                </button>
                <button
                  type="button"
                  onClick={handleAddPayment}
                  disabled={paying}
                  className="flex-1 py-3 text-sm rounded-lg bg-green-600 hover:bg-green-500 text-white font-semibold
                             disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
                >
                  {paying ? <Loader2 size={12} className="animate-spin" /> : payAction === 'full' ? (closeAfterPayment ? 'Оплатити і видати' : 'Прийняти оплату') : 'Внести передоплату'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
