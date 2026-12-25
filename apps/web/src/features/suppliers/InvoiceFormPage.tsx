import { automaticInvoicePrice, bulkInvoicePrice, hasManualPrice, manualInvoicePrice, manualPriceProblem } from './invoiceManualPrice'
import { invoicePriceProblem, unsafeUnitPrice } from './receivingReview'
import { announceInvoiceArrival } from '@/features/orders/OrderArrivalModal'
import { InvoiceTableHead, InvoiceTableRow } from './InvoiceTableRow'
import { InvoicePhoneRow } from './InvoicePhoneRow'
import { InvoicePaymentCard } from './InvoicePaymentCard'
import type { InvoiceRowApi } from './invoiceRowApi'
import { appendInvoiceRows, draftFromSearch } from './invoiceRowsAppend'
import { rowAfterCardSaved } from './invoiceRowCardModel'
import { useAiInvoiceMatching } from './useAiInvoiceMatching'
import { bindInvoiceCandidate, invoiceMatchProblems, type InvoiceCandidate } from './aiInvoiceMatching'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import { invoicePaymentPlan, invalidInvoicePrice } from './invoiceMoney'
import { ADVANCE_NOTE, advanceSplit, useSupplierAdvance } from './supplierAdvance'
import { InvoiceSubmitBar } from './InvoiceSubmitBar'
import type { InvoiceFundSource, InvoicePaymentMethod, LineItem, SupplyInvoiceDraftData, SupplyInvoiceLocalDraft } from './invoiceFormModel'
import { orderedPartToInvoiceItem, InvoiceImportMatchError, supplyInvoiceDraftKey, cleanImportCell, clearSupplyInvoiceDraft, draftFromServerInvoice, duplicateProductMessage, findExactProductForQuery, hasSupplyInvoiceDraftContent, invoiceItemsToLineItems, isDuplicateProductError, kopecksForForm, loadSupplyInvoiceDraft, makeDraftItem, makeLineKey, newestSupplyInvoiceDraft, normalizeBarcodeValue, normalizeExactInvoiceProductName, normalizeInvoiceUnit, normalizeSkuValue, parseDecimalInput, parseMoneyToKopecks, persistSupplyInvoiceDraft, retailFromLocalGrid } from './invoiceFormModel'
import { useState, useEffect, useRef, useMemo } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { supplierApi } from './supplierApi'
import { invoiceProductBase, invoiceLineRetailProblem, invoiceProblemQuestion, invoicePurchaseJump } from './invoiceFormModel'
import { findInvoiceIdentifierConflicts, receivingErrorText } from './invoiceIdentifierConflicts'
import { isMissingInvoiceError } from './invoiceDraftStore'
import { cancelStoredInvoiceDraft } from './invoiceDraftCancellation'
import { InvoiceSupplierPicker } from './InvoiceSupplierPicker'
import { supplierNameKey } from './supplierKeyboardChoice'
import { InvoiceVersionConflict } from './InvoiceVersionConflict'
import { InvoicePriceGuard } from './invoicePriceGuard'
import type { SupplyInvoice } from '@/types/supplier'
import { productApi } from '@/features/products/productApi'
import { pricingApi } from '@/features/admin/pricingApi'
import { adminApi } from '@/features/admin/adminApi'
import type { Product } from '@/types/product'
import { Layout } from '@/components/Layout'
import { Button, Input, Card, Modal } from '@/components/ui'
import { AddLineButton } from '@/components/ui/AddLineButton'
import { toast } from '@/components/ui/Toast'
import { visibleSku } from '@/features/products/visibleSku'
import { shiftApi } from '@/features/pos/shiftApi'
import { formatMoney } from '@/lib/utils'
import { desktopBridge, desktopProductToProduct } from '@/lib/desktopBridge'
import { resolveCachedInvoiceProduct } from './invoiceProductCache'
// 03.12.2026: привʼязка рядка до картки — окремим модулем (її бере й червона плашка рядка).
import { bindProductToRow } from './invoiceRowBinding'
import { captureInvoiceQuantities, nextInvoiceItems } from './invoiceQuantityGuard'
import { focusInvoiceLine, type InvoiceRowField } from './invoiceLineFocus'
import { OrderPartSuggestions } from '@/features/orders/OrderPartSuggestions'
import { prepareInvoiceClipboard, supplyRowsToInvoiceItems } from './invoiceImportInput'
import { INVOICE_FILE_ACCEPT, readInvoiceFile, type InvoiceFile } from './invoiceFileRead'
import { InvoiceImportModal } from './InvoiceImportModal'
import { scanFitsLine } from './invoiceScanMatch'
import { useStaffRights } from '@/lib/staffRights'
import Papa from 'papaparse'

