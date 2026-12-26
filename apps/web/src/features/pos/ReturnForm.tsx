import { useState, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { RotateCcw, Search, Package, AlertTriangle, Info } from 'lucide-react'
import { returnApi } from './returnApi'
import { saleApi } from './saleApi'
import type {
  ReturnReason,
  RefundMethod,
  StockAction,
  ItemCondition,
  SaleItemForReturn,
  CustomerReturn,
} from '@/types/return'
import { fiscalRefundPayment, initialRefundMethod, refundMethods, type ReturnDebt } from './returnPayment'
import { parseReturnQuantity, scannedReturnQuantity } from './returnQuantity'
import { ReturnCandidates, type FoundSale } from './ReturnCandidates'
import { RefundLinePrice, selectedRefund } from './RefundLinePrice'
import { writeoffQuantityStep } from '@/features/inventory/writeoffQuantity'
import {
  RETURN_REASON_LABELS,
  REFUND_METHOD_LABELS,
  STOCK_ACTION_LABELS,
  ITEM_CONDITION_LABELS,
  CONDITION_ALLOWED_ACTIONS,
  DEFAULT_STOCK_ACTION_FOR_CONDITION,
  CONDITION_DESCRIPTIONS,
} from '@/types/return'
import { Layout } from '@/components/Layout'
import { Button, Card, Input, Badge } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { useAuthStore } from '@/stores/authStore'
import { parseFiscalIntentUnknown, type FiscalIntentUnknown } from './fiscalSale'
import { formatMoney } from '@/lib/utils'
import {
  desktopBridge,
  type DesktopUnresolvedFiscalReturnIntent,
} from '@/lib/desktopBridge'
import { usePOSBarcodeScanner } from './usePOSBarcodeScanner'
import { orderApi } from '@/features/orders/orderApi'
import { adminApi } from '@/features/admin/adminApi'

const REASONS = Object.entries(RETURN_REASON_LABELS) as [ReturnReason, string][]
const METHODS = Object.entries(REFUND_METHOD_LABELS) as [RefundMethod, string][]
const STOCK_ACTIONS_LIST = Object.entries(STOCK_ACTION_LABELS) as [StockAction, string][]
const CONDITIONS = Object.entries(ITEM_CONDITION_LABELS) as [ItemCondition, string][]

function normalizeBarcode(value: string) {
  return value.replace(/\s/g, '').trim()
}

/** Повних днів від оформлення чека; null, якщо дата невідома. */
function saleAgeInDays(completedAt?: string): number | null {
  const ageMs = completedAt ? Date.now() - new Date(completedAt).getTime() : NaN
  return Number.isFinite(ageMs) && ageMs > 0 ? Math.floor(ageMs / 86_400_000) : null
}

function looksLikeProductBarcode(value: string) {
  const code = normalizeBarcode(value)
  return /^\d{5,}$/.test(code) || (code.length >= 6 && /^[A-Za-z0-9._/-]+$/.test(code) && /\d/.test(code))
}

interface SelectedItem {
  id: string
  product_id: string
  product_name: string
  sku: string
  unit: string
  unit_price: number
  original_qty: number
  available_qty: number
  bonus_total?: number
  refundable_total: number
  available_refund: number
  qty: number | string
  condition: ItemCondition
}

// Загальний condition для всіх позицій (спрощення для MVP)

export default function ReturnForm() {
  const requestVersion = useRef(0)
  const submitBusy = useRef(false)
  const [confirmedReturn, setConfirmedReturn] = useState<CustomerReturn | null>(null)
  const [pendingReturn, setPendingReturn] = useState(() => {
    try { return returnApi.hasPending() } catch { return true }
  })
  const [checkingReturn, setCheckingReturn] = useState(false)
  useEffect(() => () => { requestVersion.current++ }, [])
  const [step, setStep] = useState(1)
  const [saleNumber, setSaleNumber] = useState('')
  const [found, setFound] = useState<FoundSale | null>(null)
  const [candidates, setCandidates] = useState<FoundSale[]>([])
  const [candidateHint, setCandidateHint] = useState('')
  /** За чим шукали й скільки знайшлось усього: показуємо лише 12 останніх і кажемо про це (п. 11). */
  const [searched, setSearched] = useState({ query: '', total: 0 })
  const scannedCode = useRef('')
  const reasonRef = useRef<HTMLFormElement>(null)
  const [saleItems, setSaleItems] = useState<SaleItemForReturn[]>([])
  // Застава за стару деталь: номер видачі сталий для позиції, тож повтор після
  // невідомої відповіді не видасть гроші вдруге.
  const depositRefundIds = useRef<Record<string, string>>({})
  const [depositBusyId, setDepositBusyId] = useState<string | null>(null)
  const [selected, setSelected] = useState<SelectedItem[]>([])
  const [loadingItems, setLoadingItems] = useState(false)
  const [searching, setSearching] = useState(false)

  const [reason, setReason] = useState<ReturnReason | ''>('')
  const [debt, setDebt] = useState<ReturnDebt>({ balance: 0, limit: 0 })
  const [fiscalSale, setFiscalSale] = useState(false)
  const [reasonNote, setReasonNote] = useState('')
  const [method, setMethod] = useState<RefundMethod>('cash')
  const [payer, setPayer] = useState<{ customer: boolean; cashLeft?: number | null }>({ customer: false })

  // Condition — глобальний для всіх позицій (спрощення)
  const returnAttemptRef = useRef<{ fingerprint: string; operationId: string } | null>(null)
  const [fiscalRecovery, setFiscalRecovery] = useState<FiscalIntentUnknown | null>(null)
  const [fiscalRecoveryText, setFiscalRecoveryText] = useState('')
  const [resolvingFiscal, setResolvingFiscal] = useState(false)
  const [unresolvedReturns, setUnresolvedReturns] = useState<DesktopUnresolvedFiscalReturnIntent[]>([])
  const [selectedUnresolvedId, setSelectedUnresolvedId] = useState<string | null>(null)
  const [startupRecoveryText, setStartupRecoveryText] = useState('')
  const [startupRecoveryBusy, setStartupRecoveryBusy] = useState(false)
  const [startupRecoveryLoading, setStartupRecoveryLoading] = useState(() => Boolean(desktopBridge()))
  const [startupRecoveryError, setStartupRecoveryError] = useState('')
  const [globalCondition, setGlobalCondition] = useState<ItemCondition>('good')

  // Stock action — синхронізується з condition
  const [stockAction, setStockAction] = useState<StockAction>('return_to_stock')

  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  // Фіскальний номер оригінального чека (якщо продаж був через ПРРО)
  const session = useAuthStore((state) => state.session)
  const [saleFiscalNumber, setSaleFiscalNumber] = useState<string | null>(null)
  // Налаштування «Днів на повернення»: попереджаємо про прострочений чек.
  const [returnDays, setReturnDays] = useState(0)
  const [saleAgeDays, setSaleAgeDays] = useState<number | null>(null)
  useEffect(() => {
    let cancelled = false
    adminApi.getSettings()
      .then((res) => {
        const days = Number(res.data?.return_days)
        if (!cancelled && Number.isFinite(days) && days > 0) setReturnDays(days)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  // Фіскальний номер чека повернення (після FiscalizeReturnCheck)
  const [returnFiscalNumber, setReturnFiscalNumber] = useState<string | null>(null)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const returnNavigation = useViewNavigation('/sales')
  // Стрілка «Назад» — лише коли прийшли з чека, клієнта чи замовлення; з вкладки вона зсувала заголовок (п. 36).
  const cameFromElsewhere = Boolean((useLocation().state as { returnView?: unknown } | null)?.returnView)
  const leaveReturn = () => {
    if (submitBusy.current || checkingReturn || resolvingFiscal || startupRecoveryBusy) {
      toast.warning('Дочекайтеся завершення поточної операції')
      return
    }
    returnNavigation.back()
  }
  const exchangeOrderId = searchParams.get('exchangeOrderId')

  // Коли змінюється condition — автопідбираємо stock_action
  useEffect(() => {
    const allowed = CONDITION_ALLOWED_ACTIONS[globalCondition] ?? []
    const defaultAction = DEFAULT_STOCK_ACTION_FOR_CONDITION[globalCondition] ?? 'return_to_stock'

    // Якщо поточний stock_action не дозволений для нового condition — міняємо на дефолтний
    if (!allowed.includes(stockAction)) {
      setStockAction(defaultAction)
    }
  }, [globalCondition, stockAction])

  useEffect(() => {
    const desktop = desktopBridge()
    const cashierId = session?.user?.id
    if (!desktop || !cashierId) return
    let cancelled = false
    setStartupRecoveryLoading(true)
    setStartupRecoveryError('')
    desktop.fiscal.listUnresolvedReturns({ cashier_id: cashierId })
      .then((items) => {
        if (cancelled) return
        setUnresolvedReturns(items)
        setSelectedUnresolvedId((current) => (
          current && items.some((item) => item.operation_id === current)
            ? current
            : items[0]?.operation_id ?? null
        ))
      })
      .catch((error) => {
        if (!cancelled) {
          setStartupRecoveryError('Не вдалося перевірити попередні фіскальні повернення. Спочатку повторіть перевірку — нові гроші не списано.')
          toast.error(error instanceof Error
            ? error.message
            : 'Не вдалося перевірити незавершені фіскальні повернення')
        }
      })
      .finally(() => {
        if (!cancelled) setStartupRecoveryLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [session?.user?.id])

  const activeItems = selected.map(item => ({ ...item, qty: parseReturnQuantity(item.qty) ?? 0 })).filter(item => item.qty > 0)
  const invalidQuantity = selected.some(item => parseReturnQuantity(item.qty) === null || (parseReturnQuantity(item.qty) ?? 0) > item.available_qty)
  const totalRefund = activeItems.reduce((sum, item) => sum + selectedRefund(item), 0)
  const offset = Math.min(debt.limit, totalRefund)
  const remainder = offset > 0 ? totalRefund - offset : 0
  const bankMethod = debt.bank_method
  const directBank = !offset && bankMethod && method === 'terminal' ? totalRefund : 0
  const bankRemainder = debt.noncash && bankMethod ? remainder : 0
  const cashRemainder = debt.noncash ? 0 : remainder
  const bankLabel = bankMethod === 'card' ? 'на картку' : 'переказом'
  const bankLimit = debt.bank_limit
  const insufficientAfterAdjustment = debt.adjusted_refund_limit != null && totalRefund > debt.adjusted_refund_limit
  const unsupportedSplit = insufficientAfterAdjustment || (remainder > 0 && (fiscalSale || (debt.noncash && (!bankMethod || (bankLimit != null && remainder > bankLimit)))))
  const restoredBonus = activeItems.reduce((sum, item) => {
    const units = Math.round(item.original_qty * 1000)
    if (!item.bonus_total || !units) return sum
    const before = Math.round((item.original_qty - item.available_qty) * 1000)
    const after = Math.min(units, before + Math.round(item.qty * 1000))
    return sum + Math.round(item.bonus_total * after / units) - Math.round(item.bonus_total * before / units)
  }, 0)
  const hasSelection = activeItems.length > 0
  const methods = refundMethods({ offset, bank: bankMethod, hasCustomer: payer.customer, cashLeft: payer.cashLeft, total: totalRefund })
  const methodOk = methods.includes(method)
  const firstMethod = methods[0]
  useEffect(() => { if (!methodOk) setMethod(firstMethod) }, [methodOk, firstMethod])
  const selectedUnresolvedReturn = unresolvedReturns.find(
    (item) => item.operation_id === selectedUnresolvedId,
  ) ?? unresolvedReturns[0] ?? null

  // Дозволені stock_action для поточного condition
  const allowedStockActions = CONDITION_ALLOWED_ACTIONS[globalCondition] ?? []
  const filteredStockActions = STOCK_ACTIONS_LIST.filter(
    ([val]) => allowedStockActions.includes(val),
  )

  // Step 1: search sale
  function handleSearch(e: React.FormEvent) {
    e.preventDefault()
    searchSale(saleNumber)
  }

  async function searchSale(num: string, options: { preferProductBarcode?: boolean } = {}) {
    if (submitBusy.current || pendingReturn) return
    const q = num.trim()
    if (!q) return
    scannedCode.current = options.preferProductBarcode ? q : ''
    setSearched({ query: q, total: 0 })
    const version = ++requestVersion.current

    setSearching(true)
    setFound(null)
    setSaleItems([])
    setSelected([])
    setCandidates([])
    setCandidateHint('')
    setSaleFiscalNumber(null)
    setLoadingItems(false)
    setStep(1)

    try {
      const barcode = normalizeBarcode(q)
      const barcodeFirst = options.preferProductBarcode || looksLikeProductBarcode(q)
      const requests: Array<{ params: Record<string, string | number>; hint: string }> = barcodeFirst
        ? [
            { params: { product_barcode: barcode, status: 'completed', per_page: 12 }, hint: 'Знайдено останні чеки з цим товаром — оберіть потрібний:' },
            { params: { search: q, per_page: 12 }, hint: 'Знайдено чеків — оберіть потрібний:' },
          ]
        : [
            { params: { search: q, per_page: 12 }, hint: 'Знайдено чеків — оберіть потрібний:' },
            { params: { product_barcode: barcode, status: 'completed', per_page: 12 }, hint: 'Знайдено останні чеки з цим товаром — оберіть потрібний:' },
          ]

      let sales: FoundSale[] = []
      let hint = ''
      for (const req of requests) {
        if (!req.params.product_barcode && !req.params.search) continue
        const result = await saleApi.list({ ...req.params, history_filter_version: '1' }, { silent: true })
        if (version !== requestVersion.current) return
        const found = result as unknown as { data: FoundSale[]; pagination?: { total?: number } }
        sales = found.data ?? []
        setSearched({ query: q, total: found.pagination?.total ?? sales.length })
        hint = req.hint
        if (sales.length > 0) break
      }

      if (sales.length === 0) {
        toast.error(`За «${q}» чеків не знайдено. Спробуйте номер чека, назву чи артикул товару, телефон або прізвище.`)
        return
      }
      if (sales.length > 1) {
        setCandidateHint(hint)
        setCandidates(sales)   // кілька чеків — даємо обрати
        return
      }
      await selectSale(sales[0], version)
    } catch (err) {
      if (version !== requestVersion.current) return
      toast.error(err instanceof Error ? err.message : 'Помилка пошуку чека')
    } finally {
      if (version === requestVersion.current) setSearching(false)
    }
  }

  usePOSBarcodeScanner({
    onScan: (code) => {
      if (submitBusy.current || pendingReturn || startupRecoveryLoading || startupRecoveryError || fiscalRecovery || unresolvedReturns.length) return
      void handleScan(code)
    },
  })

  /** П. 21: скан товару з уже відкритого чека додає його до повернення, а не починає пошук заново. */
  async function handleScan(code: string) {
    if (found && step >= 2 && selected.length > 0) {
      const product = await desktopBridge()?.catalog.findByBarcode(code).catch(() => null)
      const line = product ? selected.find((item) => item.product_id === product.id && item.available_qty > 0) : undefined
      if (line) {
        updateQty(line.id, String(scannedReturnQuantity(line.qty, line.available_qty)))
        return
      }
      if (hasSelection) {
        toast.warning(product ? `«${product.name}» немає в чеку #${found.sale_number}` : `Штрихкод ${code} не з чека #${found.sale_number}`)
        return
      }
    }
    setSaleNumber(code)
    searchSale(code, { preferProductBarcode: true })
  }

  async function selectSale(sale: FoundSale, version = ++requestVersion.current) {
    if (submitBusy.current || pendingReturn || version !== requestVersion.current) return
    setFound(sale)
    setSaleAgeDays(saleAgeInDays(sale.completed_at))
    setSearching(false)
    setCandidates([])
    setSelected([]); setSaleItems([]); setSaleFiscalNumber(null); setStep(1)
    try {
      setLoadingItems(true)
      const itemsResult = await returnApi.getSaleItems(sale.id)
      if (version !== requestVersion.current) return
      const data = itemsResult.data
      setDebt(data.sale.refund_debt ?? { balance: 0, limit: 0 })
      setFiscalSale(Boolean(data.sale.is_fiscal || data.sale.fiscal_number))
      setMethod(initialRefundMethod(data.sale.refund_debt, data.sale.cash_refund_left))
      setPayer({ customer: Boolean(data.sale.customer_id), cashLeft: data.sale.cash_refund_left })
      setReason('')
      setReasonNote('')
      setGlobalCondition('good')
      setStockAction('return_to_stock')
      setSaleItems(data.items)
      setSaleFiscalNumber(data.sale.fiscal_number ?? null)
      // П. 24: чек знайшли скануванням деталі — її й повертають, одна штука вже стоїть.
      const scanned = scannedCode.current ? await desktopBridge()?.catalog.findByBarcode(scannedCode.current).catch(() => null) : null
      if (version !== requestVersion.current) return
      const scannedLine = scanned ? data.items.find((item) => item.product_id === scanned.id && item.available_qty > 0) : undefined
      // П. 22: у чеку лишилась одна штука — повертають саме її, кількість уже стоїть.
      const open = data.items.filter((item) => item.available_qty > 0)
      const only = open.length === 1 && open[0].available_qty <= 1 ? open[0] : null
      const initSelected: SelectedItem[] = data.items.map((item) => ({
        id: item.id,
        product_id: item.product_id,
        product_name: item.product_name,
        sku: item.sku,
        unit: item.unit,
        unit_price: item.unit_price,
        original_qty: item.qty,
        available_qty: item.available_qty,
        bonus_total: item.bonus_total,
        refundable_total: item.refundable_total,
        available_refund: item.available_refund,
        qty: item === only ? item.available_qty : item === scannedLine ? scannedReturnQuantity(0, item.available_qty) : 0,
        condition: 'good' as ItemCondition,
      }))
      setSelected(initSelected)
      setStep(2)
    } catch (err) {
      if (version !== requestVersion.current) return
      setFound(null) // чек не відкрився — картка «0 поз.» лише плутала (п. 6)
      toast.error(err instanceof Error ? err.message : 'Помилка завантаження чека')
    } finally {
      if (version === requestVersion.current) setLoadingItems(false)
    }
  }

  // Авто-пошук, якщо прийшли з картки продажу або безпосередньо з виданого замовлення.
  useEffect(() => {
    const saleId = searchParams.get('saleId')
    const presale = searchParams.get('sale')
    if (saleId) {
      const version = ++requestVersion.current
      saleApi.get(saleId, { silent: true })
        .then(({ data: sale }) => { if (version !== requestVersion.current) return; return selectSale({
          id: sale.id,
          sale_number: sale.sale_number,
          total: sale.total,
          status: sale.status,
          completed_at: sale.completed_at,
        }, version) })
        .catch((error) => { if (version === requestVersion.current) toast.error(error instanceof Error ? error.message : 'Не вдалося відкрити чек замовлення') })
      return
    }
    if (presale) {
      setSaleNumber(presale)
      searchSale(presale)
    }
  }, [])

  // П. 22: поле пошуку заблоковане, доки каса перевіряє минулі повернення, тож звичайний autoFocus губився.
  const searchReady = !startupRecoveryLoading && !startupRecoveryError && !pendingReturn && !fiscalRecovery && unresolvedReturns.length === 0
  useEffect(() => {
    if (searchReady && !searchParams.get('saleId') && !searchParams.get('sale')) document.querySelector<HTMLInputElement>('[data-return-search]')?.focus()
  }, [searchReady])

  function updateQty(id: string, qty: string) {
    setSelected((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item
        return { ...item, qty }
      })
    )
  }

  function toggleSelectAll(val: boolean) {
    setSelected((prev) =>
      prev.map((item) => ({
        ...item,
        qty: val ? item.available_qty : 0,
      }))
    )
  }

  const depositItems = returnApi.canRefundCoreDeposit()
    ? saleItems.filter((item) => (item.core_deposit_total ?? 0) > 0 && ['pending', 'returned'].includes(item.core_return_status ?? ''))
    : []

  async function refundDeposit(item: SaleItemForReturn) {
    if (!found || depositBusyId || submitBusy.current) return
    const amount = item.core_deposit_total ?? 0
    if (!window.confirm(`Клієнт повернув стару деталь «${item.product_name}»?\n\nЗастава ${formatMoney(amount)}: якщо клієнт винен магазину, спершу піде в рахунок боргу, решта — готівкою з каси.`)) return
    const refundId = depositRefundIds.current[item.id] ?? (depositRefundIds.current[item.id] = crypto.randomUUID())
    setDepositBusyId(item.id)
    try {
      const { data } = await returnApi.refundCoreDeposit(item.id, refundId)
      const offset = data.debt_offset ?? 0
      toast.success(offset > 0
        ? `Заставу ${formatMoney(data.amount)}: ${formatMoney(offset)} у рахунок боргу, видати готівкою ${formatMoney(data.amount - offset)}`
        : `Заставу ${formatMoney(data.amount)} повернуто готівкою з каси`)
      setSaleItems((rows) => rows.map((row) => row.id === item.id ? { ...row, core_return_status: 'refunded' } : row))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося повернути заставу')
    } finally {
      setDepositBusyId(null)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitBusy.current || done || pendingReturn || startupRecoveryLoading || startupRecoveryError || fiscalRecovery || unresolvedReturns.length || !found || !hasSelection) return
    if (invalidQuantity) { toast.error('Перевірте кількість: до 3 знаків після коми та не більше доступного до повернення.'); return }
    if (!Number.isSafeInteger(totalRefund) || totalRefund < 0) { toast.error('Не вдалося визначити суму повернення. Відкрийте чек повторно; гроші не списано.'); return }

    if (!reason) { toast.error('Оберіть причину повернення'); return }
    if (unsupportedSplit || (offset > 0 && method !== 'debt_reduction')) {
      toast.error('Перевірте суму боргу та спосіб повернення'); return
    }
    if (reason === 'other' && !reasonNote.trim()) {
      toast.error('Уточніть причину')
      return
    }
    if (saleAgeDays !== null && returnDays > 0 && saleAgeDays > returnDays
      && !window.confirm(`Чек #${found.sale_number} оформлено ${saleAgeDays} дн. тому — строк повернення з налаштувань (${returnDays} дн.) минув.\n\nОформити повернення?`)) return

    if ((bankRemainder || directBank) && !window.confirm(`Банк уже підтвердив повернення ${formatMoney(bankRemainder || directBank)} ${bankLabel}?\n\nПрограма лише запише операцію. Кошти не переказує. Якщо вже повернули гроші, не переказуйте їх повторно.`)) return
    const returnBody = {
      sale_id: found.id,
      reason,
      reason_note: reasonNote || null,
      refund_method: method,
      ...(cashRemainder ? { cash_remainder: cashRemainder } : {}),
      ...(directBank && bankMethod ? { bank_method: bankMethod, bank_confirmed: true } : {}),
      ...(bankRemainder && bankMethod ? { bank_remainder: bankRemainder, bank_method: bankMethod, bank_confirmed: true } : {}),
      stock_action: stockAction,
      fiscal_number: null,
      items: activeItems.map((item) => ({
        sale_item_id: item.id,
        product_id: item.product_id,
        quantity: item.qty,
        condition: globalCondition,
      })),
    }
    const fingerprint = JSON.stringify({
      ...returnBody,
      fiscal_number: undefined,
    })
    if (returnAttemptRef.current?.fingerprint !== fingerprint) {
      returnAttemptRef.current = {
        fingerprint,
        operationId: crypto.randomUUID(),
      }
    }
    const operationId = returnAttemptRef.current.operationId

    submitBusy.current = true
    requestVersion.current++
    setSubmitting(true)
    try {
      let fiscalReturnNum: string | null = null
      const desktop = desktopBridge()
      const requiresFiscalReturn = Boolean(
        desktop && saleFiscalNumber && (method === 'cash' || method === 'terminal'),
      )

      if (requiresFiscalReturn && desktop && saleFiscalNumber) {
        const config = await desktop.fiscal.getConfig().catch(() => null)
        if (!config?.enabled) {
          toast.error('Оригінальний чек фіскальний. Увімкніть і налаштуйте Cashalot для повернення')
          return
        }
        const approvedBy = session?.user?.id ?? 'local'
        const shift = await desktop.pos.getOpenShift(approvedBy)
        const fiscalItems = activeItems.map((item) => {
          const amount = selectedRefund(item)
          return {
            name: item.product_name,
            vendor_code: item.sku || item.product_name,
            unit: item.unit,
            qty: item.qty,
            unit_price: item.qty > 0 ? Math.round(amount / item.qty) : 0,
            amount,
          }
        })
        const response = await desktop.fiscal.fiscalizeReturn({
          operation_id: operationId,
          return_input: {
            ...returnBody,
            approved_by: approvedBy,
            shift_id: shift?.id ?? null,
            client_operation_id: operationId,
            is_fiscal: true,
          },
          items: fiscalItems,
          pay: fiscalRefundPayment(method, bankMethod, totalRefund),
          original_fiscal_number: saleFiscalNumber,
        })
        const fiscalResult = response.intent.fiscal_result
        fiscalReturnNum = fiscalResult?.ReceiptFiscalNum
          || fiscalResult?.ReceiptLocalNum
          || response.data?.fiscal_number
          || null
        if (fiscalResult?.OfflineMode) {
          toast.warning('ПРРО в режимі офлайн — чек повернення буде дореєстровано автоматично')
        }
        window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
      } else {
        const result = await returnApi.create(returnBody, operationId)
        setConfirmedReturn(result.data)
        fiscalReturnNum = result.data?.fiscal_number ?? null
      }

      returnAttemptRef.current = null
      setFiscalRecovery(null)
      setReturnFiscalNumber(fiscalReturnNum)
      toast.success('Повернення оформлено')
      setDone(true)
    } catch (err) {
      const recovery = parseFiscalIntentUnknown(err)
      if (recovery) {
        setFiscalRecovery(recovery)
        toast.error('Не повторюйте повернення: спочатку перевірте чек у Cashalot')
      } else {
        toast.error(err instanceof Error ? err.message : 'Помилка оформлення повернення')
      }
    } finally {
      submitBusy.current = false
      try { setPendingReturn(returnApi.hasPending()) } catch { setPendingReturn(true) }
      setSubmitting(false)
    }
  }

  async function refreshUnresolvedReturns(preferredOperationId?: string) {
    const desktop = desktopBridge()
    const cashierId = session?.user?.id
    if (!desktop || !cashierId) return
    const items = await desktop.fiscal.listUnresolvedReturns({ cashier_id: cashierId })
    setUnresolvedReturns(items)
    setSelectedUnresolvedId((current) => {
      const preferred = preferredOperationId ?? current
      return preferred && items.some((item) => item.operation_id === preferred)
        ? preferred
        : items[0]?.operation_id ?? null
    })
  }

  async function retryStartupRecovery() {
    if (startupRecoveryLoading || submitBusy.current) return
    setStartupRecoveryLoading(true)
    try { await refreshUnresolvedReturns(); setStartupRecoveryError('') }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Перевірка поки недоступна') }
    finally { setStartupRecoveryLoading(false) }
  }

  async function resumeUnresolvedReturn(intent: DesktopUnresolvedFiscalReturnIntent) {
    const desktop = desktopBridge()
    const cashierId = session?.user?.id
    if (!desktop || !cashierId) {
      toast.error('Відновлення доступне лише авторизованому касиру в локальній програмі')
      return
    }
    setStartupRecoveryBusy(true)
    try {
      const result = await desktop.fiscal.resumeReturn(intent.operation_id, {
        cashier_id: cashierId,
      })
      if (result.intent.state !== 'completed') {
        throw new Error('Повернення ще не завершено')
      }
      window.dispatchEvent(new Event('forsage:desktop-sync-requested'))
      toast.success(
        intent.state === 'fiscalized'
          ? 'Фіскальне повернення безпечно збережено у локальній базі'
          : 'Повернення продовжено та завершено',
      )
      setStartupRecoveryText('')
      await refreshUnresolvedReturns()
    } catch (error) {
      const recovery = parseFiscalIntentUnknown(error)
      toast.error(recovery
        ? 'Не повторюйте повернення. Перевірте його результат у Cashalot'
        : error instanceof Error
          ? error.message
          : 'Не вдалося продовжити повернення')
      await refreshUnresolvedReturns(intent.operation_id).catch(() => undefined)
    } finally {
      setStartupRecoveryBusy(false)
    }
  }

  async function resolveStartupUnknownReturn(intent: DesktopUnresolvedFiscalReturnIntent) {
    const desktop = desktopBridge()
    const cashierId = session?.user?.id
    if (!desktop || !cashierId) {
      toast.error('Розблокування доступне лише авторизованому касиру')
      return
    }
    setStartupRecoveryBusy(true)
    try {
      await desktop.fiscal.resolveUnknownReturn(intent.operation_id, {
        cashier_id: cashierId,
        cashalot_checked: true,
        confirmed_by: cashierId,
        reason: 'Касир перевірив Cashalot і підтвердив, що чек повернення не зареєстровано',
      })
      setStartupRecoveryText('')
      toast.success('Результат перевірено. Тепер повернення можна безпечно продовжити')
      await refreshUnresolvedReturns(intent.operation_id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося розблокувати повернення')
    } finally {
      setStartupRecoveryBusy(false)
    }
  }

  async function cancelPreparedReturn(intent: DesktopUnresolvedFiscalReturnIntent) {
    const desktop = desktopBridge()
    const cashierId = session?.user?.id
    if (!desktop || !cashierId || intent.state !== 'prepared') return
    const confirmed = window.confirm(
      'Скасувати підготовлене повернення? Воно ще не передавалося у Cashalot. Ця дія не змінить гроші та залишки.',
    )
    if (!confirmed) return
    setStartupRecoveryBusy(true)
    try {
      await desktop.fiscal.cancelPreparedReturn(intent.operation_id, {
        cashier_id: cashierId,
        confirmed_by: cashierId,
        reason: 'Касир скасував підготовлене повернення до передачі у Cashalot',
      })
      setStartupRecoveryText('')
      toast.success('Підготовлене повернення скасовано. Гроші та залишки не змінювалися')
      await refreshUnresolvedReturns()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося скасувати повернення')
      await refreshUnresolvedReturns(intent.operation_id).catch(() => undefined)
    } finally {
      setStartupRecoveryBusy(false)
    }
  }

  async function resolveFiscalReturnRecovery() {
    if (!fiscalRecovery) return
    const desktop = desktopBridge()
    const confirmedBy = session?.user?.id
    if (!desktop || !confirmedBy) {
      toast.error('Розблокування доступне лише авторизованому касиру в локальній програмі')
      return
    }
    setResolvingFiscal(true)
    try {
      await desktop.fiscal.resolveUnknownReturn(fiscalRecovery.operationId, {
        cashier_id: confirmedBy,
        cashalot_checked: true,
        confirmed_by: confirmedBy,
        reason: 'Касир перевірив Cashalot і підтвердив, що чек повернення не зареєстровано',
      })
      setFiscalRecovery(null)
      setFiscalRecoveryText('')
      toast.success('Повернення розблоковано. Тепер можна повторити його оформлення')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося розблокувати повернення')
    } finally {
      setResolvingFiscal(false)
    }
  }

  function reset() {
    if (submitBusy.current) return
    requestVersion.current++
    setConfirmedReturn(null)
    setDone(false)
    returnAttemptRef.current = null
    setFiscalRecovery(null)
    setFiscalRecoveryText('')
    setFound(null)
    setSaleItems([])
    setSelected([])
    setSaleNumber('')
    setCandidates([])
    setCandidateHint('')
    setSearching(false)
    setLoadingItems(false)
    setReason('')
    setDebt({ balance: 0, limit: 0 })
    setFiscalSale(false)
    setReasonNote('')
    setMethod('cash')
    setGlobalCondition('good')
    setStockAction('return_to_stock')
    setSaleFiscalNumber(null)
    setReturnFiscalNumber(null)
    setStep(1)
  }

  async function checkPendingReturn() {
    if (submitBusy.current) return
    submitBusy.current = true; setCheckingReturn(true)
    try {
      const saved = await returnApi.checkPending()
      setPendingReturn(false)
      if (saved) { setConfirmedReturn(saved); setDone(true); toast.success('Повернення вже збережене. Повторної видачі грошей не виконано.') }
      else toast.success('Незавершена спроба не проведена. Можна оформити повернення.')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не вдалося перевірити повернення') }
    finally { submitBusy.current = false; setCheckingReturn(false) }
  }

  async function startExchangeOrder() {
    if (!exchangeOrderId) return
    try {
      const { data: order } = await orderApi.get(exchangeOrderId, { silent: true })
      const replacements = activeItems.map((returnedItem) => {
        const sourceItem = order.items.find((item) => item.product_id === returnedItem.product_id)
        return {
          name: sourceItem?.name ?? returnedItem.product_name,
          sku: sourceItem?.sku ?? returnedItem.sku,
          product_id: returnedItem.product_id,
          supplier_id: sourceItem?.supplier_id ?? null,
          source_type: sourceItem?.source_type ?? 'warehouse' as const,
          item_type: sourceItem?.item_type ?? 'product' as const,
          buy_price: sourceItem?.buy_price ?? 0,
          sell_price: sourceItem?.sell_price ?? returnedItem.unit_price,
          qty: returnedItem.qty,
          expected_date: sourceItem?.expected_date ?? null,
        }
      })
      const { data: exchangeOrder } = await orderApi.createExchange(order, replacements, { silent: true })
      navigate('/orders/' + exchangeOrder.id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося створити замовлення на заміну')
    }
  }

  // ===== DONE STATE =====
  if (done) {
    return (
      <Layout title="Повернення" onBack={leaveReturn}>
        <Card className="max-w-md text-center py-10 mx-auto">
          <RotateCcw size={40} className="text-green-500 mx-auto mb-3" />
          <p className="text-lg font-semibold text-gray-900 mb-1">Повернення оформлено</p>
          <p className="text-gray-500 text-sm mb-2">
            {'Повернуто позицій: ' + (confirmedReturn?.return_items?.length ?? activeItems.length) + ', сума: ' + formatMoney(confirmedReturn?.refund_kopecks ?? totalRefund)}
          </p>
          <p className="text-gray-500 text-sm mb-2">
            {confirmedReturn ? STOCK_ACTION_LABELS[confirmedReturn.stock_action as StockAction] : ITEM_CONDITION_LABELS[globalCondition] + ' → ' + STOCK_ACTION_LABELS[stockAction]}
          </p>
          <p className="text-gray-500 text-sm mb-2">
            {confirmedReturn?.bank_remainder
              ? `Зменшено борг на ${formatMoney(confirmedReturn.refund_kopecks - confirmedReturn.bank_remainder)} · записано повернення ${confirmedReturn.bank_method === 'card' ? 'на картку' : 'переказом'} ${formatMoney(confirmedReturn.bank_remainder)}. Готівку не видавати.`
              : confirmedReturn?.cash_remainder
              ? `Зменшено борг на ${formatMoney(confirmedReturn.refund_kopecks - confirmedReturn.cash_remainder)} · видати готівкою ${formatMoney(confirmedReturn.cash_remainder)}`
              : confirmedReturn?.refund_method === 'terminal' && confirmedReturn.bank_method
              ? 'Повернення ' + (confirmedReturn.bank_method === 'transfer' ? 'переказом' : 'на картку')
              : REFUND_METHOD_LABELS[confirmedReturn?.refund_method ?? method]}
          </p>
          {!!confirmedReturn?.bonus_refunded && <p>Відновлено бонусів на {formatMoney(confirmedReturn.bonus_refunded)}</p>}
          {returnFiscalNumber && (
            <p className="text-gray-500 text-sm mb-2">
              {'Фіскальний чек повернення: ' + returnFiscalNumber}
            </p>
          )}
          <div className="mb-4" />
          <div className="flex flex-col sm:flex-row justify-center gap-2">
            {exchangeOrderId && activeItems.length > 0 && (
              <Button onClick={startExchangeOrder}>Створити замовлення на заміну</Button>
            )}
            <Button variant={exchangeOrderId ? 'secondary' : 'primary'} onClick={reset}>Нове повернення</Button>
            <Button variant="secondary" onClick={leaveReturn}>До попереднього списку</Button>
          </div>
        </Card>
      </Layout>
    )
  }

  // ===== MAIN FORM =====
  return (
    <Layout title="Повернення" onBack={cameFromElsewhere ? leaveReturn : undefined}>
      {pendingReturn && <Card className="mb-4 max-w-4xl border-amber-300">
        <p role="alert" className="mb-3 text-sm text-amber-800">Є спроба повернення без підтвердженого результату. Перевірте її перед новою операцією; гроші повторно не видавайте.</p>
        <Button type="button" loading={checkingReturn} onClick={checkPendingReturn}>Перевірити повернення</Button>
      </Card>}
      {startupRecoveryError && <Card className="mb-4 max-w-4xl border-amber-300">
        <p role="alert" className="mb-3 text-sm text-amber-800">{startupRecoveryError}</p>
        <Button type="button" loading={startupRecoveryLoading} onClick={retryStartupRecovery}>Перевірити попередні повернення</Button>
      </Card>}
      <fieldset disabled={submitting || pendingReturn || checkingReturn || startupRecoveryLoading || !!startupRecoveryError || !!fiscalRecovery || unresolvedReturns.length > 0} className="max-w-4xl space-y-4">

        {/* STEP 1: Search sale */}
        <Card>
          <h3 className="font-semibold text-gray-800 mb-3">Крок 1 — Знайдіть чек</h3>
          <form onSubmit={handleSearch} className="flex gap-3">
            <Input
              value={saleNumber}
              onChange={(e) => setSaleNumber(e.target.value)}
              placeholder="Чек, товар, артикул, телефон або прізвище"
              className="flex-1"
              data-return-search
              autoFocus
            />
            <Button type="submit" loading={searching} variant="secondary">
              <Search size={16} />
              Знайти
            </Button>
          </form>

          {candidates.length > 0 && <ReturnCandidates sales={candidates} total={searched.total} query={searched.query} hint={candidateHint} onSelect={(sale) => void selectSale(sale)} />}

          {found && (
            <div
              className={
                'mt-3 rounded-xl px-4 py-3 border text-sm font-medium ' +
                (found.status === 'returned'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-blue-50 border-blue-200 text-blue-700')
              }
            >
              {found.status === 'returned'
                ? '⛔ Чек #' + found.sale_number + ' вже повністю повернуто'
                : 'Чек #' + found.sale_number + ' — сума: ' + formatMoney(found.total) + ' (' + saleItems.length + ' поз.)'}
            </div>
          )}
          {found && found.status !== 'returned' && saleAgeDays !== null && returnDays > 0 && saleAgeDays > returnDays && (
            <div className="mt-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
              Чек оформлено {saleAgeDays} дн. тому — строк повернення ({returnDays} дн.) минув
            </div>
          )}
          {found && depositItems.length > 0 && (
            <div className="mt-2 space-y-2 rounded-xl border border-yellow-300 bg-yellow-50 px-4 py-3">
              <p className="text-sm font-semibold text-yellow-900">Застава за стару деталь</p>
              {depositItems.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-yellow-900">
                  <span>{item.product_name} — {formatMoney(item.core_deposit_total ?? 0)}</span>
                  <Button type="button" size="sm" variant="outline" loading={depositBusyId === item.id}
                    disabled={depositBusyId !== null || submitting} onClick={() => void refundDeposit(item)}>
                    Повернути заставу
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* STEP 2: Select items */}
        {step >= 2 && found && found.status !== 'returned' && (
          <Card>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-gray-800">Крок 2 — Виберіть товари для повернення</h3>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => toggleSelectAll(true)}>Всі</Button>
                <Button size="sm" variant="ghost" className="whitespace-nowrap" onClick={() => toggleSelectAll(false)}>Зняти всі</Button>
              </div>
            </div>

            {loadingItems ? (
              <p className="text-gray-400 text-sm text-center py-4">Завантаження...</p>
            ) : selected.length === 0 ? (
              <div className="text-center py-6 text-gray-400">
                <Package size={32} className="mx-auto mb-2 opacity-30" />
                <p className="text-sm">Всі позиції вже повернуто</p>
              </div>
            ) : (
              <div className="space-y-2 md:max-h-96 md:overflow-y-auto">
                {selected.map((item) => {
                  const origItem = saleItems.find((si) => si.id === item.id)
                  const alreadyReturned = origItem?.already_returned_qty ?? 0
                  const isFullyReturned = item.available_qty <= 0
                  return (
                    <div
                      key={item.id}
                      className={
                        'flex flex-wrap items-center gap-3 p-3 rounded-xl border ' +
                        ((parseReturnQuantity(item.qty) ?? 0) > 0
                          ? 'bg-yellow-50 border-yellow-300'
                          : isFullyReturned
                            ? 'bg-gray-50 border-gray-200 opacity-50'
                            : 'border-gray-200 hover:border-gray-300')
                      }
                    >
                      <div className="min-w-0 flex-[1_1_13rem] [overflow-wrap:anywhere]">
                        <p className="text-base font-medium text-gray-900">{item.product_name}</p>
                        <RefundLinePrice item={item}/>
                        {alreadyReturned > 0 && (
                          <p className="text-sm text-orange-800">
                            {'Вже повернуто: ' + alreadyReturned + ' ' + item.unit}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!isFullyReturned && (
                          <>
                            <input
                              type="number"
                              min="0"
                              step={writeoffQuantityStep(item.unit)}
                              aria-label={'Кількість повернення: ' + item.product_name}
                              max={item.available_qty}
                              value={item.qty}
                              onChange={(e) => updateQty(item.id, e.target.value)}
                              onFocus={(e) => e.target.select()}
                              className="min-h-11 w-20 px-2 py-1 text-base text-center border border-gray-300 rounded-lg"
                            />
                            <span className="text-sm text-slate-600">{'з ' + item.available_qty+' '+item.unit}</span>
                            {(parseReturnQuantity(item.qty) === null || (parseReturnQuantity(item.qty) ?? 0) > item.available_qty) && <span className="text-xs text-red-600">Від 0 до {item.available_qty}; до 3 знаків після коми</span>}
                          </>
                        )}
                        {isFullyReturned && (
                          <Badge color="gray">Повернуто</Badge>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {hasSelection && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {/* 08.12.2026, скарга власника «повернення не виходить провести — немає кнопки»: кнопка «Далі» була без рамки й
                    фону (ghost) і виглядала як підпис. Тепер це помітна основна кнопка. */}
                <Button variant="primary" disabled={invalidQuantity} onClick={() => { setStep(3); setTimeout(() => reasonRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0) }}>
                  {'Далі: Причина і оплата (' + activeItems.length + ' поз.)'}
                </Button>
                <span className="text-sm font-semibold text-gray-700">
                  {'Сума: ' + formatMoney(totalRefund)}
                </span>
              </div>
            )}
          </Card>
        )}

        {/* STEP 3: Reason + condition + stock_action + method */}
        {step >= 3 && hasSelection && (
          <form ref={reasonRef} onSubmit={handleSubmit} className="scroll-mt-4">
            <Card className="space-y-5">
              <h3 className="font-semibold text-gray-800">Крок 3 — Причина та умови</h3>

              {/* Reason */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Причина повернення *</label>
                <div className="grid grid-cols-2 gap-2">
                  {REASONS.map(([value, label]) => (
                    <label
                      key={value}
                      className={
                        'flex items-center gap-2 p-3 rounded-xl border cursor-pointer transition-colors text-sm ' +
                        (reason === value
                          ? 'bg-yellow-50 border-yellow-400'
                          : 'border-gray-200 hover:border-gray-300')
                      }
                    >
                      <input
                        type="radio"
                        name="reason"
                        value={value}
                        checked={reason === value}
                        onChange={() => {
                          setReason(value)
                          if (value === 'defective') { setGlobalCondition('defective'); setStockAction('send_to_supplier') }
                          else if (reason === 'defective') { setGlobalCondition('good'); setStockAction('return_to_stock') }
                        }}
                        className="accent-yellow-500"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>

              {reason === 'other' && (
                <Input
                  label="Уточніть причину *"
                  value={reasonNote}
                  onChange={(e) => setReasonNote(e.target.value)}
                  placeholder="Опишіть причину..."
                  required
                />
              )}

              {/* Condition — СТАН ТОВАРУ */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Стан товару *</label>
                <div className="space-y-2">
                  {CONDITIONS.map(([value, label]) => {
                    const isDefective = value === 'defective'
                    return (
                      <label
                        key={value}
                        className={
                          'flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ' +
                          (globalCondition === value
                            ? 'bg-yellow-50 border-yellow-400'
                            : 'border-gray-200 hover:border-gray-300')
                        }
                      >
                        <input
                          type="radio"
                          name="condition"
                          value={value}
                          disabled={reason === 'defective' && value !== 'defective'}
                          checked={globalCondition === value}
                          onChange={() => setGlobalCondition(value as ItemCondition)}
                          className="accent-yellow-500 mt-0.5"
                        />
                        <div>
                          <span className={
                            'text-sm font-medium ' + (isDefective ? 'text-red-600' : 'text-gray-800')
                          }>
                            {label}
                          </span>
                          <p className="text-xs text-gray-400 mt-0.5">
                            {CONDITION_DESCRIPTIONS[value]}
                          </p>
                        </div>
                      </label>
                    )
                  })}
                </div>
              </div>

              {/* Stock action — ЩО РОБИТИ З ТОВАРОМ (фільтрується за condition) */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {'Що робити з товаром *'}
                </label>
                {globalCondition === 'defective' && (
                  <div className="flex items-center gap-2 mb-2 text-xs text-amber-600 bg-amber-50 px-3 py-2 rounded-lg">
                    <Info size={14} />
                    {'Брак не можна повернути на склад. Вибір обмежено.'}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {filteredStockActions.map(([value, label]) => {
                    const isWriteOff = value === 'write_off'
                    return (
                      <label
                        key={value}
                        className={
                          'flex items-center gap-2 px-3 py-2 rounded-xl border cursor-pointer transition-colors text-sm ' +
                          (stockAction === value
                            ? 'bg-yellow-50 border-yellow-400'
                            : 'border-gray-200 hover:border-gray-300')
                        }
                      >
                        <input
                          type="radio"
                          name="stock_action"
                          value={value}
                          checked={stockAction === value}
                          onChange={() => setStockAction(value as StockAction)}
                          className="accent-yellow-500"
                        />
                        <span className={isWriteOff ? 'text-red-600' : ''}>{label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>

              {/* Refund method */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Повернення коштів *</label>
                <div className="grid grid-cols-2 gap-2">
                  {METHODS.filter(([value]) => methods.includes(value)).map(([value, label]) => (
                    <label
                      key={value}
                      className={
                        'flex items-center gap-2 p-3 rounded-xl border cursor-pointer transition-colors text-sm ' +
                        (method === value
                          ? 'bg-yellow-50 border-yellow-400'
                          : 'border-gray-200 hover:border-gray-300')
                      }
                    >
                      <input
                        type="radio"
                        name="method"
                        value={value}
                        checked={method === value}
                        onChange={() => setMethod(value)}
                        className="accent-yellow-500"
                      />
                      {value === 'terminal' && bankMethod ? 'Повернення ' + bankLabel : label}
                    </label>
                  ))}
                </div>
              </div>

              {insufficientAfterAdjustment && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
                За цим чеком бракує підтвердженої оплати. Звірте рух боргу. До перевірки гроші не видавайте.
              </p>}
              {!insufficientAfterAdjustment && offset > 0 && <div role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
                <p>Загальний борг клієнта {formatMoney(debt.balance)} · зарахувати {formatMoney(offset)}</p>
                <p>Борг після повернення {formatMoney(debt.balance - offset)}</p>
                <b>{unsupportedSplit ? 'Автоматичний розподіл недоступний. Звірте чек і спосіб оплати. Гроші не видавайте.' :
                  bankRemainder ? `Повернення ${bankLabel} — ${formatMoney(bankRemainder)}. Програма лише фіксує підтвердження банку. Готівку не видавати.` :
                  cashRemainder ? 'Видати готівкою лише ' + formatMoney(cashRemainder) : 'Гроші не видавати'}</b>
              </div>}
              {restoredBonus > 0 && <p role="status">На бонусний баланс повернеться {formatMoney(restoredBonus)}</p>}
              {/* Submit */}
              <div className="flex items-center justify-between pt-2">
                <Button type="button" variant="ghost" onClick={() => setStep(2)}>
                  Назад до вибору позицій
                </Button>
                <Button type="submit" loading={submitting} disabled={invalidQuantity || !reason || unsupportedSplit} icon={<RotateCcw size={16} />} size="lg">
                  {unsupportedSplit ? 'Розподіл недоступний' : bankRemainder ? 'Підтвердити залік та повернення ' + bankLabel : offset > 0 ? 'Зменшити борг на ' + formatMoney(offset) + (cashRemainder ? ' · готівка ' + formatMoney(cashRemainder) : '') : 'Оформити повернення на ' + formatMoney(totalRefund)}
                </Button>
              </div>
            </Card>
          </form>
        )}
      </fieldset>
      {startupRecoveryLoading && unresolvedReturns.length === 0 && (
        <div className="fixed bottom-5 right-5 z-[110] rounded-xl bg-gray-900 px-4 py-3 text-sm text-white shadow-xl">
          Перевіряємо незавершені повернення…
        </div>
      )}
      {selectedUnresolvedReturn && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/80 p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unresolved-return-title"
        >
          <div className="max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-amber-300 bg-white p-4 shadow-2xl sm:p-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 shrink-0 text-amber-600" size={24} />
              <div>
                <h2 id="unresolved-return-title" className="text-xl font-bold text-gray-900">
                  Є незавершене фіскальне повернення
                </h2>
                <p className="mt-1 text-sm leading-6 text-gray-600">
                  Програма відновила операцію після перезапуску. Виберіть її та завершіть
                  безпечну дію — повторного списання грошей або зміни залишків не буде.
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.4fr)]">
              <div className="max-h-72 space-y-2 overflow-y-auto rounded-xl bg-gray-50 p-2">
                {unresolvedReturns.map((intent) => {
                  const selectedIntent = intent.operation_id === selectedUnresolvedReturn.operation_id
                  const stateLabel = intent.state === 'prepared'
                    ? 'Підготовлено'
                    : intent.state === 'fiscalized'
                      ? 'Чек уже зареєстровано'
                      : 'Результат невідомий'
                  return (
                    <button
                      key={intent.operation_id}
                      type="button"
                      onClick={() => {
                        setSelectedUnresolvedId(intent.operation_id)
                        setStartupRecoveryText('')
                      }}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        selectedIntent
                          ? 'border-amber-500 bg-amber-50'
                          : 'border-gray-200 bg-white hover:border-gray-300'
                      }`}
                    >
                      <span className="block font-semibold text-gray-900">
                        {intent.sale_number ? `Чек ${intent.sale_number}` : 'Повернення'}
                      </span>
                      <span className="mt-1 block text-xs font-medium text-amber-700">
                        {stateLabel}
                      </span>
                      <span className="mt-1 block text-sm text-gray-600">
                        {formatMoney(intent.refund_kopecks)} · {intent.item_count} поз.
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="rounded-xl border border-gray-200 p-4">
                <div className="grid gap-2 text-sm sm:grid-cols-2">
                  <p>
                    <span className="text-gray-500">Продаж:</span>{' '}
                    <strong>{selectedUnresolvedReturn.sale_number ?? 'номер недоступний'}</strong>
                  </p>
                  <p>
                    <span className="text-gray-500">Сума:</span>{' '}
                    <strong>{formatMoney(selectedUnresolvedReturn.refund_kopecks)}</strong>
                  </p>
                  <p>
                    <span className="text-gray-500">Спосіб:</span>{' '}
                    <strong>
                      {REFUND_METHOD_LABELS[selectedUnresolvedReturn.refund_method as RefundMethod]
                        ?? selectedUnresolvedReturn.refund_method}
                    </strong>
                  </p>
                  <p>
                    <span className="text-gray-500">Створено:</span>{' '}
                    <strong>{new Date(selectedUnresolvedReturn.created_at).toLocaleString('uk-UA')}</strong>
                  </p>
                </div>
                <p className="mt-3 break-all rounded-lg bg-gray-50 p-2 text-xs text-gray-500">
                  Операція: {selectedUnresolvedReturn.operation_id}
                </p>

                {selectedUnresolvedReturn.state === 'prepared' && (
                  <div className="mt-5 space-y-3">
                    <p className="rounded-xl bg-blue-50 p-3 text-sm leading-6 text-blue-800">
                      Повернення ще не надсилалося у Cashalot. Його можна продовжити або
                      скасувати без зміни грошей і складських залишків.
                    </p>
                    <button
                      type="button"
                      disabled={startupRecoveryBusy}
                      onClick={() => resumeUnresolvedReturn(selectedUnresolvedReturn)}
                      className="w-full rounded-xl bg-yellow-400 px-4 py-3 font-bold text-black disabled:opacity-40"
                    >
                      {startupRecoveryBusy ? 'Зачекайте…' : 'Продовжити повернення'}
                    </button>
                    <button
                      type="button"
                      disabled={startupRecoveryBusy || !selectedUnresolvedReturn.can_cancel}
                      onClick={() => cancelPreparedReturn(selectedUnresolvedReturn)}
                      className="w-full rounded-xl border border-red-300 px-4 py-3 font-semibold text-red-700 disabled:opacity-40"
                    >
                      Скасувати підготовлене повернення
                    </button>
                  </div>
                )}

                {selectedUnresolvedReturn.state === 'fiscalized' && (
                  <div className="mt-5 space-y-3">
                    <p className="rounded-xl bg-green-50 p-3 text-sm leading-6 text-green-800">
                      Чек повернення вже зареєстровано у Cashalot. Програма тільки дозапише
                      його у локальну базу — повторного звернення до ПРРО не буде.
                    </p>
                    <button
                      type="button"
                      disabled={startupRecoveryBusy}
                      onClick={() => resumeUnresolvedReturn(selectedUnresolvedReturn)}
                      className="w-full rounded-xl bg-green-600 px-4 py-3 font-bold text-white disabled:opacity-40"
                    >
                      {startupRecoveryBusy ? 'Завершуємо…' : 'Завершити локальне збереження'}
                    </button>
                  </div>
                )}

                {(selectedUnresolvedReturn.state === 'unknown'
                  || selectedUnresolvedReturn.state === 'fiscalizing') && (
                  <div className="mt-5">
                    <p className="rounded-xl bg-red-50 p-3 text-sm leading-6 text-red-800">
                      Не повторюйте і не скасовуйте повернення. Спочатку відкрийте Cashalot
                      та перевірте, чи існує чек повернення.
                      {selectedUnresolvedReturn.last_error
                        ? ` Причина зупинки: ${selectedUnresolvedReturn.last_error}`
                        : ''}
                    </p>
                    <p className="mt-4 text-sm font-semibold text-gray-900">
                      Якщо чека в Cashalot немає, введіть «ЧЕКА НЕМАЄ»
                    </p>
                    <input
                      autoFocus
                      value={startupRecoveryText}
                      onChange={(event) => setStartupRecoveryText(event.target.value)}
                      placeholder="ЧЕКА НЕМАЄ"
                      className="mt-2 w-full rounded-xl border border-gray-300 px-4 py-3 outline-none focus:border-yellow-500"
                    />
                    <button
                      type="button"
                      disabled={startupRecoveryBusy
                        || startupRecoveryText.trim().toUpperCase() !== 'ЧЕКА НЕМАЄ'}
                      onClick={() => resolveStartupUnknownReturn(selectedUnresolvedReturn)}
                      className="mt-3 w-full rounded-xl bg-yellow-400 px-4 py-3 font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {startupRecoveryBusy
                        ? 'Зберігаємо перевірку…'
                        : 'Я перевірив: чека немає'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {fiscalRecovery && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl border border-red-400 bg-white p-6 shadow-2xl">
            <h2 className="text-xl font-bold text-red-700">Не повторюйте повернення</h2>
            <p className="mt-3 text-sm leading-6 text-gray-700">
              Перевірте в Cashalot, чи був створений чек повернення. Автоматичний повтор
              заблоковано, щоб клієнт не отримав гроші двічі.
            </p>
            <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
              {fiscalRecovery.message}
            </p>
            <p className="mt-2 break-all text-xs text-gray-500">
              Операція: {fiscalRecovery.operationId}
            </p>
            <p className="mt-5 text-sm font-semibold text-gray-900">
              Якщо чека повернення в Cashalot немає, введіть «ЧЕКА НЕМАЄ»
            </p>
            <input
              autoFocus
              value={fiscalRecoveryText}
              onChange={(event) => setFiscalRecoveryText(event.target.value)}
              placeholder="ЧЕКА НЕМАЄ"
              className="mt-3 w-full rounded-xl border border-gray-300 px-4 py-3 outline-none focus:border-yellow-500"
            />
            <button
              type="button"
              disabled={resolvingFiscal || fiscalRecoveryText.trim().toUpperCase() !== 'ЧЕКА НЕМАЄ'}
              onClick={resolveFiscalReturnRecovery}
              className="mt-3 w-full rounded-xl bg-yellow-400 px-4 py-3 font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
            >
              {resolvingFiscal ? 'Перевіряємо...' : 'Я перевірив: чека немає, розблокувати'}
            </button>
          </div>
        </div>
      )}
    </Layout>
  )
}
