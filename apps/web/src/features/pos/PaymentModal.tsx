import { useState, useEffect, useRef } from 'react'
import { Banknote, CreditCard, BookOpen, Star, SplitSquareHorizontal, Smartphone, Receipt, Loader2 } from 'lucide-react'
import { usePOSStore } from '@/stores/posStore'
import { api } from '@/lib/api'
import { adminApi } from '@/features/admin/adminApi'
import { customerApi } from '@/features/customers/customerApi'
import { formatMoney } from '@/lib/utils'
import { desktopBridge } from '@/lib/desktopBridge'
import { useDialogEscape } from '@/hooks/useDialogEscape'
import { canUseIntegratedTerminal, runPaymentConfirmation } from './paymentContract'
import { posCustomerMoneyApi } from './posCustomerMoneyApi'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import { toast } from '@/components/ui/Toast'

/**
 * 25.11.2026 (власник: «покупка і борг однією оплатою»): касир ставить галочку «Також закрити борг» —
 * клієнт платить один раз, а каса проводить ДВІ окремі операції: продаж (як завжди) і оплату боргу
 * (той самий запис, що у вікні «Розрахунки клієнта»), щоб звіти й зміна сходились.
 * Лише на касі, лише готівкою, терміналом чи переказом, і лише на весь борг.
 */
export function debtPaymentMethod(method: string): 'cash' | 'card' | 'transfer' | null {
  return method === 'cash' || method === 'card' || method === 'transfer' ? method : null
}

interface SplitAmounts {
  cash_amount: number
  card_amount: number
}

interface Props {
  open: boolean
  offline?: boolean
  onClose: () => void
  onConfirm: (method: 'cash' | 'card' | 'debt' | 'mixed' | 'transfer', cashReceived?: number, bonusRedeemed?: number, split?: SplitAmounts, isFiscal?: boolean, terminalAuthCode?: string, printAfterPayment?: boolean, debtApproval?: import('./orderDebtApproval').DebtApproval) => Promise<boolean>
}

type Method = 'cash' | 'card' | 'debt' | 'mixed' | 'transfer'

type BonusAvailability =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'ready'; customerId: string; goodsTotal: number; balance: number; maximum: number }

function validBonusAmount(value: unknown): number {
  const amount = Number(value)
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Некоректний бонусний баланс')
  return amount
}

const FISCAL_KEY = 'forsage_pos_fiscal_enabled'

const METHODS: { id: Method; label: string; icon: React.ReactNode; color: string; requireCustomer?: boolean }[] = [
  { id: 'cash',     label: 'Готівка',         icon: <Banknote size={20} />,                 color: 'bg-green-500 hover:bg-green-400' },
  { id: 'card',     label: 'Термінал',        icon: <CreditCard size={20} />,               color: 'bg-blue-500 hover:bg-blue-400' },
  { id: 'transfer', label: 'Переказ на карту', icon: <Smartphone size={20} />,              color: 'bg-cyan-500 hover:bg-cyan-400' },
  { id: 'debt',     label: 'Борг',            icon: <BookOpen size={20} />,                 color: 'bg-red-500 hover:bg-red-400', requireCustomer: true },
  { id: 'mixed',    label: 'Змішана оплата',  icon: <SplitSquareHorizontal size={20} />,    color: 'bg-purple-500 hover:bg-purple-400' },
]