export default function InvoiceFormPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { open, back, returnTo } = useViewNavigation('/suppliers/invoices')
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const isEdit = Boolean(id)
  const preSelectedSupplier = searchParams.get('supplier_id') ?? ''
  const cloneId = searchParams.get('clone')
  // «Скасувати і редагувати копію»: це та сама накладна постачальника — номер і нотатки лишаються (24.12.2026).
  const cloneKeepsHeader = searchParams.get('edit') === '1'
  const freshToken = searchParams.get('fresh') ?? ''
  const requestedResumeKey = searchParams.get('resume') ?? ''
  const resumeDraftKey = requestedResumeKey.startsWith('forsage:supply-invoice:')
    ? requestedResumeKey
    : ''
  const invoiceDraftKey = useMemo(() => {
    if (resumeDraftKey) return resumeDraftKey
    if (isEdit && id) return supplyInvoiceDraftKey('edit-' + id)
    if (cloneId) return supplyInvoiceDraftKey('clone-' + cloneId)
    if (freshToken) return supplyInvoiceDraftKey('fresh-' + freshToken)
    return supplyInvoiceDraftKey('new')
  }, [cloneId, freshToken, id, isEdit, resumeDraftKey])
  const invoiceDraftReadyRef = useRef(false)
  const invoiceSubmitRef = useRef(false)
  // Після проведення/скасування більше не записуємо чернетку при виході.
  const invoiceDraftPersistenceDisabledRef = useRef(false)
  const serverDraftIdRef = useRef<string | null>(isEdit && id ? id : null)
  const baseRevisionRef = useRef<string | undefined>(undefined)
  const commitInvoiceIdRef = useRef<string | undefined>(undefined)
  const [versionConflict, setVersionConflict] = useState<SupplyInvoice | null>(null)
  const invoiceFormRef = useRef<HTMLFormElement>(null)

  const [supplierId, setSupplierId] = useState(preSelectedSupplier)
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [items, setItemsState] = useState<LineItem[]>([])
  const [serverDraftId, setServerDraftId] = useState<string | null>(isEdit && id ? id : null)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(isEdit)
  // A stored draft has the same capabilities as a new draft. A posted/cancelled
  // conflict is kept visible for recovery, but must never become an editable copy.
  const canEditDraft = !loading && (!versionConflict || versionConflict.status === 'draft')
  const [productSearch, setProductSearch] = useState('')
  const [productResults, setProductResults] = useState<Product[]>([])
  const [problemLineKey, setProblemLineKey] = useState<string | null>(null)
  // Причина лишається під рядком: спливаюче повідомлення зникає, а без причини рядок не виправити.
  const [problemLineMessage, setProblemLineMessage] = useState('')

  // Порівняння закупівельних цін постачальників по доданих товарах
  const [supplierPrices, setSupplierPrices] = useState<Record<string, Array<{ supplier_id: string; supplier_name: string; price: number; date: string }>>>({})
  const [quickPercents, setQuickPercents] = useState<number[]>([])
  const [supplierModal, setSupplierModal] = useState(false)
  const [newSupplierName, setNewSupplierName] = useState('')
  const [supplierQuery, setSupplierQuery] = useState('')
  const [newSupplierPhone, setNewSupplierPhone] = useState('')
  const [creatingSupplier, setCreatingSupplier] = useState(false)
  const [categoryTargets, setCategoryTargets] = useState<string[] | null>(null)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [creatingCategory, setCreatingCategory] = useState(false)
  const categoryBusyRef = useRef(false)
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [importTab, setImportTab] = useState<'manual' | 'file' | 'clipboard'>('manual')
  const [clipboardText, setClipboardText] = useState('')
  // 01.12.2026: файл накладної (Excel, CSV, PDF) відкривається у вікні зіставлення InvoiceImportModal.
  const [invoiceImportFile, setInvoiceImportFile] = useState<InvoiceFile | null>(null)
  const [resolvingImportedProducts, setResolvingImportedProducts] = useState(false)
  const invoiceImportBusyRef = useRef(false)
  const [customPctOpen, setCustomPctOpen] = useState(false)
  const [customPctValue, setCustomPctValue] = useState('')
  const [selectedLineKeys, setSelectedLineKeys] = useState<string[]>([])
  const [bulkCategoryId, setBulkCategoryId] = useState('')
  // Оплата постачальнику
  const [paidAmount, setPaidAmount] = useState('')          // гривні (рядок форми)
  const [cashboxPaidAmount, setCashboxPaidAmount] = useState('') // частина оплати з каси при змішаній оплаті
  const [payFullNow, setPayFullNow] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState<InvoicePaymentMethod>('cash')
  const [fundSource, setFundSource] = useState<InvoiceFundSource>('cashbox')
  const [initialPaymentAvailable, setInitialPaymentAvailable] = useState(!isEdit)
  const [moneyDrafts, setMoneyDrafts] = useState<Record<string, string>>({})
  const moneyOriginalRef = useRef<Record<string, number>>({})
  const priceGuardRef = useRef(new InvoicePriceGuard())
  const pendingPriceRef = useRef(0)
  const [recalculatingPrices, setRecalculatingPrices] = useState(false)
  const itemsRef = useRef(items)
  const invoiceDraftSnapshotRef = useRef<SupplyInvoiceDraftData>({
    supplierId,
    invoiceNumber,
    notes,
    items,
    paidAmount,
    cashboxPaidAmount,
    payFullNow,
    paymentMethod,
    fundSource,

    serverInvoiceId: serverDraftId,
  })

  // One synchronous source for edits, scans, imports, autosave and submission.
  // A separate manual-quantity cache used to overwrite later additions/scans.
  function setItems(update: React.SetStateAction<LineItem[]>) {
    const next = nextInvoiceItems(itemsRef.current, update)
    itemsRef.current = next
    invoiceDraftSnapshotRef.current = { ...invoiceDraftSnapshotRef.current, items: next }
    setItemsState(next)
  }

  useEffect(() => {
    invoiceDraftSnapshotRef.current = {
      supplierId,
      invoiceNumber,
      notes,
      items: itemsRef.current,
      paidAmount,
      cashboxPaidAmount,
      payFullNow,
      paymentMethod,
      fundSource,

      serverInvoiceId: serverDraftIdRef.current,
      baseRevision: baseRevisionRef.current,
      commitInvoiceId: commitInvoiceIdRef.current,
    }
  }, [supplierId, invoiceNumber, notes, items, paidAmount, cashboxPaidAmount, payFullNow, paymentMethod, fundSource, serverDraftId])

  const aiMatching = useAiInvoiceMatching(items, setItems)
  // Довідник перевірки рядків будується у фоні одразу при відкритті накладної — перша перевірка теж миттєва.
  useEffect(() => { void desktopBridge()?.supply?.prewarmInvoiceCheck?.().catch(() => {}) }, [])
  function setAiRowUnit(rowKey: string, unit: string) {
    setItems(current => current.map(item => item.client_key === rowKey ? { ...item, unit } : item))
  }
  function chooseAiProduct(rowKey: string, product: InvoiceCandidate | null) {
    setItems(current => current.map(item => {
      if (item.client_key !== rowKey || !item.ai_review) return item
      return product ? bindInvoiceCandidate(item, product)
        : { ...item, product_id: undefined, product_base: undefined, manual_retail: undefined, is_new: true, ai_review: { ...item.ai_review, choice: 'new' } }
    }))
  }
  function applySupplyInvoiceDraft(draft: SupplyInvoiceLocalDraft, fallbackSupplier = preSelectedSupplier) {
    priceGuardRef.current.prune([])
    moneyOriginalRef.current = {}
    setMoneyDrafts({})
    baseRevisionRef.current = draft.baseRevision
    commitInvoiceIdRef.current = draft.commitInvoiceId
    setSupplierId(draft.supplierId || fallbackSupplier)
    setInvoiceNumber(draft.invoiceNumber)
    setNotes(draft.notes)
    setItems(draft.items)
    setPaidAmount(draft.paidAmount)
    setCashboxPaidAmount(draft.cashboxPaidAmount ?? '')
    setPayFullNow(draft.payFullNow === true)
    setPaymentMethod(draft.paymentMethod)
    setFundSource(draft.fundSource)

    const draftId = draft.serverInvoiceId || (isEdit && id ? id : null)
    serverDraftIdRef.current = draftId
    setServerDraftId(draftId)
  }

  useEffect(() => {
    const draftId = isEdit && id ? id : serverDraftId
    serverDraftIdRef.current = draftId
  }, [id, isEdit, serverDraftId])

  useEffect(() => {
    if (isEdit || cloneId) return
    invoiceDraftReadyRef.current = false
    invoiceDraftPersistenceDisabledRef.current = false
    setVersionConflict(null)
    commitInvoiceIdRef.current = undefined
    let cancelled = false
    let readyTimer: number | null = null
    const markReady = () => {
      readyTimer = window.setTimeout(() => { invoiceDraftReadyRef.current = true }, 0)
    }
    const localDraft = loadSupplyInvoiceDraft(invoiceDraftKey)
    if (localDraft) {
      applySupplyInvoiceDraft(localDraft, preSelectedSupplier)
      toast.success('Чернетку накладної відновлено')
    }
    if (desktopBridge() && localDraft?.serverInvoiceId) {
      supplierApi.getInvoice(localDraft.serverInvoiceId).then(({ data: invoice }) => {
        if (cancelled) return
        if (invoice.status !== 'draft') {
          setVersionConflict(invoice)
          setInitialPaymentAvailable(false)
          return
        }
        setInitialPaymentAvailable(Number(invoice.paid_amount ?? 0) <= 0)
        if (invoice.edit_revision && localDraft.baseRevision !== invoice.edit_revision) setVersionConflict(invoice)
      }).catch(() => {
        if (!cancelled) toast.warning('Пов’язану накладну не вдалося відкрити. Чернетку збережено; її можна скасувати.')
      }).finally(() => { if (!cancelled && !invoiceDraftPersistenceDisabledRef.current) markReady() })
      return () => { cancelled = true; if (readyTimer != null) window.clearTimeout(readyTimer) }
    }
    if (desktopBridge() || freshToken || resumeDraftKey) {
      markReady()
      return () => {
        cancelled = true
        if (readyTimer != null) window.clearTimeout(readyTimer)
      }
    }

    const serverId = localDraft?.serverInvoiceId
    if (serverId) {
      supplierApi.getInvoice(serverId).then((res) => {
        if (cancelled) return
        const serverDraft = draftFromServerInvoice(res.data)
        const draft = desktopBridge() ? localDraft ?? serverDraft : newestSupplyInvoiceDraft(localDraft, serverDraft)
        if (draft) applySupplyInvoiceDraft(draft, preSelectedSupplier)
      }).catch(() => {})
        .finally(() => { if (!cancelled) markReady() })
    } else if (!localDraft) {
      supplierApi.getLatestInvoiceDraft().then((res) => {
        if (cancelled || !res.data) return
        const serverDraft = draftFromServerInvoice(res.data)
        if (serverDraft) {
          applySupplyInvoiceDraft(serverDraft, preSelectedSupplier)
          persistSupplyInvoiceDraft(invoiceDraftKey, serverDraft)
          toast.success('Серверну чернетку накладної відновлено')
        }
      }).catch(() => {})
        .finally(() => { if (!cancelled) markReady() })
    } else {
      markReady()
    }
    return () => {
      cancelled = true
      if (readyTimer != null) window.clearTimeout(readyTimer)
    }
  }, [cloneId, freshToken, invoiceDraftKey, isEdit, preSelectedSupplier, resumeDraftKey])

  useEffect(() => {
    if (!invoiceDraftReadyRef.current || invoiceDraftPersistenceDisabledRef.current) return
    const timer = window.setTimeout(() => {
      persistSupplyInvoiceDraft(invoiceDraftKey, invoiceDraftSnapshotRef.current)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [invoiceDraftKey, supplierId, invoiceNumber, notes, items, paidAmount, cashboxPaidAmount, payFullNow, paymentMethod, fundSource, serverDraftId])

  useEffect(() => {
    if (!invoiceDraftReadyRef.current || invoiceDraftPersistenceDisabledRef.current) return
    if (desktopBridge()) return
    const draft = invoiceDraftSnapshotRef.current
    if (!hasSupplyInvoiceDraftContent(draft)) return
    const timer = window.setTimeout(async () => {
      const current = invoiceDraftSnapshotRef.current
      if (!hasSupplyInvoiceDraftContent(current) || invoiceDraftPersistenceDisabledRef.current) return
      try {
        const res = await supplierApi.saveInvoiceDraft({
          invoice_id: serverDraftIdRef.current,
          supplier_id: current.supplierId || null,
          invoice_number: current.invoiceNumber.trim() || null,
          notes: current.notes.trim() || null,
          total: current.items.reduce((sum, item) => sum + Math.max(0, Math.round(Number(item.total ?? 0))), 0),
          draft_payload: current as unknown as Record<string, unknown>,
        })
        const savedId = res.data?.id
        if (savedId && savedId !== serverDraftIdRef.current) {
          serverDraftIdRef.current = savedId
          setServerDraftId(savedId)
          persistSupplyInvoiceDraft(invoiceDraftKey, { ...current, serverInvoiceId: savedId })
        }
      } catch {
        // Локальна чернетка вже збережена. Якщо сервер тимчасово недоступний,
        // наступна зміна рядка повторить фонове збереження.
      }
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [invoiceDraftKey, supplierId, invoiceNumber, notes, items, paidAmount, paymentMethod, fundSource, serverDraftId])

  useEffect(() => {
    const flushDraft = () => {
      if (!invoiceDraftReadyRef.current || invoiceDraftPersistenceDisabledRef.current) return
      persistSupplyInvoiceDraft(invoiceDraftKey, invoiceDraftSnapshotRef.current)
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushDraft()
    }

    window.addEventListener('pagehide', flushDraft)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', flushDraft)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      flushDraft()
    }
  }, [invoiceDraftKey])

  function moneyKey(index: number, field: 'purchase_price' | 'retail_price') {
    return `${items[index]?.client_key ?? index}:${field}`
  }

  function moneyValue(index: number, field: 'purchase_price' | 'retail_price', kopecks: number) {
    return moneyDrafts[moneyKey(index, field)] ?? kopecksForForm(kopecks)
  }

  function beginMoneyEdit(index: number, field: 'purchase_price' | 'retail_price', kopecks: number, target: HTMLInputElement) {
    moneyOriginalRef.current[moneyKey(index, field)] = kopecks
    // 24.12.2026: самого входу в «Продаж» замало, щоб скасувати розрахунок за сіткою (ціна лишалась 0,00) — його скасовує набір.
    const key = moneyKey(index, field)
    setMoneyDrafts((prev) => ({ ...prev, [key]: prev[key] ?? kopecksForForm(kopecks) }))
    // Одразу, а не через setTimeout: запізніле виділення стирало перші цифри, набрані одразу після кліку («200» ставало «00»).
    target.select()
  }

  function changeMoney(index: number, field: 'purchase_price' | 'retail_price', raw: string) {
    const row = itemsRef.current[index]
    if (row) priceGuardRef.current.invalidate(row.client_key)
    setMoneyDrafts((prev) => ({ ...prev, [moneyKey(index, field)]: raw }))
    if (!invalidInvoicePrice(raw)) updateItem(index, field, parseMoneyInput(raw) ?? 0)
  }

  function pasteMoney(index: number, field: 'purchase_price' | 'retail_price', raw: string) {
    changeMoney(index, field, raw.trim())
  }

  function finishMoneyEdit(index: number, field: 'purchase_price' | 'retail_price') {
    const key = moneyKey(index, field)
    if (invalidInvoicePrice(moneyDrafts[key])) { toast.error(moneyFormatHint); return }
    setMoneyDrafts((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    if (field === 'purchase_price') {
      const draftValue = moneyDrafts[key]
      const purchaseForRecalc = draftValue !== undefined ? parseMoneyToKopecks(draftValue) : itemsRef.current[index]?.purchase_price
      if (purchaseForRecalc !== moneyOriginalRef.current[key] && !unsafeUnitPrice(purchaseForRecalc)) void recalcRetail(index, false, purchaseForRecalc)
      delete moneyOriginalRef.current[key]
    }
  }

  // Завантажуємо постачальників
  useEffect(() => {
    adminApi.getSettings().then((res) => setQuickPercents(res.data.quick_percents || [])).catch(() => {})
    adminApi.listCategories().then((res) => setCategories(res.data)).catch(() => {})
  }, [])

  // Якщо редагування — завантажуємо накладну
  useEffect(() => {
    let cancelled = false
    if (id) {
      invoiceDraftReadyRef.current = false
      invoiceDraftPersistenceDisabledRef.current = false
      setVersionConflict(null)
      setLoading(true)
      supplierApi.getInvoice(id).then((res) => {
        if (cancelled) return
        const inv = res.data
        const localDraft = loadSupplyInvoiceDraft(invoiceDraftKey)
        if (inv.status !== 'draft') {
          if (desktopBridge() && localDraft) {
            applySupplyInvoiceDraft({ ...localDraft, serverInvoiceId: id }, inv.supplier_id ?? '')
            setInitialPaymentAvailable(false)
            setVersionConflict(inv)
            return
          }
          invoiceDraftPersistenceDisabledRef.current = true
          clearSupplyInvoiceDraft(invoiceDraftKey)
          toast.warning('Накладну вже проведено або скасовано. Відкриваю документ без створення копії.')
          navigate(`/suppliers/invoices/${id}`, { replace: true, state: location.state })
          return
        }
        setInitialPaymentAvailable(Number(inv.paid_amount ?? 0) <= 0)
        const serverDraft = draftFromServerInvoice(inv)
        const draft = desktopBridge() ? localDraft ?? serverDraft : newestSupplyInvoiceDraft(localDraft, serverDraft)
        serverDraftIdRef.current = id
        setServerDraftId(id)
        if (draft) {
          applySupplyInvoiceDraft({ ...draft, serverInvoiceId: id }, inv.supplier_id ?? '')
          if (inv.edit_revision && draft.baseRevision !== inv.edit_revision) setVersionConflict(inv)
          toast.success('Чернетку накладної відновлено')
        } else {
          baseRevisionRef.current = inv.edit_revision
          setSupplierId(inv.supplier_id ?? '')
          setInvoiceNumber(inv.invoice_number ?? '')
          setNotes(inv.notes ?? '')
          setItems(invoiceItemsToLineItems(inv))
        }
      }).catch(() => {
        if (cancelled) return
        toast.error('Не вдалось завантажити накладну')
        back()
      }).finally(() => {
        if (cancelled) return
        setLoading(false)
        invoiceDraftReadyRef.current = true
      })
    }
    return () => { cancelled = true }
  }, [id, invoiceDraftKey])

  // Дублювання: /suppliers/invoices/new?clone=<id> — копіюємо постачальника й позиції,
  // номер лишаємо порожнім (новий), статус — чернетка.
  useEffect(() => {
    if (id || !cloneId) return
    let cancelled = false
    setLoading(true)
    invoiceDraftReadyRef.current = false
    supplierApi.getInvoice(cloneId).then((res) => {
      if (cancelled) return
      const inv = res.data
      const serverDraft = draftFromServerInvoice(inv)
      const loadedItems = serverDraft?.items ?? invoiceItemsToLineItems(inv)
      clearSupplyInvoiceDraft(invoiceDraftKey)
      invoiceDraftPersistenceDisabledRef.current = false
      serverDraftIdRef.current = null
      baseRevisionRef.current = undefined
      setVersionConflict(null)
      setServerDraftId(null)
      setSupplierId(inv.supplier_id ?? '')
      setInvoiceNumber(cloneKeepsHeader ? inv.invoice_number ?? '' : '')
      setNotes(cloneKeepsHeader ? inv.notes ?? '' : '')
      setCashboxPaidAmount('')
      setPayFullNow(false)
      setInitialPaymentAvailable(true)
      setPaidAmount('')
      setPaymentMethod('cash')
      setFundSource('cashbox')

      setItems(loadedItems.map((item) => ({ ...item, client_key: makeLineKey() })))
      if (inv.price_review?.length) toast.warning('Перед проведенням копії звірте ціни. ' + inv.price_review.join(', '))
      else toast.success(cloneKeepsHeader ? 'Виправте накладну й проведіть заново' : 'Накладну скопійовано — вкажіть новий номер і проведіть')
    }).catch(() => { if (!cancelled) toast.error('Не вдалось завантажити накладну для копіювання') })
      .finally(() => {
        if (cancelled) return
        setLoading(false)
        invoiceDraftReadyRef.current = true
      })
    return () => { cancelled = true }
  }, [cloneId, cloneKeepsHeader, id, invoiceDraftKey])

  const [productSearchFailed, setProductSearchFailed] = useState(false)
  // Пошук товарів. Ігноруємо запізнілу відповідь попереднього запиту,
  // щоб старі підказки не поверталися після зміни або очищення поля.
  useEffect(() => {
    const query = productSearch.trim()
    setProductSearchFailed(false)
    if (!query) {
      setProductResults([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const res = await productApi.search(query, 200)
        if (!cancelled) setProductResults(res.data)
      } catch {
        if (!cancelled) { setProductResults([]); setProductSearchFailed(true) }
      }
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [productSearch])
  const productSearchCommitRef = useRef(false)
  const productResultListRef = useRef<HTMLDivElement>(null)
  const barcodeOf = (product: Product, query: string) => {
    const code = normalizeBarcodeValue(query)
    return Boolean(code) && [product.barcode, ...(product.additional_barcodes ?? [])].map(normalizeBarcodeValue).includes(code)
  }
  async function handleProductSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' && productResults.length) {
      e.preventDefault()
      productResultListRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
      return
    }
    if (e.key === 'Escape') {
      setProductSearch('')
      setProductResults([])
      return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    const input = e.currentTarget
    await addBySearch(productSearch.trim(), () => input.value.trim())
  }
  /** Знайти й додати товар за набраним або відсканованим. Скан лишає курсор у пошуку: далі — наступний товар (24.12.2026). */
  async function addBySearch(query: string, currentText: () => string) {
    if (!query || productSearchCommitRef.current) return
    productSearchCommitRef.current = true
    const add = (product: Product) => addItem(product, barcodeOf(product, query) ? 'search' : 'qty')
    try {
      const existingResult = findExactProductForQuery(query, productResults)
      if (existingResult) { add(existingResult); return }
      const res = await productApi.search(query, 200)
      if (currentText() !== query) return
      setProductSearchFailed(false)
      const exactResult = findExactProductForQuery(query, res.data)
      if (exactResult) { add(exactResult); return }
      setProductResults(res.data)
      if (res.data.length) toast.warning('Виберіть потрібний товар зі списку. Новий товар додається через «+ Новий рядок».')
      else toast.warning(`«${query}» не знайдено. Новий товар — «+ Новий рядок»: набране перейде в рядок.`)
      focusProductSearch()
    } catch {
      if (currentText() === query) setProductSearchFailed(true)
    } finally {
      productSearchCommitRef.current = false
    }
  }
  function focusProductSearch() {
    setImportTab('manual')
    window.setTimeout(() => {
      const input = invoiceFormRef.current?.querySelector<HTMLInputElement>('input[data-invoice-search]')
      input?.focus()
      input?.select()
    }, 0)
  }
  // 24.12.2026: курсор одразу стоїть там, де починається робота, — постачальник, а коли він уже є — пошук товару.
  // Лише за комп'ютером: на телефоні курсор одразу відкривав би клавіатуру.
  const initialFocusRef = useRef(false)
  useEffect(() => {
    if (loading || initialFocusRef.current || isEdit || !window.matchMedia('(min-width: 768px) and (pointer: fine)').matches) return
    initialFocusRef.current = true
    const timer = window.setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const form = invoiceFormRef.current
      const supplier = invoiceDraftSnapshotRef.current.supplierId ? null : form?.querySelector<HTMLInputElement>('input[aria-label="Постачальник"]')
      ;(supplier ?? form?.querySelector<HTMLInputElement>('input[data-invoice-search]'))?.focus()
    }, 50)
    return () => window.clearTimeout(timer)
  }, [loading, isEdit])
  // Швидке сканування штрихкодів: реф на кожен інпут ШК + режим-гід «по черзі»
  const barcodeLookupTimers = useRef<Record<string, number>>({})
  const [scanGuide, setScanGuide] = useState(false)
  const staffRights = useStaffRights()
  // Скан у режимі «Прописати штрихкоди» перевіряється на відповідність рядку (invoiceScanMatch); ref — бо скан
  // приходить і з відкладеного пошуку при введенні, і з Enter.
  const scanGuideRef = useRef(false)
  useEffect(() => { scanGuideRef.current = scanGuide }, [scanGuide])

  useEffect(() => () => {
    for (const timer of Object.values(barcodeLookupTimers.current)) window.clearTimeout(timer)
    barcodeLookupTimers.current = {}
  }, [])

  function focusRowField(index: number, field: InvoiceRowField = 'name') {
    window.setTimeout(() => {
      const row = itemsRef.current[index]
      if (row) focusInvoiceLine(invoiceFormRef.current, row.client_key, field)
    }, 0)
  }

  /** Відкрити ШІ-помічника з готовим питанням про рядок; чернетку спершу зберігаємо, щоб повернутись до неї. */
  function askAssistantAboutLine(item: LineItem) {
    if (invoiceDraftReadyRef.current && !invoiceDraftPersistenceDisabledRef.current) {
      persistSupplyInvoiceDraft(invoiceDraftKey, invoiceDraftSnapshotRef.current)
    }
    navigate('/ai-assistant', { state: { ask: invoiceProblemQuestion(item, problemLineMessage) } })
  }

  function raiseInvoiceLineProblem(rowKey: string, message: string, _fallbackItem?: LineItem, field: InvoiceRowField = 'sku') {
    setProblemLineKey(rowKey)
    setProblemLineMessage(message)
    toast.error(message)
    window.setTimeout(() => { focusInvoiceLine(invoiceFormRef.current, rowKey, field) }, 0)
  }

  function handleRowFieldKeyDown(e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, index: number, field: InvoiceRowField) {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    const order: InvoiceRowField[] = ['name', 'sku', 'barcode', 'qty', 'purchase', 'retail']
    const pos = order.indexOf(field)
    if (pos >= 0 && pos < order.length - 1) {
      focusRowField(index, order[pos + 1])
      return
    }
    if (index < itemsRef.current.length - 1) { focusRowField(index + 1, 'name'); return }
    if (!canEditDraft) return
    const last = itemsRef.current[index]
    // Останній рядок завершено: наступний товар шукаємо або скануємо. Новий порожній рядок — лише після нового товару.
    if (last?.product_id || !last?.product_name.trim()) focusProductSearch()
    else addDraftItem()
  }

  function focusBarcodeRow(idx: number) { focusRowField(idx, 'barcode') }

  // Старт гіда: фокус на перший рядок без ШК (або перший)
  function startScanGuide() {
    if (items.length === 0) { toast.error('Спочатку додайте товари'); return }
    const firstEmpty = items.findIndex((it) => !it.barcode)
    if (firstEmpty === -1) { toast.success('Усі позиції вже мають штрихкод'); return }
    setScanGuide(true)
    focusBarcodeRow(firstEmpty)
  }

  function handleBarcodeInputChange(index: number, rawBarcode: string) {
    updateItem(index, 'barcode', rawBarcode)
    const code = normalizeBarcodeValue(rawBarcode)
    const item = items[index]
    if (!item || code.length < 6) return
    const key = item.client_key
    const existingTimer = barcodeLookupTimers.current[key]
    if (existingTimer) window.clearTimeout(existingTimer)
    barcodeLookupTimers.current[key] = window.setTimeout(() => {
      void bindRowToExistingProductByBarcode(key, code, false)
    }, 250)
  }

  /** Артикул у новому рядку — той самий пошук картки, що й за штрихкодом: про наявну картку дізнаємось одразу, а не при проведенні. */
  async function bindNewRowBySku(rowKey: string, rawSku: string) {
    const sku = rawSku.trim()
    const row = itemsRef.current.find(item => item.client_key === rowKey)
    if (!row || row.product_id || row.ai_review || sku.length < 3 || checkedSkuRef.current[rowKey] === sku) return
    checkedSkuRef.current[rowKey] = sku
    try {
      const match = await findExistingProductForItem({ ...row, sku, barcode: '', product_name: '' })
      if (!match) return
      setItems(prev => prev.map(item => item.client_key === rowKey && !item.product_id && item.sku.trim() === sku ? bindProductToRow(item, match) : item))
      toast.success(`Підтягнуто з бази: ${match.name}`)
    } catch { delete checkedSkuRef.current[rowKey] /* Не звірили зараз — звірить проведення. */ }
  }
  const checkedSkuRef = useRef<Record<string, string>>({})

  async function bindRowToExistingProductByBarcode(rowKey: string, rawBarcode?: string, showMiss = false) {
    const current = items.find((candidate) => candidate.client_key === rowKey)
    if (!current) return
    const code = normalizeBarcodeValue(rawBarcode ?? current.barcode)
    if (code.length < 6) return
    const pendingTimer = barcodeLookupTimers.current[rowKey]
    if (pendingTimer) {
      window.clearTimeout(pendingTimer)
      delete barcodeLookupTimers.current[rowKey]
    }
    try {
      // A deliberate scan replaces the row with the exact barcode card. The old
      // AI/supplier SKU must not compete with the barcode the user just scanned.
      const match = await findExistingProductForItem({ ...current, sku: '', product_name: '', barcode: code })
      if (!match) {
        if (showMiss) toast.warning('Товар з таким штрихкодом не знайдено в базі')
        return
      }
      if (current.product_id === match.id && !current.is_new && normalizeBarcodeValue(current.barcode) === code) return
      // Поза режимом сканування вписаний у рядок штрихкод — свідоме виправлення (артикул постачальника міг бути хибним).
      if (scanGuideRef.current && !scanFitsLine(current, match)) {
        // У режимі сканування підряд відсканували не той товар: рядок з файла не підміняємо, штрихкод прибираємо.
        setItems((prev) => prev.map((item) => item.client_key === rowKey && normalizeBarcodeValue(item.barcode) === code ? { ...item, barcode: '' } : item))
        toast.warning(`Штрихкод ${code} — це «${match.name}», а рядок — «${current.product_name}». Рядок не змінено: відскануйте товар цього рядка.`)
        return
      }
      setItems((prev) => prev.map((item) => {
        if (item.client_key !== rowKey) return item
        if (normalizeBarcodeValue(item.barcode) !== code) return item
        return bindProductToRow({ ...item, barcode: code }, match)
      }))
      toast.success(`Підтягнуто з бази: ${match.name}`)
    } catch (err) {
      toast.error((err as any)?.message || 'Не вдалося підтягнути товар з бази')
    }
  }
  // Сканер = клавіатура: вводить код + Enter. На Enter — перехід на наступний рядок.
  // Наступний порожній шукаємо за фактичним value інпутів (а не за стейтом — уникаємо stale).
  function onBarcodeKeyDown(e: React.KeyboardEvent<HTMLInputElement>, i: number) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && scanGuide) {
      e.preventDefault(); setScanGuide(false); e.currentTarget.blur(); return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    void bindRowToExistingProductByBarcode(items[i]?.client_key ?? '', e.currentTarget.value, false)
    const next = itemsRef.current.findIndex((row, k) => k > i && !row.barcode)
    if (next === -1) {
      if (scanGuide) { setScanGuide(false); toast.success('Штрихкоди прописано') }
      e.currentTarget.blur()
    } else {
      focusBarcodeRow(next)
    }
  }

  // Згенерувати унікальний штрихкод прямо в рядку накладної (як у картці товару)
  async function generateBarcodeForRow(i: number) {
    try {
      const r = await productApi.generateBarcodeOnly()
      if (r.data?.barcode) updateItem(i, 'barcode', r.data.barcode)
    } catch {
      toast.error('Не вдалося згенерувати штрихкод')
    }
  }

  function addItem(product: Product, focusField: InvoiceRowField | 'search' = 'qty') {
    const existingIndex = itemsRef.current.findIndex((i) => i.product_id === product.id)
    if (existingIndex !== -1) {
      setItems((prev) => prev.map((it, idx) => idx === existingIndex ? { ...it, qty: it.qty + 1, total: Math.round((it.qty + 1) * it.purchase_price) } : it))
      setProductSearch('')
      setProductResults([])
      if (focusField === 'search') focusProductSearch()
      else focusRowField(existingIndex, 'qty')
      toast.success(`${product.name}: вже був у накладній — кількість збільшено на 1`)
      return
    }
    const nextIndex = itemsRef.current.length
    setItems((prev) => [...prev, {
      client_key: makeLineKey(),
      product_id: product.id,
      product_base: invoiceProductBase(product),
      product_name: product.name,
      qty: 1,
      purchase_price: product.purchase_price,
      retail_price: product.retail_price,
      category_id: product.category_id ?? null,
      total: product.purchase_price,
      storage_bin: product.storage_bin,
      photo_url: product.photo_url ?? null,
      sku: product.sku,
      barcode: product.barcode ?? '',
      unit: normalizeInvoiceUnit(product.unit),
    }])
    if (focusField === 'search') focusProductSearch()
    else focusRowField(nextIndex, focusField)
    setProductSearch('')
    setProductResults([])

    // Підтягуємо порівняння цін постачальників (закупник бачить «у кого дешевше»)
    productApi.getSupplierPrices(product.id)
      .then((r) => setSupplierPrices((prev) => ({ ...prev, [product.id]: r.data ?? [] })))
      .catch(() => {})
  }

  function addDraftItem(overrides: Partial<LineItem> = {}, focusField: InvoiceRowField = 'name') {
    const nextIndex = itemsRef.current.length
    setItems((prev) => [...prev, makeDraftItem(overrides)])
    setProductSearch('')
    setProductResults([])
    focusRowField(nextIndex, focusField)
  }

  function updateItem(index: number, field: keyof LineItem, value: string | number) {
    if (field === 'retail_price' || field === 'purchase_price' || field === 'category_id') {
      const row = itemsRef.current[index]
      if (row) priceGuardRef.current.invalidate(row.client_key)
    }
    setItems((prev) => {
      const next = [...prev]
      const item = { ...next[index] }
      if (problemLineKey === item.client_key) setProblemLineKey(null)
      if (field === 'qty') {
        const qty = parseDecimalInput(value, 0)
        item.qty = qty > 0 ? qty : 0
        item.total = Math.round(item.qty * item.purchase_price)
      } else if (field === 'purchase_price') {
        item.purchase_price = Number(value) || 0
        item.total = Math.round(item.qty * item.purchase_price)
      } else if (field === 'retail_price') {
        Object.assign(item, manualInvoicePrice(item, Number(value) || 0))
      } else {
        (item as any)[field] = value
      }
      if (field === 'barcode' && item.ai_review) item.ai_review = { ...item.ai_review, source: { ...item.ai_review.source, barcode: value } }
      next[index] = item
      return next
    })
  }

  // Сетка цен (ORD P2): авто-розрахунок роздрібної з закупівельної по наценці категорії або сітці
  async function recalcRetail(onlyIndex?: number | number[], forceUseGrid?: boolean, purchaseOverride?: number) {
    if (invoiceSubmitRef.current) return
    const isSingle = typeof onlyIndex === 'number'
    const targets = Array.isArray(onlyIndex) ? onlyIndex : isSingle ? [onlyIndex] : itemsRef.current.map((_, i) => i)
    priceGuardRef.current.prune(itemsRef.current.map(item => item.client_key))
    const requests = targets.flatMap(idx => {
      const item = itemsRef.current[idx]
      if (!item || (hasManualPrice(item) && !(isSingle && forceUseGrid))) return []
      const purchase = purchaseOverride !== undefined && isSingle ? purchaseOverride : item.purchase_price
      if (!Number.isSafeInteger(purchase) || purchase <= 0 || unsafeUnitPrice(purchase)) return []
      return [priceGuardRef.current.begin({ ...item, purchase_price: purchase })]
    })
    if (!requests.length) {
      if (!isSingle && targets.length) toast.warning('Ручні ціни залишено без змін. Перевірте закупку інших рядків.')
      return
    }
    pendingPriceRef.current += 1
    setRecalculatingPrices(true)
    try {
      const settings = forceUseGrid ? await adminApi.getSettings().then(res => res.data as any).catch(() => null) : null
      const results = await Promise.all(requests.map(async request => {
        try {
          const retail = forceUseGrid
            ? (settings ? retailFromLocalGrid(request.purchase, settings, request.category ?? null) : null)
            : (await pricingApi.autoRetail(request.purchase, request.category ?? undefined)).data?.retail_price
          return retail != null ? { request, retail } : null
        } catch { return null }
      }))
      const valid = results.filter((result): result is NonNullable<typeof result> => result !== null && Number.isSafeInteger(result.retail) && result.retail >= 0)
      const before = itemsRef.current
      const next = priceGuardRef.current.apply(before, valid).map((line, index) => {
        if (line === before[index]) return line
        if (isSingle && forceUseGrid) return { ...line, retail_price: Math.max(line.product_base?.retail_price ?? 0, line.retail_price), manual_retail: undefined }
        // Групова «За таблицею» — теж свідома дія: виправляє й завищену попередню групову націнку (але не нижче картки).
        const price = forceUseGrid ? bulkInvoicePrice(before[index], line.retail_price) : automaticInvoicePrice(before[index], line.retail_price)
        return price === before[index].retail_price ? before[index] : { ...line, retail_price: price }
      })
      const applied = next.filter((item, index) => item !== before[index]).length
      setItems(next)
      showCalculatedPrices(next.filter((item, index) => item !== before[index]))
      if (isSingle && valid.length === 0) toast.warning('Не вдалося розрахувати націнку. Перевірте роздрібну ціну вручну перед проведенням.')
      if (!isSingle) {
        if (applied) toast.success(`Роздрібні ціни перераховано для ${applied} позицій`)
        else toast.warning('Ціни не змінено: перевірте правила націнки. Рядки з новішими ручними правками пропущено.')
      }
    } finally {
      pendingPriceRef.current -= 1
      setRecalculatingPrices(pendingPriceRef.current > 0)
    }
  }
  /** Курсор уже в «Продаж», коли прийшла ціна за сіткою: показати її (ще не набране «0,00» прибрати) і виділити. */
  function showCalculatedPrices(rows: LineItem[]) {
    const keys = new Set(rows.map(row => row.client_key + ':retail_price'))
    if (!keys.size) return
    setMoneyDrafts(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => !keys.has(key))))
    window.setTimeout(() => {
      const active = document.activeElement
      if (active instanceof HTMLInputElement && active.dataset.invoicePrice === 'retail') active.select()
    }, 0)
  }
  function applyCustomPct() {
    const pct = parseFloat(String(customPctValue).replace(',', '.'))
    if (!Number.isFinite(pct) || pct <= 0) {
      toast.error('Вкажіть відсоток числом більше нуля')
      return
    }
    setCustomPctOpen(false)
    applyBulkQuickPercent(pct)
  }

  // Групова націнка: до вибраних галочками (якщо є) або до всіх; галочки після — знімаються.
  function applyBulkQuickPercent(pct: number) {
    if (pct <= 0) return
    const scope = selectedLineKeys.length ? new Set(selectedLineKeys) : null
    setItems((prev) =>
      prev.map((it) => {
        if (scope && !scope.has(it.client_key)) return it
        if (it.purchase_price <= 0) return it
        return { ...it, retail_price: bulkInvoicePrice(it, Math.round(it.purchase_price * (1 + pct / 100))) }
      })
    )
    setSelectedLineKeys([])
    toast.success(`Націнка ${pct}% · ручні ціни збережено, ціни карток не знижено`)
  }

  function applySingleQuickPercent(index: number, pct: number) {
    if (pct <= 0) return
    const row = itemsRef.current[index]
    if (row) priceGuardRef.current.invalidate(row.client_key)
    setItems((prev) => {
      const next = [...prev]
      const it = { ...next[index] }
      if (it.purchase_price > 0) {
        Object.assign(it, manualInvoicePrice(it, Math.round(it.purchase_price * (1 + pct / 100))))
      }
      next[index] = it
      return next
    })
  }

  /** Таблиця з буфера, яку не вдалося розібрати автоматично, — у те саме вікно зіставлення. */
  function openInvoiceImportRows(rows: unknown[][], name: string) {
    const used = rows.filter(row => Array.isArray(row) && row.some(cleanImportCell))
    if (used.length === 0) { toast.warning('Не знайдено рядків для імпорту'); return }
    setInvoiceImportFile({ fileName: name, sheets: [{ name, rows: used }] })
  }

  // 01.12.2026 (власник: «потрібен хороший інструмент для PDF і Excel»): файл більше не зупиняється на відмові
  // автоматичного розбору («кілька колонок одного типу», ціни в доларах, кілька аркушів) — він завжди відкривається
  // у вікні, де колонки вибирає людина. PDF з текстом розбирається так само.
  async function handleFileImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (invoiceImportBusyRef.current) return
    invoiceImportBusyRef.current = true
    setResolvingImportedProducts(true)
    try {
      setInvoiceImportFile(await readInvoiceFile(file))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати файл. Жоден товар не додано.')
    } finally {
      invoiceImportBusyRef.current = false
      setResolvingImportedProducts(false)
    }
  }

  // 01.12.2026 (репетиція вечора з трьома менеджерами): новий товар з файла без ціни продажу проводився з ціною 0 —
  // програма лише питала «провести?». Тепер такі рядки одразу отримують ціну за сіткою націнок з налаштувань.
  async function priceImportedByGrid(imported: LineItem[]) {
    const keys = new Set(imported.filter(item => item.retail_price <= 0).map(item => item.client_key))
    const targets = itemsRef.current.flatMap((item, index) => keys.has(item.client_key) && item.retail_price <= 0 && item.purchase_price > 0 ? [index] : [])
    if (targets.length) await recalcRetail(targets, true)
  }

  function reportImport(resolved: { items: LineItem[]; matched: number; problems: InvoiceImportMatchError[] }, merged: number, skipped: number) {
    toast.success([`Додано рядків: ${resolved.items.length - merged}`, resolved.matched ? `знайдено в базі ${resolved.matched}` : '', skipped ? `пропущено ${skipped} зайвих` : ''].filter(Boolean).join(', '))
    if (merged) toast.warning(`${merged} поз. вже були в накладній — їхню кількість збільшено. Якщо файл додано вдруге, перевірте кількість.`)
    const [first, ...rest] = resolved.problems
    // Одна незрозуміла позиція не скасовує зіставлення решти: позначаємо лише її.
    if (first) raiseInvoiceLineProblem(first.item.client_key, first.message + (rest.length ? ` Ще таких рядків: ${rest.length}.` : ''), first.item)
  }
  async function confirmInvoiceImport(importItems: LineItem[], skipped: number) {
    if (invoiceImportBusyRef.current) return
    invoiceImportBusyRef.current = true
    setResolvingImportedProducts(true)
    try {
      const resolved = await resolveExistingProductsForItems(importItems)
      const merged = appendLineItems(resolved.items)
      await priceImportedByGrid(resolved.items)
      reportImport(resolved, merged, skipped)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося додати рядки')
    } finally {
      invoiceImportBusyRef.current = false
      setResolvingImportedProducts(false)
      setInvoiceImportFile(null)
    }
  }
  async function handleClipboardPaste() {
    if (!clipboardText.trim() || invoiceImportBusyRef.current) return
    invoiceImportBusyRef.current = true
    setResolvingImportedProducts(true)
    try {
      let parsed: Awaited<ReturnType<typeof prepareInvoiceClipboard>>
      try { parsed = await prepareInvoiceClipboard(clipboardText) }
      catch (error) {
        // Автоматичний розбір відмовив (долари, «Код» і «Артикул» разом…) — показуємо таблицю у вікні, колонки вибере людина.
        const rows = Papa.parse<string[]>(clipboardText, { delimiter: clipboardText.includes('\t') ? '\t' : '', skipEmptyLines: 'greedy' }).data
        // Лише відмова через будову таблиці; помилку в самих числах («кількість», «сума») показуємо одразу.
        const structural = error instanceof Error && /кілька колонок|колонк|курс|валют|USD|EUR|PLN/i.test(error.message)
        if (!structural || rows.length < 2 || rows.every(row => row.length < 3)) throw error
        openInvoiceImportRows(rows, 'Буфер'); return
      }
      if (!parsed.products) { openInvoiceImportRows(parsed.rows ?? [], 'Буфер'); return }
      const newItems = supplyRowsToInvoiceItems(parsed.products)
      const resolved = await resolveExistingProductsForItems(newItems)
      const merged = appendLineItems(resolved.items)
      await priceImportedByGrid(resolved.items)
      reportImport(resolved, merged, 0)
      setClipboardText('')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати буфер. Введений текст збережено.')
    } finally {
      invoiceImportBusyRef.current = false
      setResolvingImportedProducts(false)
    }
  }

  async function handleCreateSupplier() {
    if (!newSupplierName.trim()) {
      toast.error('Назва постачальника обов’язкова')
      return
    }
    setCreatingSupplier(true)
    try {
      const key = supplierNameKey(newSupplierName)
      const same = (await supplierApi.list({ search: newSupplierName.trim(), is_active: 'true', page: 1, per_page: 50 }).catch(() => null))?.data.find(row => supplierNameKey(row.name) === key)
      if (same) {
        setSupplierId(same.id)
        setSupplierModal(false)
        toast.success(`«${same.name}» вже є — вибрано`)
        return
      }
      const res = await supplierApi.create({
        name: newSupplierName.trim(),
        phone: newSupplierPhone.trim() || null
      })
      toast.success('Постачальника створено')
      const newSup = res.data
      setSupplierId(newSup.id)
      setSupplierModal(false)
      setNewSupplierName('')
      setNewSupplierPhone('')
    } catch (error) {
      const detail = error instanceof Error
        ? error.message.replace(/^Error invoking remote method .*?:\s*Error:\s*/i, '').trim()
        : ''
      toast.error(detail || 'Не вдалося створити постачальника. Перевірте назву й телефон.')
    } finally {
      setCreatingSupplier(false)
    }
  }
  const mountedRef = useRef(true)
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])
  function removeItem(index: number) {
    setMoneyDrafts({})
    const row = itemsRef.current[index]
    if (!row) return
    setSelectedLineKeys((prev) => prev.filter((k) => k !== row.client_key))
    setItems((prev) => prev.filter((_, i) => i !== index))
    if (!row.product_name.trim() && !row.sku.trim() && !row.barcode) return
    // 24.12.2026: кошик стоїть поруч із сумою — випадковий натиск можна повернути одразу.
    toast(`Рядок прибрано: ${row.product_name || visibleSku(row.sku) || row.barcode}`, 'success', { label: 'Повернути', onClick: () => {
      if (!mountedRef.current || invoiceDraftPersistenceDisabledRef.current) { toast.warning('Накладну вже закрито — рядок не повернуто'); return }
      setItems(prev => prev.some(item => item.client_key === row.client_key) ? prev : [...prev.slice(0, index), row, ...prev.slice(index)])
    } })
  }

  function toggleLineSelection(key: string, checked: boolean) {
    setSelectedLineKeys((prev) => checked ? Array.from(new Set([...prev, key])) : prev.filter((k) => k !== key))
  }

  function toggleAllLineSelection(checked: boolean) {
    setSelectedLineKeys(checked ? items.map((item) => item.client_key) : [])
  }

  function selectedIndices(): number[] {
    const set = new Set(selectedLineKeys)
    return items.map((it, i) => (set.has(it.client_key) ? i : -1)).filter((i) => i >= 0)
  }

  function selectInvoiceCategory(value: string, targets: string[]) {
    if (value === '__create_category__') {
      setNewCategoryName('')
      setCategoryTargets(targets)
      return
    }
    if (value === '__ai_category__') return
    setItems(prev => prev.map(item => targets.includes(item.client_key) ? { ...item, category_id: value || null, ai_category_name: undefined } : item))
  }
  async function createInvoiceCategory() {
    const name = newCategoryName.trim().replace(/\s+/g, ' ')
    if (!name || categoryTargets === null || categoryBusyRef.current) return
    categoryBusyRef.current = true
    setCreatingCategory(true)
    try {
      const latest = (await adminApi.listCategories()).data
      const normalized = name.normalize('NFKC').toLocaleLowerCase('uk-UA')
      let category = latest.find(c => c.name.trim().replace(/\s+/g, ' ').normalize('NFKC').toLocaleLowerCase('uk-UA') === normalized)
      if (!category) {
        const result = await adminApi.createCategory(name) as { data: { id: string; name: string; sort_order: number } }
        category = result.data
      }
      if (!category?.id) throw new Error('Не вдалося отримати створену категорію')
      setCategories([...latest.filter(c => c.id !== category!.id), category].sort((a, b) => a.name.localeCompare(b.name, 'uk')))
      selectInvoiceCategory(category.id, categoryTargets)
      setBulkCategoryId(category.id)
      setCategoryTargets(null)
      toast.success('Категорію вибрано')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося створити категорію')
    } finally { categoryBusyRef.current = false; setCreatingCategory(false) }
  }

  function applyBulkCategory() {
    if (selectedLineKeys.length === 0) { toast.warning('Виберіть товари галочками'); return }
    if (!bulkCategoryId) { toast.warning('Виберіть категорію'); return }
    const selected = new Set(selectedLineKeys)
    setItems((prev) => prev.map((item) => selected.has(item.client_key) ? { ...item, category_id: bulkCategoryId, ai_category_name: undefined } : item))
    toast.success(`Категорію встановлено для ${selected.size} товарів`)
    setSelectedLineKeys([]) // галочки знімаються автоматично після застосування
  }

  /** Скільки рядків додано до наявних (решта — нові рядки). */
  function appendLineItems(newItems: LineItem[]): number {
    const result = appendInvoiceRows(itemsRef.current, newItems)
    setItems(result.items)
    return result.merged
  }

  const total = items.reduce((sum, i) => sum + i.total, 0)

  // 24.12.2026: оплата скасованої накладної вже в постачальника — спершу вона, потім нові гроші.
  const [useAdvance, setUseAdvance] = useState(true)
  const supplierAdvance = useSupplierAdvance(initialPaymentAvailable ? supplierId : null)
  const advance = advanceSplit(total, supplierAdvance.amount, useAdvance)
  const paymentPreview = invoicePaymentPlan(advance.payable, payFullNow, paidAmount, fundSource, cashboxPaidAmount)

  async function requireCashboxFunds(amount: number): Promise<string | null> {
    if (amount <= 0) return null
    const [shiftRes, cashRes] = await Promise.all([
      shiftApi.current({ silent: true }),
      shiftApi.expectedCash({ silent: true }),
    ])
    const shiftId = (shiftRes as any)?.data?.id ?? null
    if (!shiftId) {
      toast.error('Щоб платити з каси, спочатку відкрийте касову зміну')
      return null
    }
    const available = cashRes?.data?.expected_amount
    if (typeof available !== 'number' || !Number.isSafeInteger(available)) throw Error('Не вдалося звірити залишок каси. Перевірте з’єднання.')
    if (available < amount) {
      toast.error(`У касі недостатньо грошей. Доступно ${formatMoney(available)}, потрібно ${formatMoney(amount)}. Виберіть оплату частково з власних коштів.`)
      return null
    }
    return shiftId
  }
  /** Картку зберегли з рядка (InvoiceRowCard): рядок бере її назву, артикул, штрихкод, папку й фото; нова — привʼязується. */
  function applyCardSaved(rowKey: string, product: Product) {
    setItems(current => current.map(row => row.client_key === rowKey ? rowAfterCardSaved(row, product, bindProductToRow) : row))
    if (problemLineKey === rowKey) setProblemLineKey(null)
  }

  async function resolveExistingProductsForItems(rawItems: LineItem[]): Promise<{ items: LineItem[]; matched: number; problems: InvoiceImportMatchError[] }> {
    const cache = new Map<string, Product>()
    const remember = (product: Product) => {
      const sku = (product.sku || '').trim()
      const barcode = normalizeBarcodeValue(product.barcode)
      if (sku) cache.set(`sku:${normalizeSkuValue(sku)}`, product)
      if (barcode) cache.set(`barcode:${barcode}`, product)
      for (const extra of product.additional_barcodes ?? []) {
        const normalizedExtra = normalizeBarcodeValue(extra)
        if (normalizedExtra) cache.set(`barcode:${normalizedExtra}`, product)
      }
    }
    const fromCache = (item: LineItem) => {
      const sku = (item.sku || '').trim()
      const barcode = normalizeBarcodeValue(item.barcode)
      return resolveCachedInvoiceProduct(
        cache,
        sku ? normalizeSkuValue(sku) : null,
        barcode,
        item.product_name,
      )
    }
    const result: LineItem[] = []
    const problems: InvoiceImportMatchError[] = []
    let matched = 0
    const batchSize = 8
    for (let offset = 0; offset < rawItems.length; offset += batchSize) {
      const batch = rawItems.slice(offset, offset + batchSize)
      const products = await Promise.all(batch.map(async (item) => {
        try {
          const cached = fromCache(item)
          return cached ?? await findExistingProductForItem(item)
        } catch (error) {
          problems.push(new InvoiceImportMatchError(item, error))
          return null
        }
      }))
      for (let index = 0; index < batch.length; index += 1) {
        const item = batch[index]
        const product = products[index]
        if (product) {
          remember(product)
          matched += 1
          result.push(bindProductToRow(item, product))
        } else {
          result.push(item)
        }
      }
    }
    return { items: result, matched, problems }
  }

  async function findExistingProductForItem(item: LineItem): Promise<Product | null> {
    const skuTrim = (item.sku || '').trim()
    const barcodeTrim = normalizeBarcodeValue(item.barcode)
    const nameTrim = (item.product_name || '').trim()
    const matches: Product[] = []

    const pushMatch = (product: Product | null | undefined) => {
      if (product && !matches.some((candidate) => candidate.id === product.id)) matches.push(product)
    }

    const resolveIdentifierMatch = (): Product | null => {
      const unique = [...new Map(matches.map((product) => [product.id, product])).values()]
      if (unique.length > 1) {
        throw new Error(`У рядку «${item.product_name || skuTrim || barcodeTrim}» артикул і штрихкод належать різним товарам. Перевірте цей рядок.`)
      }
      return unique[0] ?? null
    }

    const localCatalog = desktopBridge()?.catalog
    if (localCatalog) {
      const [localByBarcode, localBySku] = await Promise.all([
        barcodeTrim ? localCatalog.findByBarcode(barcodeTrim) : Promise.resolve(null),
        skuTrim && localCatalog.findBySku ? localCatalog.findBySku(skuTrim) : Promise.resolve(null),
      ])
      if (localByBarcode) pushMatch(desktopProductToProduct(localByBarcode))
      if (localBySku) pushMatch(desktopProductToProduct(localBySku))
      const identifierMatch = resolveIdentifierMatch()
      if (identifierMatch) return identifierMatch
    } else {
      const [skuResult, barcodeResult] = await Promise.all([
        skuTrim ? productApi.search(skuTrim, 200) : Promise.resolve(null),
        barcodeTrim ? productApi.search(barcodeTrim, 200) : Promise.resolve(null),
      ])
      const normalizedSku = normalizeSkuValue(skuTrim)
      for (const product of skuResult?.data ?? []) {
        if (normalizeSkuValue(product.sku || '') === normalizedSku) pushMatch(product)
      }
      for (const product of barcodeResult?.data ?? []) {
        const primary = normalizeBarcodeValue(product.barcode)
        const additional = Array.isArray(product.additional_barcodes)
          ? product.additional_barcodes.map(normalizeBarcodeValue)
          : []
        if (primary === barcodeTrim || additional.includes(barcodeTrim)) pushMatch(product)
      }
      const identifierMatch = resolveIdentifierMatch()
      if (identifierMatch) return identifierMatch
    }

    if (nameTrim.length >= 2) {
      const existing = await productApi.search(nameTrim, 200)
      const exactName = normalizeExactInvoiceProductName(nameTrim)
      const exactMatches = existing.data.filter(
        (product) => normalizeExactInvoiceProductName(product.name) === exactName,
      )
      const uniqueExactMatches = [...new Map(exactMatches.map((product) => [product.id, product])).values()]
      if (uniqueExactMatches.length === 1) return uniqueExactMatches[0]
      if (uniqueExactMatches.length > 1) {
        throw new Error(`Повна назва «${nameTrim}» збігається з кількома товарами. Виберіть правильний товар вручну.`)
      }
    }

    return null
  }
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (invoiceSubmitRef.current || resolvingImportedProducts) return
    // 01.12.2026 (власник): менеджер проводить прихід, доки власник не вимкнув «Проводить прихід товару» в його картці.
    if (!staffRights.receiving) { toast.error('Проводити прихід вмикає власник: «Працівники» → картка → «Права» → «Проводить прихід товару». Чернетку збережено.'); return }
    if (!canEditDraft || versionConflict) { toast.warning('Спочатку звірте актуальну накладну. Зміни ще не проведено.'); return }
    for (const [i, item] of items.entries()) {
      for (const field of ['purchase_price', 'retail_price'] as const) {
        if (invalidInvoicePrice(moneyDrafts[moneyKey(i, field)])) {
          raiseInvoiceLineProblem(item.client_key, moneyFormatHint, undefined, field === 'purchase_price' ? 'purchase' : 'retail')
          return
        }
      }
    }
    if (!aiMatching.ready) {
      if (aiMatching.pending) toast.warning('Дочекайтеся перевірки товарів')
      else if (aiMatching.error) aiMatching.retry()
      else {
        const first = itemsRef.current.find(item => invoiceMatchProblems(item).length > 0)
        if (first) focusInvoiceLine(invoiceFormRef.current, first.client_key, 'sku', true)
        toast.error('Перевірте виділений рядок накладної. Товари ще не проведено.')
      }
      return
    }
    if (pendingPriceRef.current > 0) { toast.warning('Дочекайтеся розрахунку цін перед проведенням.'); return }
    // Desktop and mobile controls both exist in the DOM. Only the visible
    // quantity input is authoritative; never let its hidden twin overwrite it.
    const visibleQuantities = Array.from(e.currentTarget.querySelectorAll<HTMLInputElement>('input[data-invoice-quantity]'))
      .filter(input => input.getClientRects().length > 0)
      .map(input => ({ client_key: input.dataset.invoiceQuantity!, value: input.value }))
    let submittedItems: LineItem[]
    try {
      submittedItems = captureInvoiceQuantities(itemsRef.current, visibleQuantities)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Перевірте кількість товару')
      return
    }
    setItems(submittedItems)
    if (submittedItems.length === 0) { toast.error('Додайте хоча б один товар'); return }
    if (!supplierId) { toast.error('Оберіть постачальника'); return }
    if (invoiceSubmitRef.current) return
    // Дублі штрихкодів/артикулів між різними товарами — до запису і з точним рядком.
    const identifierConflicts = findInvoiceIdentifierConflicts(submittedItems)
    if (identifierConflicts.length > 0) {
      const first = identifierConflicts[0]
      const more = identifierConflicts.length > 1 ? ` Ще конфліктних рядків: ${identifierConflicts.length - 1}.` : ''
      raiseInvoiceLineProblem(submittedItems[first.index].client_key, first.message + more, undefined, first.field)
      return
    }
    // Проведення без націнки ставить у картку нуль або ціну закупки: каса й
    // цінники потім беруть саме її. Питаємо до запису, а не після.
    for (const item of submittedItems) {
      const problem = invoicePriceProblem(item)
      if (problem) { raiseInvoiceLineProblem(item.client_key, problem.message, item, problem.field); return }
    }
    const jumps = submittedItems.map(item => ({ item, jump: invoicePurchaseJump(item) })).filter(row => row.jump)
    if (jumps.length > 0) {
      const lines = jumps.slice(0, 6).map(({ item, jump }) => `• ${item.product_name || item.sku}: закупка ${(jump!.before / 100).toFixed(2)} → ${(jump!.after / 100).toFixed(2)} грн`).join('\n')
      const more = jumps.length > 6 ? `\n… і ще ${jumps.length - 6}` : ''
      if (!confirm(`Увага: у ${jumps.length} поз. закупка різко змінюється порівняно з карткою — можливо, товар зіставлено не з тією карткою.\n\n${lines}${more}\n\nПровести накладну?`)) return
    }
    for (const item of submittedItems) {
      const problem = manualPriceProblem(item)
      if (problem) { raiseInvoiceLineProblem(item.client_key, problem, item, 'retail'); return }
    }
    const withoutMarkup = submittedItems.filter(item => invoiceLineRetailProblem(item) !== null)
    if (withoutMarkup.length > 0) {
      const names = withoutMarkup.slice(0, 5).map(item => '• ' + (item.product_name || item.sku || 'Без назви')).join('\n')
      const more = withoutMarkup.length > 5 ? `\n… і ще ${withoutMarkup.length - 5}` : ''
      if (!confirm(`Увага: у ${withoutMarkup.length} поз. ціна продажу нульова або не вища за закупівельну — схоже, націнку не зроблено.\n\n${names}${more}\n\nПровести накладну з такими цінами?`)) return
    }

    invoiceSubmitRef.current = true
    setSaving(true)
    try {
      // All writes are owned by one local transaction. No card writes in the renderer.
      const submittedTotal = submittedItems.reduce((sum, item) => sum + item.total, 0)
      const advancePart = initialPaymentAvailable ? advanceSplit(submittedTotal, supplierAdvance.amount, useAdvance).used : 0
      const payment = invoicePaymentPlan(submittedTotal - advancePart, payFullNow, paidAmount, fundSource, cashboxPaidAmount)
      if (initialPaymentAvailable && payment.error) { toast.error(payment.error); return }
      const paymentParts = initialPaymentAvailable ? payment.parts : []
      const cashboxPart = paymentParts.find(part => part.fund_source === 'cashbox')?.amount ?? 0
      const shiftId = cashboxPart > 0 ? await requireCashboxFunds(cashboxPart) : null
      if (cashboxPart > 0 && !shiftId) return
      const invoiceId = (isEdit ? id : serverDraftIdRef.current) || commitInvoiceIdRef.current || crypto.randomUUID()
      commitInvoiceIdRef.current = invoiceId
      // Persist identity BEFORE IPC: even a changed retry after a lost reply cannot create a second invoice.
      invoiceDraftSnapshotRef.current = { ...invoiceDraftSnapshotRef.current, items: submittedItems, commitInvoiceId: invoiceId }
      persistSupplyInvoiceDraft(invoiceDraftKey, invoiceDraftSnapshotRef.current)
      const result = await supplierApi.commitReceiving({
        invoice_id: invoiceId, expected_revision: baseRevisionRef.current,
        supplier_id: supplierId, invoice_number: invoiceNumber.trim() || null, notes: notes.trim() || null,
        items: submittedItems,
        payments: [
          ...(advancePart > 0 ? [{ amount: advancePart, fund_source: 'supplier_advance' as const, payment_method: 'transfer' as const, shift_id: null, note: ADVANCE_NOTE }] : []),
          ...paymentParts.map(part => ({ ...part, payment_method: paymentMethod, shift_id: part.fund_source === 'cashbox' ? shiftId : null })),
        ],
      })
      if (result.data.status !== 'posted') {
        setVersionConflict(result.data)
        throw new Error('DOCUMENT_CONFLICT: Стан накладної вже змінився. Звірте документ.')
      }
      baseRevisionRef.current = result.data.edit_revision
      serverDraftIdRef.current = result.data.id
      setServerDraftId(result.data.id)
      setInitialPaymentAvailable(false)
      toast.success('Накладну проведено — товари, оплата та залишки збережені разом')
      void announceInvoiceArrival(result.data.id)
      invoiceDraftPersistenceDisabledRef.current = true
      clearSupplyInvoiceDraft(invoiceDraftKey, serverDraftIdRef.current)
      // 24.12.2026: після проведення — сама накладна (етикетки, оплата, перевірка), а не список.
      const posted = `/suppliers/invoices/${result.data.id}`
      if (returnTo.split('?')[0] === posted) back()
      else navigate(posted, { replace: true, state: location.state })
    } catch (err) {
      const failedId = serverDraftIdRef.current || commitInvoiceIdRef.current
      if (err instanceof Error && err.message.includes('DOCUMENT_CONFLICT') && failedId) {
        const current = await supplierApi.getInvoice(failedId).catch(() => null)
        if (current) setVersionConflict(current.data)
      }
      const failure = err instanceof Error ? receivingErrorText(err.message) : null
      if (failure?.line !== null && failure?.line !== undefined) {
        const item = submittedItems[failure.line]
        if (item) { raiseInvoiceLineProblem(item.client_key, failure.text); return }
      }
      if (isDuplicateProductError(err)) {
        toast.error(duplicateProductMessage(err))
      } else {
        toast.error(failure?.text || 'Помилка збереження накладної')
      }
    } finally {
      invoiceSubmitRef.current = false

      setSaving(false)
    }
  }

  function closeInvoiceForm() {
    if (invoiceSubmitRef.current) { toast.warning('Дочекайтеся завершення проведення накладної'); return }
    // Вихід через «Назад» зберігає незакриту накладну як чернетку.
    const hasContent = items.length > 0 || invoiceNumber.trim().length > 0 || notes.trim().length > 0
    if (hasContent && !confirm('Вийти з накладної?\n\nНезбережена накладна лишиться у списку як чернетка.')) return
    back()
  }

  async function cancelInvoiceForm() {
    if (invoiceSubmitRef.current) return
    const hasContent = items.length > 0 || invoiceNumber.trim().length > 0 || notes.trim().length > 0
    if (hasContent && !confirm('Видалити чернетку?\n\nУсі її рядки зникнуть. Залишки на складі не зміняться.')) return
    invoiceSubmitRef.current = true
    setSaving(true)
    invoiceDraftPersistenceDisabledRef.current = true
    const draftId = serverDraftIdRef.current || (isEdit && id ? id : null)
    try {
      if (!draftId && commitInvoiceIdRef.current) {
        // Unknown commit outcome is not permission to silently throw away its draft.
        const committed = await supplierApi.getInvoice(commitInvoiceIdRef.current).catch(error => {
          if (isMissingInvoiceError(error)) return null
          throw error
        })
        if (committed) {
          setVersionConflict(committed.data)
          throw new Error('DOCUMENT_CONFLICT: Накладна вже записана. Відкрийте збережений документ перед скасуванням.')
        }
      }
      if (draftId) {
        const current = await cancelStoredInvoiceDraft(supplierApi, draftId, baseRevisionRef.current, Boolean(desktopBridge()))
        if (current) {
          setVersionConflict(current)
          throw new Error('DOCUMENT_CONFLICT: Спочатку звірте актуальну накладну перед видаленням.')
        }
      }
      clearSupplyInvoiceDraft(invoiceDraftKey, draftId)
      toast.success('Чернетку накладної видалено')
      // Do not return to the just-deleted document's detail screen.
      if (draftId && returnTo.split('?')[0] === `/suppliers/invoices/${draftId}`) navigate('/suppliers/invoices')
      else back()
    } catch (err) {
      invoiceDraftPersistenceDisabledRef.current = false
      toast.error(err instanceof Error ? err.message : 'Не вдалося видалити чернетку')
      if (err instanceof Error && err.message.includes('DOCUMENT_CONFLICT') && draftId) {
        try { setVersionConflict((await supplierApi.getInvoice(draftId)).data) } catch { /* Keep the unsaved form. */ }
      }
    } finally {
      invoiceSubmitRef.current = false
      setSaving(false)
    }
  }
  if (loading) return <Layout title="Завантаження..."><div className="text-gray-400 text-sm">Завантаження...</div></Layout>

  const rowApi: InvoiceRowApi = {
    saving, canEdit: canEditDraft, scanGuide, supplierId, categories, quickPercents,
    selected: key => selectedLineKeys.includes(key),
    toggle: toggleLineSelection,
    problem: { key: problemLineKey, message: problemLineMessage },
    clearProblem: () => setProblemLineKey(null),
    askAssistant: askAssistantAboutLine,
    chooseCard: (key, product) => { setItems(current => current.map(row => row.client_key === key ? bindProductToRow(row, product) : row)); setProblemLineKey(null) },
    cardSaved: applyCardSaved,
    chooseAi: chooseAiProduct,
    setAiUnit: setAiRowUnit,
    setPhoto: (key, url) => setItems(prev => prev.map(row => row.client_key === key ? { ...row, photo_url: url } : row)),
    selectCategory: (value, key) => selectInvoiceCategory(value, [key]),
    update: updateItem,
    bindBySku: (key, raw) => { void bindNewRowBySku(key, raw) },
    bindByBarcode: (key, raw) => { void bindRowToExistingProductByBarcode(key, raw, false) },
    changeBarcode: handleBarcodeInputChange,
    generateBarcode: index => { void generateBarcodeForRow(index) },
    scanKeyDown: onBarcodeKeyDown,
    keyDown: handleRowFieldKeyDown,
    scanned: code => { void addBySearch(code, () => code) },
    recalcByGrid: index => { void recalcRetail(index, true) },
    quickPercent: applySingleQuickPercent,
    remove: removeItem,
    money: {
      value: moneyValue,
      invalid: (index, field) => invalidInvoicePrice(moneyDrafts[moneyKey(index, field)]),
      begin: beginMoneyEdit, paste: pasteMoney, change: changeMoney, finish: finishMoneyEdit,
    },
  }

  return (
    <Layout
      title={isEdit ? 'Редагувати накладну' : 'Нова накладна'}
      onBack={closeInvoiceForm}
    >
      <form ref={invoiceFormRef} data-supply-invoice-form="true" onSubmit={handleSubmit} onKeyDown={event => {
        // Row/dropdown handlers keep their own Enter. Other inputs must never post implicitly.
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.defaultPrevented && event.target instanceof HTMLInputElement) event.preventDefault()
      }}>
        {versionConflict && <InvoiceVersionConflict current={versionConflict} items={items} busy={saving}
          onReload={() => {
            if (!confirm('Завантажити актуальну накладну з бази замість правок у цій формі? Поточні незбережені правки буде замінено.')) return
            const draft = draftFromServerInvoice(versionConflict)
            if (!draft) return
            applySupplyInvoiceDraft(draft)
            setMoneyDrafts({})
            setSelectedLineKeys([])
            persistSupplyInvoiceDraft(invoiceDraftKey, draft)
            setInitialPaymentAvailable(Number(versionConflict.paid_amount ?? 0) <= 0)
            setVersionConflict(null)
          }}
          onKeep={() => {
            if (!confirm('Ви звірили актуальні позиції та оплату? Наступне проведення застосує ваші правки замість поточної чернетки. Уже внесена оплата збережеться.')) return
            baseRevisionRef.current = versionConflict.edit_revision
            invoiceDraftSnapshotRef.current = { ...invoiceDraftSnapshotRef.current, baseRevision: versionConflict.edit_revision }
            persistSupplyInvoiceDraft(invoiceDraftKey, invoiceDraftSnapshotRef.current)
            setInitialPaymentAvailable(Number(versionConflict.paid_amount ?? 0) <= 0)
            setVersionConflict(null)
          }}
          onOpen={() => open('/suppliers/invoices/' + versionConflict.id)} />}
        <fieldset disabled={saving || !canEditDraft} className="min-w-0 border-0 p-0 m-0" aria-busy={saving}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <Card>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Постачальник *</label>
                <div className="flex gap-2">
                  <InvoiceSupplierPicker value={supplierId} onChange={setSupplierId} onQuery={setSupplierQuery} />
                  {canEditDraft && (
                    <button type="button" onClick={() => { setNewSupplierName(supplierId ? '' : supplierQuery.trim()); setSupplierModal(true) }}
                      className="min-w-11 px-3.5 py-2 bg-yellow-500 hover:bg-yellow-600 text-white font-bold text-sm rounded-lg transition-colors"
                      title="Швидке створення постачальника" aria-label="Новий постачальник">
                      +
                    </button>
                  )}
                </div>
              </div>
              <Input label="№ накладної" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="Номер від постачальника" />
            </div>
          </Card>
          <Card>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Нотатки</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 md:min-h-[6.5rem]"
                rows={2} placeholder="Коментар до накладної..." />
            </div>
          </Card>
        </div>

        {/* Спосіб додавання товарів */}
        {canEditDraft && (
          <Card className="mb-6">
            <div className="grid grid-cols-3 gap-1.5 border-b border-gray-100 pb-3 mb-4">
              <button type="button" onClick={() => setImportTab('manual')}
                className={`px-2 py-2 text-xs font-semibold rounded-lg transition-colors ${importTab === 'manual' ? 'bg-yellow-400 text-black' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                Швидко
              </button>
              <button type="button" onClick={() => setImportTab('file')}
                className={`px-2 py-2 text-xs font-semibold rounded-lg transition-colors ${importTab === 'file' ? 'bg-yellow-400 text-black' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                Файл
              </button>
              <button type="button" onClick={() => setImportTab('clipboard')}
                className={`px-2 py-2 text-xs font-semibold rounded-lg transition-colors ${importTab === 'clipboard' ? 'bg-yellow-400 text-black' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                Буфер
              </button>
            </div>

            {importTab === 'manual' && (
              <div className="space-y-2">
                <Input data-invoice-search="" aria-label="Знайти товар" value={productSearch} error={productSearchFailed ? 'Не вдалося перевірити товар. Натисніть Enter для повторного пошуку.' : undefined} onChange={(e) => { setProductResults([]); setProductSearch(e.target.value) }} onKeyDown={handleProductSearchKeyDown} placeholder="Знайти існуючий товар за назвою, артикулом або штрихкодом..." className="w-full" />
                <p className="text-xs text-gray-400">Enter додає лише однозначний точний збіг. ↓ — вибрати зі списку; новий товар — «+ Новий рядок».</p>
              </div>
            )}

            {importTab === 'file' && (
              <div className="border border-dashed border-gray-200 rounded-xl p-6 text-center hover:bg-gray-50/50 transition-colors">
                <input type="file" accept={INVOICE_FILE_ACCEPT} onChange={handleFileImport} id="file-import" className="hidden" />
                <label htmlFor="file-import" className="cursor-pointer flex flex-col items-center justify-center gap-2">
                  <span className="p-3 bg-yellow-100 text-yellow-700 rounded-full">📁</span>
                  <span className="font-semibold text-sm text-gray-700">Оберіть файл накладної: Excel, CSV або PDF</span>
                  <span className="text-xs text-gray-400">Далі у вікні виберете, яка колонка — назва, артикул, кількість і ціна. Програма запамʼятає розкладку постачальника.</span>
                </label>
              </div>
            )}

            {importTab === 'clipboard' && (
              <div className="space-y-3">
                <textarea value={clipboardText} onChange={(e) => setClipboardText(e.target.value)} rows={4}
                  placeholder="Вставте скопійовану таблицю з заголовками Назва, Кількість, Закупівля — колонки можуть бути в будь-якому порядку. Без заголовків: Артикул, Назва, К-сть, Закупка, Продаж, Комірка."
                  className="w-full border border-gray-200 rounded-lg p-3 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-yellow-400 resize-none" />
                <Button type="button" onClick={handleClipboardPaste} loading={resolvingImportedProducts} disabled={resolvingImportedProducts}>
                  Імпортувати дані
                </Button>
              </div>
            )}

            {importTab === 'manual' && productResults.length > 0 && (
              <div ref={productResultListRef} className="mt-2 max-h-96 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-sm">
                {productResults.map((p) => (
                  <button key={p.id} type="button" onClick={() => addItem(p)}
                    className="w-full px-3 py-2 text-left text-sm hover:bg-yellow-50 flex items-center justify-between gap-3">
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="shrink-0 text-gray-400 text-xs font-mono">{[visibleSku(p.sku), formatMoney(p.retail_price)].filter(Boolean).join(' — ')}</span>
                  </button>
                ))}
                {productResults.length >= 200 && (
                  <p className="px-3 py-1.5 text-center text-[11px] text-gray-400 border-t border-gray-100">
                    Показано перші 200 — уточніть запит, якщо не знайшли
                  </p>
                )}
              </div>
            )}
            {importTab === 'manual' && <div className="mt-2">
                {/* Запчастина, яку вже замовляли клієнтам без картки: «Додати» створює новий рядок із назвою, артикулом і цінами. */}
                <OrderPartSuggestions query={productSearch} onPick={part => addDraftItem(orderedPartToInvoiceItem(part), 'qty')} />
            </div>}
          </Card>
        )}

        {/* Позиції */}
        <Card padding="none" className="mb-6">
          <div className="px-4 py-3 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <span className="text-sm font-semibold text-gray-800 shrink-0">Позиції ({items.length})</span>
            {canEditDraft && (
              <div className="flex flex-wrap items-center gap-2">
                {items.length > 0 && (
                  <div className="flex items-center gap-2 mr-auto flex-wrap bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5">
                    <span className="text-xs text-gray-500 font-medium">Групова націнка:</span>
                    <select
                      value=""
                      onChange={(e) => {
                        const val = e.target.value
                        // Список — це дія, а не стан: після вибору повертаємо його
                        // в «Націнка…», щоб той самий пункт спрацьовував і вдруге.
                        e.target.value = ''
                        if (val === 'grid') {
                          const idxs = selectedLineKeys.length ? selectedIndices() : undefined
                          recalcRetail(idxs, true)
                          setSelectedLineKeys([])
                        } else if (val.startsWith('pct:')) {
                          const pct = parseFloat(val.split(':')[1])
                          applyBulkQuickPercent(pct)
                        } else if (val === 'manual') {
                          // Власна модалка: Electron не реалізує window.prompt(),
                          // і на касі цей пункт просто нічого не робив.
                          setCustomPctValue('')
                          setCustomPctOpen(true)
                        }
                      }}
                      className="border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-yellow-400 bg-white"
                    >
                      <option value="">Націнка…</option>
                      <option value="grid">За таблицею</option>
                      {quickPercents.map((pct) => (
                        <option key={pct} value={`pct:${pct}`}>{pct}%</option>
                      ))}
                      <option value="manual">Свій відсоток…</option>
                    </select>
                  </div>
                )}
                {items.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap bg-blue-50 border border-blue-100 rounded-xl px-2.5 py-1.5">
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={items.length > 0 && selectedLineKeys.length === items.length}
                        onChange={(e) => toggleAllLineSelection(e.target.checked)}
                        className="w-4 h-4 accent-yellow-400"
                      />
                      Всі
                    </label>
                    <span className="text-xs text-blue-700 font-medium">Категорія для вибраних ({selectedLineKeys.length}):</span>
                    <select
                      value={bulkCategoryId}
                      onChange={(e) => e.target.value === '__create_category__' ? selectInvoiceCategory(e.target.value, [...selectedLineKeys]) : setBulkCategoryId(e.target.value)}
                      className="border border-blue-100 rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-yellow-400 bg-white min-w-[160px]"
                    >
                      <option value="">Вибрати категорію</option>
                      {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      <option value="__create_category__">+ Створити категорію</option>
                    </select>
                    <button type="button" onClick={applyBulkCategory} className="px-2.5 py-1 rounded bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700">
                      Застосувати
                    </button>
                  </div>
                )}

              </div>
            )}
            {isEdit && canEditDraft && (
              <span className="text-xs text-green-600 font-semibold">Редагуєте чернетку: можна додавати, прибирати та змінювати товари. Уже внесена оплата зберігається.</span>
            )}
          </div>



          {canEditDraft && items.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mb-2 px-4 pt-2">
              <button type="button" onClick={startScanGuide}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${scanGuide ? 'bg-yellow-400 text-black' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
                ▶ Прописати ШК по черзі
              </button>
              {scanGuide
                ? <span className="text-xs text-gray-500">Скануйте — фокус сам переходить на наступний рядок без ШК. Esc — вийти.</span>
                : <span className="text-xs text-gray-400">Помаранчеві поля — без штрихкоду</span>}
            </div>
          )}

          <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <InvoiceTableHead allSelected={items.length > 0 && selectedLineKeys.length === items.length} onToggleAll={toggleAllLineSelection} />
            <tbody>
              {items.map((item, i) => <InvoiceTableRow key={item.client_key} item={item} index={i} api={rowApi} prices={item.product_id ? supplierPrices[item.product_id] : undefined} />)}
              {items.length === 0 && (
                <tr><td colSpan={12} className="text-center text-gray-400 text-sm py-6">Позицій немає. Додайте товари.</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="font-semibold bg-gray-50">
                <td colSpan={8} className="px-4 py-2 text-right">Всього:</td>
                <td className="whitespace-nowrap px-2 py-2 text-right font-mono">{formatMoney(total)}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          </table>
          </div>

          {/* Мобільний вигляд позицій — картки замість широкої таблиці */}
          <div className="md:hidden divide-y divide-gray-100">
            {items.map((item, i) => <InvoicePhoneRow key={item.client_key} item={item} index={i} api={rowApi} />)}
            {items.length === 0 && (
              <div className="text-center text-gray-400 text-sm py-6">Позицій немає. Додайте перший рядок кнопкою нижче.</div>
            )}
            {items.length > 0 && (
              <div className="flex items-center justify-between px-3 py-2.5 bg-gray-50 font-semibold text-sm">
                <span>Всього:</span>
                <span className="font-mono">{formatMoney(total)}</span>
              </div>
            )}
          </div>

          {canEditDraft && (
            <div className="p-3 border-t border-gray-100 bg-white">
              <AddLineButton onClick={() => {
                const typed = draftFromSearch(productSearch)
                addDraftItem(typed, typed.product_name ? 'sku' : 'name')
              }}>+ Новий рядок</AddLineButton>
            </div>
          )}
        </Card>

        {/* Початкова оплата доступна при створенні та для ще не оплаченого чернетника. */}
        {initialPaymentAvailable && <InvoicePaymentCard total={advance.payable} preview={paymentPreview}
          advance={{ ...advance, enabled: useAdvance, failed: supplierAdvance.failed, onToggle: setUseAdvance }}
          value={{ paidAmount, payFullNow, cashboxPaidAmount, paymentMethod, fundSource }}
          onChange={next => {
            if (next.payFullNow !== undefined) setPayFullNow(next.payFullNow)
            if (next.paidAmount !== undefined) setPaidAmount(next.paidAmount)
            if (next.cashboxPaidAmount !== undefined) setCashboxPaidAmount(next.cashboxPaidAmount)
            if (next.paymentMethod !== undefined) setPaymentMethod(next.paymentMethod)
            if (next.fundSource !== undefined) setFundSource(next.fundSource)
          }} />}

        <InvoiceSubmitBar total={items.length > 0 ? total : null} advance={advance.used}
          debt={initialPaymentAvailable && !paymentPreview.error ? advance.payable - paymentPreview.paid : 0}>
          {aiMatching.pending && <span role="status" className="text-sm text-gray-500">Перевіряю товари…</span>}
          {aiMatching.error && <p role="alert" className="text-sm text-red-700">{aiMatching.error}</p>}
          {aiMatching.problemCount > 0 && <span className="text-sm text-red-700">Перевірте червоні рядки: {aiMatching.problemCount}</span>}
          <Button type="submit" disabled={saving || resolvingImportedProducts || recalculatingPrices || aiMatching.pending || Boolean(versionConflict)}>
            {saving ? 'Проводимо...' : recalculatingPrices ? 'Розрахунок цін...' : aiMatching.error ? 'Повторити перевірку' : aiMatching.problemCount ? `Перевірити рядки (${aiMatching.problemCount})` : 'Провести'}
          </Button>
          <Button type="button" variant="danger-outline" className="ml-auto" onClick={() => void cancelInvoiceForm()}>Видалити чернетку</Button>
        </InvoiceSubmitBar>
        </fieldset>
      </form>

      <InvoiceImportModal file={invoiceImportFile} busy={resolvingImportedProducts} onClose={() => setInvoiceImportFile(null)} onConfirm={confirmInvoiceImport} />
      {/* Швидке створення постачальника */}
      <Modal open={categoryTargets !== null} onClose={() => { if (!creatingCategory) setCategoryTargets(null) }} title="Нова категорія товарів" size="sm">
        <div className="space-y-4">
          <Input autoFocus label="Назва категорії" value={newCategoryName} maxLength={120}
            onChange={e => setNewCategoryName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void createInvoiceCategory() } }} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={creatingCategory} onClick={() => setCategoryTargets(null)}>Скасувати</Button>
            <Button type="button" disabled={creatingCategory || !newCategoryName.trim()} onClick={() => void createInvoiceCategory()}>
              {creatingCategory ? 'Створюємо...' : 'Створити та вибрати'}
            </Button>
          </div>
        </div>
      </Modal>
      <Modal open={supplierModal} onClose={() => setSupplierModal(false)} title="Швидке створення постачальника" size="sm">
        <div className="space-y-4">
          <Input autoFocus label="Назва постачальника *" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void handleCreateSupplier() } }} value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)} placeholder="ТОВ Запчастини..." required />
          <Input label="Телефон" value={newSupplierPhone} onChange={(e) => setNewSupplierPhone(e.target.value)} placeholder="+380..." />
          <div className="flex gap-3">
            <Button loading={creatingSupplier} onClick={handleCreateSupplier} className="flex-1">
              Створити
            </Button>
            <Button variant="secondary" onClick={() => setSupplierModal(false)}>Скасувати</Button>
          </div>
        </div>
      </Modal>

      <Modal open={customPctOpen} onClose={() => setCustomPctOpen(false)} title="Своя націнка" size="sm">
        <div className="space-y-4">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Відсоток націнки, %</label>
            <Input value={customPctValue} autoFocus inputMode="decimal" placeholder="Напр. 35"
              onChange={(e) => setCustomPctValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') applyCustomPct() }} />
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="secondary" onClick={() => setCustomPctOpen(false)}>Скасувати</Button>
            <Button onClick={applyCustomPct}>Застосувати до всіх</Button>
          </div>
        </div>
      </Modal>
    </Layout>
  )
}
