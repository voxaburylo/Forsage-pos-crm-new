import { automaticInvoicePrice, hasManualPrice, manualInvoicePrice, manualPriceProblem } from './invoiceManualPrice'
import { invoicePriceProblem, unsafeUnitPrice } from './receivingReview'
import { announceInvoiceArrival } from '@/features/orders/OrderArrivalModal'
import { RowPhotoCell } from './RowPhotoCell'
import { InvoiceRowCard } from './InvoiceRowCard'
import { InvoiceCategorySelect } from './InvoiceCategorySelect'
import { rowAfterCardSaved } from './invoiceRowCardModel'
import { AiInvoiceLineMatch } from './AiInvoiceLineMatch'
import { useAiInvoiceMatching } from './useAiInvoiceMatching'
import { bindInvoiceCandidate, invoiceMatchProblems, type InvoiceCandidate } from './aiInvoiceMatching'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import { invoicePaymentPlan, invalidInvoicePrice } from './invoiceMoney'
import type { InvoiceFundSource, InvoicePaymentMethod, LineItem, SupplyInvoiceDraftData, SupplyInvoiceLocalDraft } from './invoiceFormModel'
import { orderedPartToInvoiceItem, InvoiceImportMatchError, supplyInvoiceDraftKey, cleanImportCell, clearSupplyInvoiceDraft, draftFromServerInvoice, duplicateProductMessage, findExactProductForQuery, hasSupplyInvoiceDraftContent, invoiceItemsToLineItems, isDuplicateProductError, kopecksForForm, loadSupplyInvoiceDraft, makeDraftItem, makeLineKey, newestSupplyInvoiceDraft, normalizeBarcodeValue, normalizeExactInvoiceProductName, normalizeInvoiceUnit, normalizeSkuValue, parseDecimalInput, parseMoneyToKopecks, persistSupplyInvoiceDraft, retailFromLocalGrid } from './invoiceFormModel'
import { useState, useEffect, useRef, useMemo } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Trash2, Barcode } from 'lucide-react'
import { supplierApi } from './supplierApi'
import { sourceForPaymentMethod, methodForPaymentSource } from './supplierPaymentSelection'
import { invoiceProductBase, invoiceLineRetailProblem, invoiceProblemQuestion, invoicePurchaseJump } from './invoiceFormModel'
import { findInvoiceIdentifierConflicts, receivingErrorText } from './invoiceIdentifierConflicts'
import { isMissingInvoiceError } from './invoiceDraftStore'
import { cancelStoredInvoiceDraft } from './invoiceDraftCancellation'
import { InvoiceSupplierPicker } from './InvoiceSupplierPicker'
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
import { shiftApi } from '@/features/pos/shiftApi'
import { formatMoney } from '@/lib/utils'
import { desktopBridge, desktopProductToProduct } from '@/lib/desktopBridge'
import { resolveCachedInvoiceProduct } from './invoiceProductCache'
import { InvoiceLineProblem } from './InvoiceLineProblem'
// 03.12.2026: привʼязка рядка до картки — окремим модулем (її бере й червона плашка рядка).
import { bindProductToRow } from './invoiceRowBinding'
import { captureInvoiceQuantities, nextInvoiceItems } from './invoiceQuantityGuard'
import { focusInvoiceLine } from './invoiceLineFocus'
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
    if (field === 'retail_price' && itemsRef.current[index]) priceGuardRef.current.invalidate(itemsRef.current[index].client_key)
    const key = moneyKey(index, field)
    setMoneyDrafts((prev) => ({ ...prev, [key]: prev[key] ?? kopecksForForm(kopecks) }))
    window.setTimeout(() => target.select(), 0)
  }

  function changeMoney(index: number, field: 'purchase_price' | 'retail_price', raw: string) {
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
      setInvoiceNumber('')
      setNotes('')
      setCashboxPaidAmount('')
      setPayFullNow(false)
      setInitialPaymentAvailable(true)
      setPaidAmount('')
      setPaymentMethod('cash')
      setFundSource('cashbox')

      setItems(loadedItems.map((item) => ({ ...item, client_key: makeLineKey() })))
      if (inv.price_review?.length) toast.warning('Перед проведенням копії звірте ціни. ' + inv.price_review.join(', '))
      else toast.success('Накладну скопійовано — вкажіть новий номер і проведіть')
    }).catch(() => { if (!cancelled) toast.error('Не вдалось завантажити накладну для копіювання') })
      .finally(() => {
        if (cancelled) return
        setLoading(false)
        invoiceDraftReadyRef.current = true
      })
    return () => { cancelled = true }
  }, [cloneId, id, invoiceDraftKey])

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
    const query = productSearch.trim()
    if (!query || productSearchCommitRef.current) return
    const input = e.currentTarget
    productSearchCommitRef.current = true
    try {
      const existingResult = findExactProductForQuery(query, productResults)
      if (existingResult) { addItem(existingResult); return }
      const res = await productApi.search(query, 200)
      if (input.value.trim() !== query) return
      setProductSearchFailed(false)
      const exactResult = findExactProductForQuery(query, res.data)
      if (exactResult) {
        addItem(exactResult)
        return
      }
      setProductResults(res.data)
      toast.warning('Виберіть потрібний товар зі списку. Новий товар додається через «+ Новий рядок».')
    } catch {
      if (input.value.trim() === query) setProductSearchFailed(true)
    } finally {
      productSearchCommitRef.current = false
    }
  }
  // Швидке сканування штрихкодів: реф на кожен інпут ШК + режим-гід «по черзі»
  const barcodeRefs = useRef<(HTMLInputElement | null)[]>([])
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

  type RowField = 'name' | 'sku' | 'barcode' | 'qty' | 'purchase' | 'retail'
  const rowNameRefs = useRef<(HTMLInputElement | null)[]>([])
  const skuRefs = useRef<(HTMLInputElement | null)[]>([])
  const qtyRefs = useRef<(HTMLInputElement | null)[]>([])
  const purchaseRefs = useRef<(HTMLInputElement | null)[]>([])
  const retailRefs = useRef<(HTMLInputElement | null)[]>([])

  function refsForField(field: RowField) {
    if (field === 'name') return rowNameRefs
    if (field === 'sku') return skuRefs
    if (field === 'barcode') return barcodeRefs
    if (field === 'qty') return qtyRefs
    if (field === 'purchase') return purchaseRefs
    return retailRefs
  }

  function focusRowField(index: number, field: RowField = 'name') {
    window.setTimeout(() => {
      const el = refsForField(field).current[index]
      if (el) { el.focus(); el.select() }
    }, 0)
  }

  /** Відкрити ШІ-помічника з готовим питанням про рядок; чернетку спершу зберігаємо, щоб повернутись до неї. */
  function askAssistantAboutLine(item: LineItem) {
    if (invoiceDraftReadyRef.current && !invoiceDraftPersistenceDisabledRef.current) {
      persistSupplyInvoiceDraft(invoiceDraftKey, invoiceDraftSnapshotRef.current)
    }
    navigate('/ai-assistant', { state: { ask: invoiceProblemQuestion(item, problemLineMessage) } })
  }

  function raiseInvoiceLineProblem(rowKey: string, message: string, _fallbackItem?: LineItem, field: RowField = 'sku') {
    setProblemLineKey(rowKey)
    setProblemLineMessage(message)
    toast.error(message)
    window.setTimeout(() => {
      if (focusInvoiceLine(invoiceFormRef.current, rowKey, field)) return
      const index = itemsRef.current.findIndex((candidate) => candidate.client_key === rowKey)
      if (index >= 0) {
        const el = refsForField(field).current[index] ?? rowNameRefs.current[index]
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        focusRowField(index, field)
      }
    }, 0)
  }

  function handleRowFieldKeyDown(e: React.KeyboardEvent<HTMLInputElement>, index: number, field: RowField) {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    const order: RowField[] = ['name', 'sku', 'barcode', 'qty', 'purchase', 'retail']
    const pos = order.indexOf(field)
    if (pos >= 0 && pos < order.length - 1) {
      focusRowField(index, order[pos + 1])
      return
    }
    if (canEditDraft && index >= items.length - 1) {
      addDraftItem()
    } else {
      focusRowField(index + 1, 'name')
    }
  }

  function focusBarcodeRow(idx: number) {
    const el = barcodeRefs.current[idx]
    if (el) { el.focus(); el.select() }
  }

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
      e.preventDefault(); setScanGuide(false); barcodeRefs.current[i]?.blur(); return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    void bindRowToExistingProductByBarcode(items[i]?.client_key ?? '', e.currentTarget.value, false)
    let next = -1
    for (let k = i + 1; k < barcodeRefs.current.length; k++) {
      if (!barcodeRefs.current[k]?.value) { next = k; break }
    }
    if (next === -1) {
      if (scanGuide) { setScanGuide(false); toast.success('Штрихкоди прописано') }
      barcodeRefs.current[i]?.blur()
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

  function addItem(product: Product, focusField: RowField = 'purchase') {
    const existingIndex = items.findIndex((i) => i.product_id === product.id)
    if (existingIndex !== -1) {
      setItems((prev) => prev.map((it, idx) => idx === existingIndex ? { ...it, qty: it.qty + 1, total: Math.round((it.qty + 1) * it.purchase_price) } : it))
      setProductSearch('')
      setProductResults([])
      focusRowField(existingIndex, 'qty')
      toast.success('Товар вже був у накладній — кількість збільшено на 1')
      return
    }
    const nextIndex = items.length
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
    focusRowField(nextIndex, focusField)
    setProductSearch('')
    setProductResults([])


    // Підтягуємо порівняння цін постачальників (закупник бачить «у кого дешевше»)
    productApi.getSupplierPrices(product.id)
      .then((r) => setSupplierPrices((prev) => ({ ...prev, [product.id]: r.data ?? [] })))
      .catch(() => {})
  }

  function addDraftItem(overrides: Partial<LineItem> = {}, focusField: RowField = 'name') {
    const nextIndex = items.length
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

  function updateManualQuantity(index: number, value: string | number) {
    updateItem(index, 'qty', value)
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
        const price = automaticInvoicePrice(before[index], line.retail_price)
        return price === before[index].retail_price ? before[index] : { ...line, retail_price: price }
      })
      const applied = next.filter((item, index) => item !== before[index]).length
      setItems(next)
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
        return { ...it, retail_price: automaticInvoicePrice(it, Math.round(it.purchase_price * (1 + pct / 100))) }
      })
    )
    setSelectedLineKeys([])
    toast.success(`Націнка ${pct}% · ручні ціни збережено, решту цін не знижено`)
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

  async function confirmInvoiceImport(importItems: LineItem[], skipped: number) {
    if (invoiceImportBusyRef.current) return
    invoiceImportBusyRef.current = true
    setResolvingImportedProducts(true)
    try {
      const resolved = await resolveExistingProductsForItems(importItems)
      appendLineItems(resolved.items)
      await priceImportedByGrid(resolved.items)
      toast.success(`Імпортовано ${resolved.items.length} товарів${resolved.matched ? `, знайдено в базі ${resolved.matched}` : ''}${skipped ? `, пропущено ${skipped} зайвих рядків` : ''}`)
    } catch (error) {
      const matchError = error instanceof InvoiceImportMatchError
        ? error
        : new InvoiceImportMatchError(importItems[0], error)
      appendLineItems(importItems)
      raiseInvoiceLineProblem(matchError.item.client_key, matchError.message, matchError.item)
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
      try {
        const resolved = await resolveExistingProductsForItems(newItems)
        appendLineItems(resolved.items)
        await priceImportedByGrid(resolved.items)
        toast.success(`Імпортовано ${resolved.items.length} товарів з буфера${resolved.matched ? `, знайдено в базі ${resolved.matched}` : ''}`)
      } catch (error) {
        const matchError = error instanceof InvoiceImportMatchError
          ? error
          : new InvoiceImportMatchError(newItems[0], error)
        appendLineItems(newItems)
        raiseInvoiceLineProblem(matchError.item.client_key, matchError.message, matchError.item)
      }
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
  function removeItem(index: number) {
    setMoneyDrafts({})
    const key = items[index]?.client_key
    if (key) setSelectedLineKeys((prev) => prev.filter((k) => k !== key))
    setItems((prev) => prev.filter((_, i) => i !== index))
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
      if (!category?.id) throw new Error('Не вдалося отримати створену папку')
      setCategories([...latest.filter(c => c.id !== category!.id), category].sort((a, b) => a.name.localeCompare(b.name, 'uk')))
      selectInvoiceCategory(category.id, categoryTargets)
      setBulkCategoryId(category.id)
      setCategoryTargets(null)
      toast.success('Папку вибрано')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося створити папку')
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

  function appendLineItems(newItems: LineItem[]) {
    setItems((prev) => {
      const next = [...prev]
      for (const incoming of newItems) {
        const existingIndex = incoming.product_id
          ? next.findIndex((item) => item.product_id === incoming.product_id)
          : -1
        if (existingIndex >= 0) {
          const current = next[existingIndex]
          const qty = current.qty + incoming.qty
          const purchase = incoming.purchase_price > 0 ? incoming.purchase_price : current.purchase_price
          next[existingIndex] = {
            ...current,
            ...incoming,
            client_key: current.client_key,
            qty,
            purchase_price: purchase,
            retail_price: automaticInvoicePrice(current, incoming.retail_price || 0),
            manual_retail: current.manual_retail,
            product_base: hasManualPrice(current) ? current.product_base : incoming.product_base ?? current.product_base,
            total: Math.round(qty * purchase),
          }
        } else {
          next.push(incoming)
        }
      }
      return next
    })
  }

  const total = items.reduce((sum, i) => sum + i.total, 0)

  const paymentPreview = invoicePaymentPlan(total, payFullNow, paidAmount, fundSource, cashboxPaidAmount)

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

  async function resolveExistingProductsForItems(rawItems: LineItem[]): Promise<{ items: LineItem[]; matched: number }> {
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
    let matched = 0
    const batchSize = 8
    for (let offset = 0; offset < rawItems.length; offset += batchSize) {
      const batch = rawItems.slice(offset, offset + batchSize)
      const products = await Promise.all(batch.map(async (item) => {
        try {
          const cached = fromCache(item)
          return cached ?? await findExistingProductForItem(item)
        } catch (error) {
          throw new InvoiceImportMatchError(item, error)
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
    return { items: result, matched }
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
      const payment = invoicePaymentPlan(submittedTotal, payFullNow, paidAmount, fundSource, cashboxPaidAmount)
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
        payments: paymentParts.map(part => ({ ...part, payment_method: paymentMethod, shift_id: part.fund_source === 'cashbox' ? shiftId : null })),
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
      back()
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
    if (hasContent && !confirm('Скасувати накладну?\n\nЧернетку буде видалено без зміни залишків.')) return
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

  return (
    <Layout
      title={isEdit ? 'Редагувати накладну' : 'Нова приходна накладна'}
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
                  <InvoiceSupplierPicker value={supplierId} onChange={setSupplierId} />
                  {canEditDraft && (
                    <button type="button" onClick={() => setSupplierModal(true)}
                      className="px-3.5 py-2 bg-yellow-500 hover:bg-yellow-600 text-white font-bold text-sm rounded-lg transition-colors"
                      title="Швидке створення постачальника">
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
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400"
                rows={4} placeholder="Коментар до накладної..." />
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
                Excel
              </button>
              <button type="button" onClick={() => setImportTab('clipboard')}
                className={`px-2 py-2 text-xs font-semibold rounded-lg transition-colors ${importTab === 'clipboard' ? 'bg-yellow-400 text-black' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                Буфер
              </button>
            </div>

            {importTab === 'manual' && (
              <div className="space-y-2">
                <Input value={productSearch} error={productSearchFailed ? 'Не вдалося перевірити товар. Натисніть Enter для повторного пошуку.' : undefined} onChange={(e) => { setProductResults([]); setProductSearch(e.target.value) }} onKeyDown={handleProductSearchKeyDown} placeholder="Знайти існуючий товар за назвою, артикулом або штрихкодом..." className="w-full" />
                <p className="text-xs text-gray-400">Enter додає лише однозначний точний збіг. ↓ — вибрати зі списку; новий товар — «+ Новий рядок».</p>
                {/* Запчастина, яку вже замовляли клієнтам без картки: «Додати» створює новий рядок із назвою, артикулом і цінами. */}
                <OrderPartSuggestions query={productSearch} onPick={part => addDraftItem(orderedPartToInvoiceItem(part), 'qty')} />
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
                    <span className="shrink-0 text-gray-400 text-xs font-mono">{p.sku} — {formatMoney(p.retail_price)}</span>
                  </button>
                ))}
                {productResults.length >= 50 && (
                  <p className="px-3 py-1.5 text-center text-[11px] text-gray-400 border-t border-gray-100">
                    Показано перші 50 — уточніть запит, якщо не знайшли
                  </p>
                )}
              </div>
            )}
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
                      <option value="__create_category__">+ Створити папку</option>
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
            <div className="flex items-center gap-2 mb-2">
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
            <thead>
              <tr className="text-xs text-gray-500 uppercase border-b border-gray-100">
                <th className="w-10 px-2 py-2 text-center">
  <input
    type="checkbox"
    aria-label="Вибрати всі товари"
    checked={items.length > 0 && selectedLineKeys.length === items.length}
    onChange={(e) => toggleAllLineSelection(e.target.checked)}
    className="w-4 h-4 accent-yellow-400"
  />
</th>
                <th className="w-12 px-2 py-2">Фото</th>
                <th className="text-left px-4 py-2">Товар</th>
                <th className="text-left px-2 py-2 w-44">Папка</th>
                <th className="text-left px-2 py-2 w-40">Штрихкод</th>
                <th className="text-left px-2 py-2 w-28">Комірка</th>
                <th className="text-right px-2 py-2 w-20">К-сть</th>
                <th className="text-left px-2 py-2 w-24">Од.</th>
                <th className="text-right px-2 py-2 w-24">Закупка, грн</th>
                <th className="text-right px-2 py-2 w-24 text-right">Націнка</th>
                <th className="text-right px-2 py-2 w-28">Розн. ціна, грн</th>
                <th className="text-right px-4 py-2 w-24">Сума</th>
                <th className="w-10 px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => {
                const prices = item.product_id ? (supplierPrices[item.product_id] ?? []) : []
                const best = prices[0]
                const cheaperElsewhere = best && supplierId && best.supplier_id !== supplierId && best.price < item.purchase_price
                const hasProblem = invoiceMatchProblems(item).length > 0 || problemLineKey === item.client_key
                const noMarkup = item.purchase_price > 0 && invoiceLineRetailProblem(item) !== null
                return (
                <tr key={item.client_key} data-invoice-row={item.client_key} className={hasProblem ? 'border-b border-red-200 bg-red-50/80 ring-2 ring-red-200' : 'border-b border-gray-50 hover:bg-gray-50/50'}>
                  <td className="px-2 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={selectedLineKeys.includes(item.client_key)}
                      onChange={(e) => toggleLineSelection(item.client_key, e.target.checked)}

                      className="w-4 h-4 accent-yellow-400"
                    />
                  </td>
                  <td className="px-2 py-2 w-12 text-center">
                    <RowPhotoCell
                      photoUrl={item.photo_url ?? null}
                      productId={item.product_id || 'new_' + i}
                      onPhotoUpdated={(newUrl) => {
                        setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, photo_url: newUrl } : it))
                      }}
                    />
                  </td>
                  <td className="px-4 py-2 font-medium min-w-[200px]">
                    <AiInvoiceLineMatch item={item} disabled={saving} choose={product => chooseAiProduct(item.client_key, product)} setUnit={unit => setAiRowUnit(item.client_key, unit)} />
                    {(() => { const jump = invoicePurchaseJump(item); return jump ? <p role="note" className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">Закупка в картці {(jump.before / 100).toFixed(2)} грн, стане {(jump.after / 100).toFixed(2)} грн — перевірте, що це той самий товар.</p> : null })()}
                    <input ref={(el) => { rowNameRefs.current[i] = el }} type="text" value={item.product_name}
                      onChange={(e) => updateItem(i, 'product_name', e.target.value)}
                      onKeyDown={(e) => handleRowFieldKeyDown(e, i, 'name')}

                      placeholder="Назва товару"
                      className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-medium outline-none hover:border-gray-200 focus:border-yellow-400 focus:bg-white focus:ring-2 focus:ring-yellow-100 disabled:bg-gray-50 disabled:text-gray-400" />
                    {problemLineKey === item.client_key && (
                      <InvoiceLineProblem name={item.product_name} item={item} onResolved={() => setProblemLineKey(null)} message={problemLineMessage} onAsk={() => askAssistantAboutLine(item)}
                        onChoose={product => { setItems(current => current.map(row => row.client_key === item.client_key ? bindProductToRow(row, product) : row)); setProblemLineKey(null) }} />
                    )}
                    <div className="flex items-center gap-1.5 mt-1 px-2 text-xs">
                      <span className="text-gray-400 font-semibold uppercase text-[10px]">SKU:</span>
                      <input ref={(el) => { skuRefs.current[i] = el }} type="text" value={item.sku}
                        onChange={(e) => updateItem(i, 'sku', e.target.value)}
                        onKeyDown={(e) => handleRowFieldKeyDown(e, i, 'sku')}

                        placeholder="Артикул"
                        className="w-32 border border-transparent hover:border-gray-200 focus:border-yellow-400 rounded px-1.5 py-0.5 text-xs bg-transparent focus:bg-white font-mono" />
                      <InvoiceRowCard item={item} disabled={saving || !canEditDraft} onSaved={product => applyCardSaved(item.client_key, product)} />
                    </div>
                    {best && (
                      <div className={`text-[11px] mt-0.5 font-normal ${cheaperElsewhere ? 'text-orange-600 font-semibold' : 'text-gray-400'}`}
                        title={prices.slice(0, 5).map((p: any) => `${p.supplier_name}: ${(p.price / 100).toFixed(2)} грн`).join('\n')}>
                        🏷 найдешевше: {(best.price / 100).toFixed(2)} грн — {best.supplier_name}
                        {cheaperElsewhere && ` (дешевше за поточну на ${((item.purchase_price - best.price) / 100).toFixed(2)} грн)`}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <InvoiceCategorySelect item={item} categories={categories} onSelect={value => selectInvoiceCategory(value, [item.client_key])} title="Папка/категорія товару"
                      className="w-40 border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 bg-white" />
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-1">
                      <input
                        ref={(el) => { barcodeRefs.current[i] = el }}
                        type="text" value={item.barcode ?? ''}
                        onChange={(e) => handleBarcodeInputChange(i, e.target.value)}
                        onBlur={(e) => { void bindRowToExistingProductByBarcode(item.client_key, e.currentTarget.value, false) }}
                        onKeyDown={(e) => scanGuide ? onBarcodeKeyDown(e, i) : handleRowFieldKeyDown(e, i, 'barcode')}

                        placeholder="скан / ввід"
                        autoComplete="off"
                        className={`w-28 border rounded px-2 py-1 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 ${item.barcode ? 'border-gray-200' : 'border-orange-300 bg-orange-50'}`} />
                      <button type="button"  onClick={() => generateBarcodeForRow(i)}
                        title="Згенерувати штрихкод"
                        className="shrink-0 p-1.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40">
                        <Barcode size={14} />
                      </button>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <input type="text" value={item.storage_bin ?? ''}
                      onChange={(e) => updateItem(i, 'storage_bin', e.target.value)}

                      placeholder="Немає"
                      className="w-full border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400" />
                  </td>
                  <td className="px-2 py-2">
                    <input ref={(el) => { qtyRefs.current[i] = el }} data-invoice-quantity={item.client_key} type="number" step="1" min="0" value={item.qty}
                      onChange={(e) => updateManualQuantity(i, e.target.value)}
                      onKeyDown={(e) => handleRowFieldKeyDown(e, i, 'qty')}

                      className="w-full min-w-[72px] text-right border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400" />
                  </td>
                  <td className="px-2 py-2">
                    <select
                      value={item.ai_review ? item.unit || 'шт' : normalizeInvoiceUnit(item.unit)}
                      onChange={(e) => updateItem(i, 'unit', e.target.value)}

                      className="w-20 border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 bg-white"
                    >
                      {item.ai_review && item.unit && !['шт','кг','л','м','компл'].includes(item.unit) && <option value={item.unit}>{item.unit}</option>}
                      <option value="шт">шт</option>
                      <option value="кг">кг</option>
                      <option value="компл">компл</option>
                      <option value="л">л</option>
                      <option value="м">м</option>
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <input ref={(el) => { purchaseRefs.current[i] = el }} type="text" inputMode="decimal"
                      value={moneyValue(i, 'purchase_price', item.purchase_price)}
                      data-invoice-price="purchase" aria-invalid={invalidInvoicePrice(moneyDrafts[moneyKey(i, 'purchase_price')])}
                      onFocus={(e) => beginMoneyEdit(i, 'purchase_price', item.purchase_price, e.currentTarget)}
                      onPaste={(e) => { e.preventDefault(); pasteMoney(i, 'purchase_price', e.clipboardData.getData('text')) }}
                      onChange={(e) => changeMoney(i, 'purchase_price', e.target.value)}
                      onKeyDown={(e) => handleRowFieldKeyDown(e, i, 'purchase')}
                      onBlur={() => finishMoneyEdit(i, 'purchase_price')}
                      className="w-full text-right border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400" />
                    {!!item.product_base?.purchase_price && item.product_base.purchase_price !== item.purchase_price && !invoicePurchaseJump(item) && <p className="mt-1 text-right text-sm text-gray-600">Було {formatMoney(item.product_base.purchase_price)}</p>}
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <input
                        type="number"
                        min="-100"
                        value={item.purchase_price > 0 ? Math.round((item.retail_price / item.purchase_price - 1) * 100) : 0}
                        onChange={(e) => {
                          const pct = Number(e.target.value) || 0
                          const retail = Math.round(item.purchase_price * (1 + pct / 100))
                          updateItem(i, 'retail_price', retail)
                        }}
                        disabled={item.purchase_price <= 0}
                        placeholder="0"
                        className="w-16 text-right border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 bg-white"
                      />
                      <span className="text-gray-400 text-xs font-semibold">%</span>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <input ref={(el) => { retailRefs.current[i] = el }} type="text" inputMode="decimal"
                        value={moneyValue(i, 'retail_price', item.retail_price)}
                        data-invoice-price="retail" aria-invalid={invalidInvoicePrice(moneyDrafts[moneyKey(i, 'retail_price')])}
                        onFocus={(e) => beginMoneyEdit(i, 'retail_price', item.retail_price, e.currentTarget)}
                        onPaste={(e) => { e.preventDefault(); pasteMoney(i, 'retail_price', e.clipboardData.getData('text')) }}
                        onChange={(e) => changeMoney(i, 'retail_price', e.target.value)}
                        onKeyDown={(e) => handleRowFieldKeyDown(e, i, 'retail')}
                        onBlur={() => finishMoneyEdit(i, 'retail_price')}
                        title={noMarkup ? 'Ціна продажу не вища за закупівельну — зробіть націнку' : undefined}
                        className={`w-full min-w-[80px] text-right border rounded px-2 py-1 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 ${noMarkup ? 'border-amber-400 bg-amber-50 text-amber-900' : 'border-gray-200 bg-white'}`} />
                      {canEditDraft && (
                        <select
                          value=""
                          title="Націнка: за таблицею або швидкий відсоток"
                          onChange={(e) => {
                            const val = e.target.value
                            if (val === 'grid') recalcRetail(i, true)
                            else if (val) applySingleQuickPercent(i, parseFloat(val))
                            e.target.value = ''
                          }}
                          className="shrink-0 border border-gray-200 rounded px-1 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-yellow-400"
                        >
                          <option value="">▾</option>
                          <option value="grid">За таблицею</option>
                          {quickPercents.map((pct) => (
                            <option key={pct} value={pct}>{pct}%</option>
                          ))}
                        </select>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right font-mono">{formatMoney(item.total)}</td>
                  <td className="px-2 py-2">
                    {canEditDraft && (
                      <button type="button" onClick={() => removeItem(i)}
                        className="text-red-300 hover:text-red-500 p-1" aria-label="Видалити рядок"><Trash2 size={14} /></button>
                    )}
                  </td>
                </tr>
                )
              })}
              {items.length === 0 && (
                <tr><td colSpan={13} className="text-center text-gray-400 text-sm py-6">Позицій немає. Додайте товари.</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="font-semibold bg-gray-50">
                <td colSpan={11} className="px-4 py-2 text-right">Всього:</td>
                <td className="px-4 py-2 text-right font-mono">{formatMoney(total)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
          </div>

          {/* Мобільний вигляд позицій — картки замість широкої таблиці */}
          <div className="md:hidden divide-y divide-gray-100">
            {items.map((item, i) => {
              const hasProblem = invoiceMatchProblems(item).length > 0 || problemLineKey === item.client_key
              const noMarkup = item.purchase_price > 0 && invoiceLineRetailProblem(item) !== null
              return (
              <div key={item.client_key} data-invoice-row={item.client_key} className={hasProblem ? 'p-3 space-y-3 bg-red-50 ring-2 ring-red-200' : 'p-3 space-y-3'}>
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={selectedLineKeys.includes(item.client_key)}
                    onChange={(e) => toggleLineSelection(item.client_key, e.target.checked)}

                    className="mt-3 w-4 h-4 accent-yellow-400"
                  />
                  <RowPhotoCell
                    photoUrl={item.photo_url ?? null}
                    productId={item.product_id || 'new_' + i}
                    onPhotoUpdated={(newUrl) => {
                      setItems((prev) => prev.map((it, idx) => idx === i ? { ...it, photo_url: newUrl } : it))
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <AiInvoiceLineMatch item={item} disabled={saving} choose={product => chooseAiProduct(item.client_key, product)} setUnit={unit => setAiRowUnit(item.client_key, unit)} />
                    {(() => { const jump = invoicePurchaseJump(item); return jump ? <p role="note" className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">Закупка в картці {(jump.before / 100).toFixed(2)} грн, стане {(jump.after / 100).toFixed(2)} грн — перевірте, що це той самий товар.</p> : null })()}
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Назва</label>
                    <input type="text" value={item.product_name}
                      onChange={(e) => updateItem(i, 'product_name', e.target.value)}

                      placeholder="Назва товару"
                      className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400" />
                    {problemLineKey === item.client_key && (
                      <InvoiceLineProblem name={item.product_name} item={item} onResolved={() => setProblemLineKey(null)} message={problemLineMessage} onAsk={() => askAssistantAboutLine(item)}
                        onChoose={product => { setItems(current => current.map(row => row.client_key === item.client_key ? bindProductToRow(row, product) : row)); setProblemLineKey(null) }} />
                    )}
                  </div>
                  {canEditDraft && (
                    <button type="button" onClick={() => removeItem(i)}
                      className="shrink-0 p-2 text-red-300 hover:text-red-500" aria-label="Видалити рядок"><Trash2 size={16} /></button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Артикул</label>
                    <div className="flex items-center gap-2">
                      <input type="text" value={item.sku}
                        onChange={(e) => updateItem(i, 'sku', e.target.value)}

                        placeholder="Артикул"
                        className="min-w-0 flex-1 border border-gray-200 rounded-lg px-2.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400" />
                      <InvoiceRowCard compact item={item} disabled={saving || !canEditDraft} onSaved={product => applyCardSaved(item.client_key, product)} />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Папка</label>
                    <InvoiceCategorySelect item={item} categories={categories} onSelect={value => selectInvoiceCategory(value, [item.client_key])}
                      className="w-full border border-gray-200 rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 bg-white" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Од. виміру</label>
                    <select
                      value={item.ai_review ? item.unit || 'шт' : normalizeInvoiceUnit(item.unit)}
                      onChange={(e) => updateItem(i, 'unit', e.target.value)}

                      className="w-full border border-gray-200 rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 bg-white"
                    >
                      {item.ai_review && item.unit && !['шт','кг','л','м','компл'].includes(item.unit) && <option value={item.unit}>{item.unit}</option>}
                      <option value="шт">шт</option>
                      <option value="кг">кг</option>
                      <option value="компл">компл</option>
                      <option value="л">л</option>
                      <option value="м">м</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Штрихкод</label>
                    <div className="flex gap-1">
                      <input type="text" value={item.barcode ?? ''}
                        onChange={(e) => handleBarcodeInputChange(i, e.target.value)}
                        onBlur={(e) => { void bindRowToExistingProductByBarcode(item.client_key, e.currentTarget.value, false) }}

                        placeholder="Сканувати або вписати"
                        autoComplete="off"
                        className={`flex-1 min-w-0 border rounded-lg px-2.5 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 disabled:text-gray-400 ${item.barcode ? 'border-gray-200' : 'border-orange-300 bg-orange-50'}`} />
                      <button type="button"  onClick={() => generateBarcodeForRow(i)}
                        title="Згенерувати штрихкод"
                        className="shrink-0 px-3 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 disabled:opacity-40">
                        <Barcode size={15} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">К-сть</label>
                    <div className="flex items-center gap-1">
                      <button type="button" disabled={item.qty <= 1}
                        onClick={() => updateManualQuantity(i, Math.max(1, item.qty - 1))}
                        className="shrink-0 w-9 h-10 rounded-lg border border-gray-200 text-gray-600 font-bold disabled:opacity-40">−</button>
                      <input data-invoice-quantity={item.client_key} type="number" step="1" min="0" value={item.qty}
                        onChange={(e) => updateManualQuantity(i, e.target.value)}

                        className="w-full min-w-[64px] text-center border border-gray-200 rounded-lg px-2 py-2 text-base focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50" />
                      <button type="button"
                        onClick={() => updateManualQuantity(i, item.qty + 1)}
                        className="shrink-0 w-9 h-10 rounded-lg border border-gray-200 text-gray-600 font-bold disabled:opacity-40">+</button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Націнка %</label>
                    <input type="number" min="-100"
                      value={item.purchase_price > 0 ? Math.round((item.retail_price / item.purchase_price - 1) * 100) : 0}
                      onChange={(e) => {
                        const pct = Number(e.target.value) || 0
                        const retail = Math.round(item.purchase_price * (1 + pct / 100))
                        updateItem(i, 'retail_price', retail)
                      }}
                      disabled={item.purchase_price <= 0}
                      className="w-full text-right border border-gray-200 rounded-lg px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Закупка, грн</label>
                    <input type="text" inputMode="decimal"
                      value={moneyValue(i, 'purchase_price', item.purchase_price)}
                      data-invoice-price="purchase" aria-invalid={invalidInvoicePrice(moneyDrafts[moneyKey(i, 'purchase_price')])}
                      onFocus={(e) => beginMoneyEdit(i, 'purchase_price', item.purchase_price, e.currentTarget)}
                      onPaste={(e) => { e.preventDefault(); pasteMoney(i, 'purchase_price', e.clipboardData.getData('text')) }}
                      onChange={(e) => changeMoney(i, 'purchase_price', e.target.value)}
                      onBlur={() => finishMoneyEdit(i, 'purchase_price')}
                      className="w-full text-right border border-gray-200 rounded-lg px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50" />
                    {!!item.product_base?.purchase_price && item.product_base.purchase_price !== item.purchase_price && !invoicePurchaseJump(item) && <p className="mt-1 text-right text-sm text-gray-600">Було {formatMoney(item.product_base.purchase_price)}</p>}
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase mb-0.5">Продаж, грн</label>
                    <input type="text" inputMode="decimal"
                      value={moneyValue(i, 'retail_price', item.retail_price)}
                      data-invoice-price="retail" aria-invalid={invalidInvoicePrice(moneyDrafts[moneyKey(i, 'retail_price')])}
                      onFocus={(e) => beginMoneyEdit(i, 'retail_price', item.retail_price, e.currentTarget)}
                      onPaste={(e) => { e.preventDefault(); pasteMoney(i, 'retail_price', e.clipboardData.getData('text')) }}
                      onChange={(e) => changeMoney(i, 'retail_price', e.target.value)}
                      onBlur={() => finishMoneyEdit(i, 'retail_price')}
                      title={noMarkup ? 'Ціна продажу не вища за закупівельну — зробіть націнку' : undefined}
                      className={`w-full text-right border rounded-lg px-2 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:bg-gray-50 ${noMarkup ? 'border-amber-400 bg-amber-50 text-amber-900' : 'border-gray-200'}`} />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-2.5 py-2">
                  {canEditDraft ? (
                    <select
                      value=""
                      onChange={(e) => {
                        const val = e.target.value
                        if (val === 'grid') recalcRetail(i, true)
                        else if (val) applySingleQuickPercent(i, parseFloat(val))
                        e.target.value = ''
                      }}
                      className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-yellow-400 bg-white">
                      <option value="">Націнка ▾</option>
                      <option value="grid">За таблицею</option>
                      {quickPercents.map((pct) => (
                        <option key={pct} value={pct}>{pct}%</option>
                      ))}
                    </select>
                  ) : <span />}
                  <span className="text-sm font-semibold font-mono">Сума: {formatMoney(item.total)}</span>
                </div>
              </div>
              )
            })}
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
              <AddLineButton onClick={() => addDraftItem()}>+ Новий рядок</AddLineButton>
            </div>
          )}
        </Card>

        {/* Початкова оплата доступна при створенні та для ще не оплаченого чернетника. */}
        {initialPaymentAvailable && (
          <Card className="mb-6">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-sm font-bold text-gray-800">💵 Оплата постачальнику</span>
              <span className="text-xs text-gray-400">скільки заплатили зараз — решта піде в борг</span>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-44">
                <label className="block text-xs font-medium text-gray-500 mb-1">Сума оплати, грн</label>
                <input
                  type="text" inputMode="decimal"
                  value={payFullNow ? (total / 100).toFixed(2) : paidAmount}
                  aria-label="Сума оплати, грн"
                  onChange={(e) => { setPayFullNow(false); setPaidAmount(e.target.value) }}
                  placeholder="0.00"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-semibold text-right focus:outline-none focus:ring-2 focus:ring-yellow-400"
                />
              </div>
              <div className="w-36">
                <label className="block text-xs font-medium text-gray-500 mb-1">Спосіб</label>
                <select value={paymentMethod} onChange={(e) => {
                    const next = e.target.value as InvoicePaymentMethod
                    setPaymentMethod(next)
                    setFundSource(sourceForPaymentMethod(next, fundSource))
                  }}
                  className="w-full border border-gray-200 rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400">
                  <option value="cash">Готівка</option>
                  <option value="card">Картка</option>
                  <option value="transfer">Переказ</option>
                </select>
              </div>
              <div className="w-52">
                <label className="block text-xs font-medium text-gray-500 mb-1">Звідки гроші</label>
                <select value={fundSource} onChange={(e) => {
                    const next = e.target.value as InvoiceFundSource
                    setFundSource(next)
                    setPaymentMethod(methodForPaymentSource(next, paymentMethod))
                  }}
                  className="w-full border border-gray-200 rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400">
                  <option value="cashbox">З каси магазину</option>
                  <option value="split_cashbox_owner">Частково: каса + власні кошти</option>
                  <option value="owner_funds">Власні кошти власника</option>
                  <option value="bank_account">Розрахунковий рахунок</option>
                  <option value="business_card">Картка підприємства</option>
                </select>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => { setPayFullNow(true); setPaidAmount((total / 100).toFixed(2)); if (fundSource === 'split_cashbox_owner' && !cashboxPaidAmount) setCashboxPaidAmount((total / 100).toFixed(2)) }}>
                Оплатити повністю
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => { setPayFullNow(false); setPaidAmount('0'); setCashboxPaidAmount('') }}>
                Без оплати (в борг)
              </Button>
            </div>
            {fundSource === 'split_cashbox_owner' && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-yellow-200 bg-yellow-50 p-3">
                <div>
                  <label className="block text-xs font-medium text-yellow-800 mb-1">З каси, грн</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={cashboxPaidAmount}
                    aria-label="З каси, грн"
                    onChange={(e) => setCashboxPaidAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full border border-yellow-200 rounded-lg px-3 py-2 text-sm font-semibold text-right focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-yellow-800 mb-1">Власні кошти, грн</label>
                  <div className="w-full border border-yellow-100 rounded-lg px-3 py-2 text-sm font-semibold text-right bg-white text-gray-700">
                    {paymentPreview.error ? '—' : kopecksForForm(paymentPreview.owner)}
                  </div>
                </div>
                <div className="text-xs text-yellow-800 leading-relaxed flex items-center">
                  Якщо в касі не вистачає грошей — впишіть скільки реально берете з каси, решта піде як власні кошти.
                </div>
              </div>
            )}
            {(() => {
              if (paymentPreview.error) return <p role="alert" className="mt-2 text-sm font-medium text-red-700">{paymentPreview.error}</p>
              const debt = total - paymentPreview.paid
              if (debt > 0) return (
                <p className="text-xs text-orange-600 font-semibold mt-2.5">
                  Залишок боргу постачальнику: {formatMoney(debt)}
                </p>
              )
              if (total > 0) return <p className="text-xs text-green-600 font-semibold mt-2.5">Оплачено повністю — боргу немає</p>
              return null
            })()}
          </Card>
        )}

        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border-t border-gray-200 bg-white px-3 py-3 shadow-lg">
          {aiMatching.pending && <span role="status" className="text-sm text-gray-500">Перевіряю товари…</span>}
          {aiMatching.error && <p role="alert" className="text-sm text-red-700">{aiMatching.error}</p>}
          {aiMatching.problemCount > 0 && <span className="text-sm text-red-700">Перевірте червоні рядки: {aiMatching.problemCount}</span>}
          <Button type="submit" disabled={saving || resolvingImportedProducts || recalculatingPrices || aiMatching.pending || Boolean(versionConflict)}>
            {saving ? 'Проводимо...' : recalculatingPrices ? 'Розрахунок цін...' : aiMatching.error ? 'Повторити перевірку' : aiMatching.problemCount ? `Перевірити рядки (${aiMatching.problemCount})` : 'Провести'}
          </Button>
          <Button type="button" variant="outline" onClick={() => void cancelInvoiceForm()}>Скасувати</Button>
        </div>
        </fieldset>
      </form>

      <InvoiceImportModal file={invoiceImportFile} busy={resolvingImportedProducts} onClose={() => setInvoiceImportFile(null)} onConfirm={confirmInvoiceImport} />
      {/* Швидке створення постачальника */}
      <Modal open={categoryTargets !== null} onClose={() => { if (!creatingCategory) setCategoryTargets(null) }} title="Нова папка товарів" size="sm">
        <div className="space-y-4">
          <Input autoFocus label="Назва папки" value={newCategoryName} maxLength={120}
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
          <Input label="Назва постачальника *" value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)} placeholder="ТОВ Запчастини..." required />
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