export function PaymentModal({ open, offline = false, onClose, onConfirm }: Props) {
  const store             = usePOSStore()
  const [method, setMethod]         = useState<Method>('cash')
  const [cashInput, setCash]        = useState('')
  const [loading, setLoading]       = useState(false)
  const [terminalReview, setTerminalReview] = useState<{ amount: number; key: string; bankConfirmed?: boolean } | null>(null)
  const confirmTerminalButton = useRef<HTMLButtonElement>(null)
  const [terminalAuthCode, setTerminalAuthCode] = useState('')
  const [terminalIntegrated, setTerminalIntegrated] = useState(false)
  const [bonusInput, setBonusInput]       = useState('')
  const [bonusAvailability, setBonusAvailability] = useState<BonusAvailability>({ status: 'idle' })
  const [bonusRetry, setBonusRetry] = useState(0)
  const [fiscal, setFiscal] = useState(() => localStorage.getItem(FISCAL_KEY) === 'true')
  const [cashalotEnabled, setCashalotEnabled] = useState<boolean | null>(null)
  const [splitCash, setSplitCash] = useState('')
  const [printAfterPayment, setPrintAfterPayment] = useState(false)
  const [debtLimit, setDebtLimit] = useState<number | 'error' | null>(null)
  // Борг клієнта, прочитаний із бази каси при відкритті (у чеку він міг застаріти).
  const [customerDebt, setCustomerDebt] = useState<{ customerId: string; amount: number | null } | null>(null)
  const [payDebtToo, setPayDebtToo] = useState(false)
  const submittingRef = useRef(false)

  function cancelTerminal() {
    if (submittingRef.current) return
    if (terminalReview?.bankConfirmed && !window.confirm('Оплату на терміналі підтверджено. Запис чека не підтверджено. Збережіть квитанцію та звірте журнал чеків. Повернутися до вибору оплати?')) return
    setTerminalReview(null)
    setTerminalAuthCode('')
    setPrintAfterPayment(false)
  }
  function requestClose() {
    if (!submittingRef.current) onClose()
  }
  useDialogEscape(open, () => {
    if (terminalReview) cancelTerminal()
    else requestClose()
  }, { disabled: loading })

  // Кожен новий чек починаємо з готівки. Вибір термінала або іншого способу
  // стосується лише поточної оплати й не переноситься на наступного клієнта.
  useEffect(() => {
    if (!open) return
    setMethod('cash')
    setCash('')
    setBonusInput('')
    setSplitCash('')
    setTerminalReview(null)
    setTerminalAuthCode('')
    setPrintAfterPayment(false)
    setPayDebtToo(false)
  }, [open])

  useEffect(() => {
    setCustomerDebt(null)
    setPayDebtToo(false)
    const customerId = store.customer?.id
    if (!open || !customerId || offline) return
    let cancelled = false
    customerApi.get(customerId).then((res) => {
      if (cancelled) return
      const raw = res.data.debt_balance
      const amount = Number(raw)
      if (res.data.id !== customerId || raw == null || !Number.isSafeInteger(amount) || amount < 0) throw Error('Некоректний борг')
      setCustomerDebt({ customerId, amount })
    }).catch(() => { if (!cancelled) setCustomerDebt({ customerId, amount: null }) })
    return () => { cancelled = true }
  }, [open, offline, store.customer?.id])

  useEffect(() => {
    if (!open) return
    const desktop = desktopBridge()
    if (!desktop?.fiscal) {
      setCashalotEnabled(null)
      return
    }
    let cancelled = false
    setCashalotEnabled(null)
    desktop.fiscal.getConfig()
      .then((config) => {
        if (!cancelled) setCashalotEnabled(config.enabled === true && Boolean(config.fiscalNumberRRO?.trim()))
      })
      .catch(() => {
        if (!cancelled) setCashalotEnabled(false)
      })
    return () => { cancelled = true }
  }, [open])
  // Правило фіскалізації: термінал (картка або карткова частина змішаної
  // оплати) — фіскалізується ЗАВЖДИ, за законом. Готівка/переказ — за
  // перемикачем «Фіскальний чек» (запам'ятовується). Сам перемикач при
  // цьому НЕ перемикається карткою — щоб вибір касира для готівки не збивався.

  useEffect(() => {
    if (!open || !offline) return
    if (!['cash', 'transfer'].includes(method)) setMethod('cash')
    setBonusInput('')
  }, [open, offline, method])

  // Налаштування термінала й бонусний баланс у desktop читаємо з SQLite.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setDebtLimit(null)
    adminApi.getSettings()
      .then((res) => {
        if (cancelled) return
        const d = res.data
        // У desktop поки немає драйвера банківського термінала. Навіть якщо
        // серверне налаштування увімкнене, касир має вручну підтвердити успішну
        // оплату й за потреби ввести код авторизації.
        setTerminalIntegrated(canUseIntegratedTerminal(
          Boolean(desktopBridge()), !!d.bank_terminal_enabled, d.terminal_provider,
        ))
        const limit = Number(d.default_debt_limit_kopecks ?? 0)
        setDebtLimit(Number.isSafeInteger(limit) && limit >= 0 ? limit : 'error')
      })
      .catch(() => { if (!cancelled) { setTerminalIntegrated(false); setDebtLimit('error') } })
    return () => { cancelled = true }
  }, [open])

  useEffect(() => {
    setBonusInput('')
    if (!open || !store.customer || offline) {
      setBonusAvailability({ status: 'idle' })
      return
    }

    let cancelled = false
    const customerId = store.customer.id
    const goodsTotal = Math.max(0, store.total - store.totalCoreDeposit)
    setBonusAvailability({ status: 'loading' })
    const apply = (balanceValue: unknown, maximumValue: unknown) => {
      if (cancelled) return
      const balance = validBonusAmount(balanceValue)
      const maximum = Math.min(validBonusAmount(maximumValue), balance, goodsTotal)
      setBonusAvailability({ status: 'ready', customerId, goodsTotal, balance, maximum })
    }
    const failed = () => { if (!cancelled) setBonusAvailability({ status: 'error' }) }
    if (desktopBridge()) {
      customerApi.get(customerId).then((res) => {
        if (cancelled) return
        const balance = validBonusAmount(res.data.bonus_balance ?? 0)
        // Рішення власника 20.11.2026: бонусами можна оплатити весь товар.
        const maxRedeem = Math.min(balance, goodsTotal)
        apply(balance, maxRedeem)
      }).catch(failed)
      return () => { cancelled = true }
    }
    api.get<{ data: { balance: number; max_redeem: number } }>(
      '/api/v1/loyalty/customer/' + customerId + '/max-redeem?total=' + goodsTotal
    ).then((res) => {
      apply(res.data.balance, res.data.max_redeem)
    }).catch(failed)
    return () => { cancelled = true }
  }, [open, offline, store.customer?.id, store.total, store.totalCoreDeposit, bonusRetry])
  const bonusReady = open && !offline && bonusAvailability.status === 'ready'
    && bonusAvailability.customerId === store.customer?.id
    && bonusAvailability.goodsTotal === Math.max(0, store.total - store.totalCoreDeposit)
  const bonusBalance = bonusReady && bonusAvailability.status === 'ready' ? bonusAvailability.balance : 0
  const maxBonus = bonusReady && bonusAvailability.status === 'ready' ? bonusAvailability.maximum : 0
  // Обчислення сум (потрібні і для діалогу термінала, і для основного UI)
  // Рішення власника 21.11.2026: бонуси — гроші клієнта, ними можна оплатити товар повністю
  // (межа закупівельної ціни стосується лише знижок).
  const bonusCap = Math.min(bonusBalance, maxBonus)
  const bonusValue = bonusInput.trim() ? parseMoneyInput(bonusInput) : 0
  const _bonusRedeemed = Math.min(
    bonusValue ?? 0,
    bonusCap, Math.max(0, store.total - store.totalCoreDeposit),
  )
  const _toPay = Math.max(0, store.total - _bonusRedeemed)
  const currentDebt = customerDebt?.customerId === store.customer?.id ? customerDebt?.amount : undefined
  const debtToClose = !desktopBridge()?.pos?.payDebt ? 0 : currentDebt ?? 0
  const canCloseDebt = debtToClose > 0 && debtPaymentMethod(method) !== null && !offline
  // Скільки грошей бере касир понад чек: весь борг, якщо стоїть галочка.
  const debtExtra = canCloseDebt && payDebtToo ? debtToClose : 0

  if (!open) return null



  const bonusRedeemed = _bonusRedeemed
  const toPay        = Math.max(0, store.total - bonusRedeemed)
  const cashValue = cashInput.trim() ? parseMoneyInput(cashInput) : 0
  const cashReceived = cashValue ?? 0
  const collect      = toPay + debtExtra
  const change       = Math.max(0, cashReceived - collect)
  const cashValid    = method !== 'cash' || cashReceived >= collect
  const debtVerified = typeof currentDebt === 'number' && typeof debtLimit === 'number'
  const debtOk       = method !== 'debt' || (!offline && !!store.customer && debtVerified)
  // Налаштування «Ліміт боргу»: 0 означає, що ліміт не задано. Продаж не
  // блокуємо — касир бачить попередження й підтверджує.
  const debtAfterSale = (currentDebt ?? 0) + toPay
  const debtOverLimit = method === 'debt' && debtVerified && debtLimit > 0 && debtAfterSale > debtLimit

  const splitValue = splitCash.trim() ? parseMoneyInput(splitCash) : 0
  const invalidInput = bonusValue === null || (method === 'cash' && cashValue === null) || (method === 'mixed' && splitValue === null)
  const splitCashKopecks = splitValue ?? 0
  const splitCardKopecks = Math.max(0, toPay - splitCashKopecks)
  const splitValid       = method !== 'mixed' || (splitCashKopecks > 0 && splitCashKopecks < toPay)

  // Термінальна частина є → фіскалізація примусова (100% ПРРО)
  const fiscalForced = cashalotEnabled === true && (method === 'card' || (method === 'mixed' && splitCardKopecks > 0))
  // Desktop фіскалізує через Кашалот локально (ПРРО має власний офлайн-режим,
  // чеки дореєструються у ФСКО самі) — тому офлайн НЕ вимикає фіскалізацію.
  // Веб-каса без інтернету фіскалізувати не може — там фіскал недоступний.
  const fiscalAvailable = desktopBridge() ? cashalotEnabled === true : !offline
  const effectiveFiscal = fiscalAvailable && (fiscalForced || fiscal)

  function handleFiscalToggle() {
    const next = !fiscal
    setFiscal(next)
    localStorage.setItem(FISCAL_KEY, next ? 'true' : 'false')
  }

  function reviewTerminalAmount() {
    const amount = method === 'mixed' ? splitCardKopecks : collect
    const key = JSON.stringify([store.activeTabId, store.customer?.id, store.customerOrderId, store.currentShift?.id,
      store.items, method, amount, bonusRedeemed, debtExtra, splitCashKopecks, effectiveFiscal])
    return { amount, key }
  }

  async function handleConfirm(shouldPrint = false) {
    if (invalidInput || !cashValid || !debtOk || !splitValid || submittingRef.current) return
    if (debtOverLimit && !window.confirm(`Борг клієнта після цього продажу буде ${formatMoney(debtAfterSale)} — більше за ліміт ${formatMoney(debtLimit)} з налаштувань.\n\nПродати в борг?`)) return

    setPrintAfterPayment(shouldPrint)

    // Картка або змішана оплата з картковою частиною
    if (method === 'card' || (method === 'mixed' && splitCardKopecks > 0)) {
      if (terminalIntegrated) {
        // Інтегрований термінал: сервер сам проведе оплату. Без ручного коду — щоб
        // не списати двічі. Касир лише дає клієнту прикласти картку.
        await submitSale(undefined, shouldPrint)
        return
      }
      // Ручний режим: касир проводить картку і вводить код авторизації.
      // Тут ще немає запиту, тому кнопка підтвердження повинна лишатися активною.
      setTerminalReview(reviewTerminalAmount())
      return
    }

    await submitSale(undefined, shouldPrint)
  }

  async function confirmTerminalPayment() {
    if (!terminalReview || submittingRef.current || terminalReview.key !== reviewTerminalAmount().key) return
    setTerminalReview({ ...terminalReview, bankConfirmed: true })
    const completed = await submitSale(terminalAuthCode || undefined, printAfterPayment)
    if (!completed) return
    setTerminalReview(null)
    setTerminalAuthCode('')
    setPrintAfterPayment(false)
  }

  /** Друга операція після успішного продажу: оплата боргу. Продаж уже проведено — його не чіпаємо. */
  async function closeDebtAfterSale(customerId: string, amount: number, debtMethod: 'cash' | 'card' | 'transfer', shiftId: string | null) {
    try {
      await posCustomerMoneyApi.payDebt(customerId, { amount, expected_debt: amount, method: debtMethod, shift_id: shiftId, notes: 'Оплата боргу разом із покупкою' })
      toast.success(`Борг закрито: ${formatMoney(amount)}`)
    } catch (error) {
      const reason = error instanceof Error && error.message ? ' Причина: ' + error.message : ''
      toast.error(`Покупку проведено, але борг ${formatMoney(amount)} НЕ закрито або підтвердження ще не надійшло.${reason} Не повторюйте продаж і не беріть гроші вдруге. Звірте останню оплату в історії клієнта та залишок у «Борги».`, undefined, true)
    }
  }

  async function submitSale(authCode?: string, shouldPrint = false): Promise<boolean> {
    if (submittingRef.current) return false
    submittingRef.current = true
    setLoading(true)
    // Запамʼятовуємо до продажу: після нього чек (і клієнт у ньому) очищається.
    const debtCustomerId = store.customer?.id ?? null
    const debtAmount = debtExtra
    const debtMethod = debtPaymentMethod(method)
    const shiftId = store.currentShift?.id ?? null
    try {
      return await runPaymentConfirmation(
        async () => {
          const sold = method === 'mixed'
            ? await onConfirm('mixed', undefined, bonusRedeemed || undefined, { cash_amount: splitCashKopecks, card_amount: splitCardKopecks }, effectiveFiscal, authCode, shouldPrint)
            // Готівка понад борг — це гроші за покупку; у продаж іде лише її частина.
            : await onConfirm(method, method === 'cash' ? cashReceived - debtAmount : undefined, bonusRedeemed || undefined, undefined, effectiveFiscal, authCode, shouldPrint,
              method === 'debt' && debtVerified ? { customerId:debtCustomerId, balance:currentDebt, amount:toPay, limit:debtLimit, confirmed:debtOverLimit } : undefined)
          if (sold && debtAmount > 0 && debtCustomerId && debtMethod) await closeDebtAfterSale(debtCustomerId, debtAmount, debtMethod, shiftId)
          return sold
        },
        () => {
          setCash('')
          setMethod('cash')
          setBonusInput('')
          setSplitCash('')
        },
      )
    } finally {
      submittingRef.current = false
      setLoading(false)
    }
  }

  // Діалог: проведіть оплату на терміналі і введіть код авторизації
  if (terminalReview) {
    const changed = terminalReview.key !== reviewTerminalAmount().key
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center">
        <div className="absolute inset-0 bg-black/70" />
        <div role="dialog" aria-modal="true" aria-label="Оплата через термінал" className="relative mx-4 max-h-[calc(100dvh-2rem)] w-full max-w-sm space-y-5 overflow-y-auto rounded-2xl border border-gray-700 bg-[#1A1A1A] p-6">
          <div className="text-center">
            <CreditCard size={40} className="text-blue-400 mx-auto mb-3" />
            <h3 className="text-white text-lg font-bold">{terminalReview.bankConfirmed ? 'Касир підтвердив оплату' : 'Проведіть оплату на терміналі'}</h3>
            <p className="text-yellow-400 text-3xl font-bold mt-2">{formatMoney(terminalReview.amount)}</p>
            {!changed && method === 'mixed' && <p className="mt-1 text-sm text-gray-200">Готівкою {formatMoney(splitCashKopecks)} · разом {formatMoney(toPay)}</p>}
            {!changed && debtExtra > 0 && <p className="text-red-300 text-xs mt-1">покупка {formatMoney(_toPay)} + борг {formatMoney(debtExtra)}</p>}
            {changed && <p role="alert" className="text-yellow-300 text-sm mt-2">Чек змінився. Поверніться до оплати та звірте суму з терміналом. Якщо гроші вже списано, збережіть квитанцію.</p>}
          </div>

          <div className="bg-[#2C2C2C] rounded-xl p-4 text-sm text-gray-300 space-y-1">
            {terminalReview.bankConfirmed ? <p>Не знімайте кошти вдруге. Звірте квитанцію з чеком. Якщо чека немає, повторіть лише запис у касі.</p> : <>
              <p>1. Введіть цю суму на платіжному терміналі</p>
              <p>2. Клієнт прикладає картку / телефон</p>
              <p>3. Після успішної оплати введіть код авторизації з чека термінала</p>
            </>}
          </div>

          <div>
            <label className="text-gray-300 text-sm mb-1 block">Код авторизації (з чека термінала)</label>
            <input
              type="text"
              autoFocus
              disabled={loading || changed || terminalReview.bankConfirmed}
              value={terminalAuthCode}
              onChange={(e) => setTerminalAuthCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
              data-scanner-manual="true"
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); confirmTerminalButton.current?.focus() }
              }}
              maxLength={12}
              placeholder="наприклад: 123456"
              className="w-full bg-[#2C2C2C] text-white text-xl font-mono text-center rounded-xl px-4 py-3 border border-gray-600 focus:outline-none focus:border-blue-400"
            />
            {!terminalReview.bankConfirmed && <p className="text-gray-400 text-sm mt-1 text-center">Залиште порожнім, якщо код не потрібен</p>}
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={cancelTerminal}
              disabled={loading}
              className="flex-1 py-3 rounded-xl bg-[#2C2C2C] text-gray-300 font-semibold hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Скасувати
            </button>
            <button
              type="button"
              ref={confirmTerminalButton}
              onClick={confirmTerminalPayment}
              disabled={loading || changed}
              className="min-w-0 flex-[1.35] rounded-xl bg-yellow-400 px-2 py-3 text-sm font-bold text-gray-950 hover:bg-yellow-300 disabled:opacity-40"
            >
              {loading
                ? <Loader2 size={16} className="animate-spin mx-auto" />
                : terminalReview.bankConfirmed ? 'Повторити запис у касі' : printAfterPayment ? 'Оплатити й друкувати' : 'Підтвердити оплату'}
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/70"
        onPointerDown={(event) => {
          // Закриваємо лише за реальним натисканням на фон. Звичайний click
          // може «долетіти» сюди від кнопки, яка щойно відкрила модалку.
          if (event.button === 0 && !loading) requestClose()
        }}
      />
      <div role="dialog" aria-modal="true" aria-label="Оплата чека" className="relative mx-4 flex max-h-[calc(100dvh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-gray-700 bg-[#1A1A1A]">

        <div className="shrink-0 border-b border-gray-800 px-4 py-3 sm:px-6">
          <p className="text-gray-400 text-sm">До оплати</p>
          <p data-payment-total className="text-white text-3xl sm:text-4xl font-bold">{formatMoney(collect)}</p>
          {bonusRedeemed > 0 && (
            <p className="text-yellow-400 text-xs mt-1">Сплачено бонусами {formatMoney(bonusRedeemed)}</p>
          )}
          {debtExtra > 0 && (
            <p className="text-red-300 text-sm mt-1 font-semibold" data-payment-with-debt>Покупка {formatMoney(toPay)} + борг {formatMoney(debtExtra)}</p>
          )}
          {store.customer && (
            <p className="truncate text-gray-400 text-sm mt-1">{store.customer.name ?? store.customer.phone}</p>
          )}
        </div>

        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <fieldset disabled={loading} className="min-w-0 space-y-2.5 px-4 py-3 sm:px-6">
          {offline && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-900/25 px-3 py-2 text-xs text-amber-200">
              Офлайн: доступні готівка та переказ без ПРРО і бонусів.
            </div>
          )}
          {/* Бонуси */}
            <div className="bg-yellow-900/20 border border-yellow-600/30 rounded-xl px-4 py-2" aria-live="polite">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Star size={14} className="text-yellow-400" />
                  <span className="text-yellow-400 text-xs font-medium">Бонуси клієнта</span>
                </div>
                {bonusReady && <span className="text-yellow-300 text-sm font-bold">{formatMoney(bonusBalance)}</span>}
              </div>
              {!store.customer ? (
                <p className="text-xs text-gray-400">Для оплати бонусами виберіть клієнта в чеку.</p>
              ) : offline ? (
                <p className="text-xs text-gray-400">Бонуси недоступні у вебкасі без зв’язку.</p>
              ) : bonusAvailability.status === 'error' ? (
                <div className="text-xs text-amber-200" role="alert">
                  <p>Не вдалося перевірити бонуси.</p>
                  <button type="button" disabled={loading} onClick={() => setBonusRetry((value) => value + 1)} className="mt-1 underline disabled:opacity-40">Повторити перевірку бонусів</button>
                </div>
              ) : !bonusReady ? (
                <p className="text-xs text-gray-400">Перевіряємо бонусний баланс…</p>
              ) : bonusBalance === 0 ? (
                <p className="text-xs text-gray-400">Бонусів для списання немає.</p>
              ) : maxBonus === 0 ? (
                <p className="text-xs text-gray-400">Для цього чека списання бонусів недоступне. Застава за деталі бонусами не оплачується.</p>
              ) : (
                <div>
                  <label className="text-gray-400 text-xs mb-1 block">
                    Списати бонусів (макс {formatMoney(bonusCap)})
                  </label>
                  <input inputMode="decimal" aria-label="Списати бонусів"
                    data-bonus-max={(bonusCap / 100).toFixed(2)}
                    value={bonusInput} onChange={(e) => setBonusInput(e.target.value)} disabled={loading}
                    placeholder="0.00"
                    className="w-full bg-[#2C2C2C] text-yellow-300 text-lg font-bold text-center rounded-lg px-3 py-2 border border-yellow-600/30 focus:outline-none focus:border-yellow-400" />
                </div>
              )}
            </div>

          {/* Вибір методу 3+2 */}
          <div className="grid grid-cols-3 gap-2">
            {METHODS.slice(0, 3).map((m) => (
              <button key={m.id}
                type="button"
                disabled={offline && !['cash', 'transfer'].includes(m.id)}
                onClick={() => { if ((!offline || ['cash', 'transfer'].includes(m.id)) && (!m.requireCustomer || store.customer)) setMethod(m.id) }}
                style={{ minHeight: 52 }}
                className={'flex flex-col items-center justify-center gap-1 rounded-xl text-white text-sm font-semibold transition-all leading-tight ' +
                  (method === m.id ? m.color + ' ring-2 ring-white/30' : 'bg-[#2C2C2C] hover:bg-gray-700') +
                  ((m.requireCustomer && !store.customer) || (offline && !['cash', 'transfer'].includes(m.id)) ? ' opacity-40 cursor-not-allowed' : '')}>
                {m.icon}{m.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {METHODS.slice(3).map((m) => (
              <button key={m.id}
                type="button"
                disabled={offline}
                onClick={() => { if (!offline && (!m.requireCustomer || store.customer)) setMethod(m.id) }}
                style={{ minHeight: 44 }}
                className={'flex items-center justify-center gap-1.5 rounded-xl text-white text-xs font-semibold transition-all ' +
                  (method === m.id ? m.color + ' ring-2 ring-white/30' : 'bg-[#2C2C2C] hover:bg-gray-700') +
                  ((m.requireCustomer && !store.customer) || offline ? ' opacity-40 cursor-not-allowed' : '')}>
                {m.icon}{m.label}
              </button>
            ))}
          </div>

          {/* Борг клієнта: закрити разом із покупкою */}
          {debtToClose > 0 && method !== 'debt' && (
            <label className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-sm ${canCloseDebt ? 'border-red-500/40 bg-red-900/20 text-red-100' : 'border-gray-700 bg-[#222] text-gray-500'}`}>
              <input type="checkbox" data-payment-close-debt checked={canCloseDebt && payDebtToo} disabled={!canCloseDebt || loading}
                onChange={(e) => setPayDebtToo(e.target.checked)} className="h-4 w-4 accent-red-500" />
              <span>
                Також закрити борг <b>{formatMoney(debtToClose)}</b>
                {!canCloseDebt && <span className="block text-[11px]">Для змішаної оплати — окремо, кнопкою «Борги».</span>}
              </span>
            </label>
          )}

          {/* Cash input */}
          {method === 'cash' && (
            <div>
              <label className="text-gray-400 text-xs mb-1 block">Отримано готівки (₴)</label>
              <input inputMode="decimal" aria-label="Отримано готівкою" autoFocus value={cashInput}
                onChange={(e) => setCash(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleConfirm(false) }}
                placeholder="0.00"
                className="w-full bg-[#2C2C2C] text-white text-2xl font-bold text-center rounded-xl px-4 py-3 border border-gray-700 focus:outline-none focus:border-yellow-400" />
              {/* Швидкі суми готівки — щоб не вбивати вручну щоразу */}
              <div className="flex flex-wrap gap-1.5 mt-2">
                {(() => {
                  const t = collect / 100
                  const opts = [...new Set([t, Math.ceil(t / 50) * 50, Math.ceil(t / 100) * 100, Math.ceil(t / 500) * 500, 1000])]
                    .filter((v) => v >= t).sort((a, b) => a - b).slice(0, 5)
                  return opts.map((v, i) => (
                    <button key={v} type="button" onClick={() => setCash(v.toFixed(2))}
                      className={`flex-1 min-w-[64px] py-2 rounded-lg text-sm font-semibold transition-colors ${
                        i === 0
                          ? 'bg-green-600/25 text-green-300 border border-green-600/40 hover:bg-green-600/40'
                          : 'bg-[#2C2C2C] text-gray-200 hover:bg-gray-700 border border-gray-700'
                      }`}>
                      {i === 0 ? 'Без решти' : `${v} ₴`}
                    </button>
                  ))
                })()}
              </div>
              {cashReceived >= collect && cashReceived > 0 && <p className="text-green-400 text-center text-sm mt-2 font-medium">Решта: {formatMoney(change)}</p>}
              {cashInput && cashValue !== null && cashReceived < collect && <p className="text-red-400 text-center text-sm mt-2">Не вистачає: {formatMoney(collect - cashReceived)}</p>}
            </div>
          )}

          {/* Змішана оплата */}
          {method === 'mixed' && (
            <div>
              <label className="text-gray-400 text-xs mb-1 block">Готівка (₴)</label>
              <input inputMode="decimal" aria-label="Готівкова частина" autoFocus value={splitCash}
                onChange={(e) => setSplitCash(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') handleConfirm(false) }}
                placeholder="0.00"
                className="w-full bg-[#2C2C2C] text-white text-2xl font-bold text-center rounded-xl px-4 py-3 border border-gray-700 focus:outline-none focus:border-purple-500" />
              {splitCashKopecks > 0 && splitCashKopecks < toPay && (
                <div className="mt-3 space-y-1">
                  <div className="flex justify-between text-sm px-1">
                    <span className="text-green-400">Готівка:</span>
                    <span className="text-green-400 font-bold">{formatMoney(splitCashKopecks)}</span>
                  </div>
                  <div className="flex justify-between text-sm px-1">
                    <span className="text-blue-400">Картка:</span>
                    <span className="text-blue-400 font-bold">{formatMoney(splitCardKopecks)}</span>
                  </div>
                  <div className="border-t border-gray-700 pt-1 flex justify-between text-sm px-1">
                    <span className="text-white">Разом:</span>
                    <span className="text-white font-bold">{formatMoney(splitCashKopecks + splitCardKopecks)}</span>
                  </div>
                </div>
              )}
              {splitCashKopecks >= toPay && <p className="text-yellow-400 text-center text-sm mt-2">Сума готівки покриває весь чек. Використайте "Готівка".</p>}
            </div>
          )}

          {/* Debt */}
          {method === 'debt' && !store.customer && (
            <div className="bg-red-900/30 border border-red-500/50 rounded-xl px-4 py-3">
              <p className="text-red-400 text-sm text-center">Вкажіть клієнта в чеку для продажу в борг</p>
            </div>
          )}
          {method === 'debt' && store.customer && !debtVerified && (
            <p role="status" className="text-sm text-amber-200">
              {currentDebt === null || debtLimit === 'error'
                ? 'Не вдалося звірити борг або ліміт. Відкрийте оплату повторно.'
                : 'Звіряємо борг і ліміт…'}
            </p>
          )}
          {debtOverLimit && (
            <div className="bg-amber-900/25 border border-amber-500/40 rounded-xl px-4 py-3">
              <p className="text-amber-200 text-sm text-center">
                Борг клієнта стане {formatMoney(debtAfterSale)} — це більше за ліміт {formatMoney(debtLimit)}
              </p>
            </div>
          )}

          {/* Fiscal toggle (for cash/card/transfer/mixed) */}
          {method !== 'debt' && (!desktopBridge() || cashalotEnabled === true) && (
            <div className="py-1 px-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Receipt size={16} className="text-gray-400" />
                  <span className="text-gray-300 text-sm">🧾 Фіскальний чек</span>
                </div>
                <label className={`relative inline-flex items-center ${fiscalForced ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input type="checkbox" checked={effectiveFiscal}
                    onChange={fiscalForced ? undefined : handleFiscalToggle}
                    disabled={fiscalForced || !fiscalAvailable}
                    className="sr-only peer" />
                  <div className={`w-9 h-5 rounded-full after:content-[''] after:absolute after:top-0.5 after:start-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full ${
                    fiscalForced
                      ? 'bg-yellow-400 peer-checked:bg-yellow-400 opacity-80'
                      : 'bg-gray-600 peer-checked:bg-yellow-400'
                  }`} />
                </label>
              </div>
              {fiscalForced && (
                <p className="text-yellow-500/70 text-[10px] mt-1 ml-0.5">
                  ⚖️ Оплата терміналом обов'язково фіскалізується
                </p>
              )}
            </div>
          )}

          </fieldset>
        </div>
        <div className="shrink-0 space-y-2 border-t border-gray-800 px-4 py-2 sm:px-6">
          {invalidInput && <p role="alert" className="text-sm text-red-300">{moneyFormatHint}</p>}
          {method !== 'debt' && desktopBridge() && cashalotEnabled === false && (
            <p className="text-center text-xs text-gray-300">Без ПРРО · Кашалот вимкнено</p>
          )}
          <button
            type="button"
            onClick={() => handleConfirm(true)}
            disabled={loading || invalidInput || !cashValid || !debtOk || !splitValid}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-yellow-400/50 bg-yellow-400/10 px-2 py-2 text-sm font-bold text-yellow-300 transition-colors hover:bg-yellow-400/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Receipt size={18} />
            ОПЛАТИТИ Й НАДРУКУВАТИ ЧЕК
          </button>
          <div className="flex gap-3">
            <button type="button" onClick={requestClose} disabled={loading}
              className="flex-1 py-4 rounded-xl bg-[#2C2C2C] text-gray-300 font-semibold hover:bg-gray-700 transition-colors disabled:cursor-not-allowed disabled:opacity-40">Скасувати</button>
            <button type="button" onClick={() => handleConfirm(false)}
              disabled={loading || invalidInput || !cashValid || !debtOk || !splitValid}
              style={{ minHeight: 56 }}
              className="flex-1 py-4 rounded-xl bg-yellow-400 text-black font-bold hover:bg-yellow-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
              {loading ? 'Обробка...' : 'ОПЛАТИТИ'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
