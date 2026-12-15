import { markedUpPrice } from './orderManualPrice'
import { useEffect, useLayoutEffect, useState, useMemo, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams, useParams } from 'react-router-dom'
import { customerPhoneFromSearch, exactPhoneMatches } from '@/features/customers/customerCreateModel'
import { CustomerPhoneNotice } from '@/features/customers/CustomerPhoneNotice'
import { canReplaceLine, orderEditSurplus, savedVehicleByVin } from './orderEditChecks'
import { readOrderList } from './orderConvenience'
import { OrderReadError } from './OrderReadError'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Plus, User, Car, ChevronRight, Search, ClipboardList, X } from 'lucide-react'
import { orderApi, type CreateOrderPayload, type CustomerOrder } from './orderApi'
import { productApi } from '@/features/products/productApi'
import { productIdFromParam } from '@/features/products/analogModel'
import { kopecksToHryvnia } from '@/types/product'
import type { Product } from '@/types/product'
import { customerApi } from '@/features/customers/customerApi'
import { supplierApi } from '@/features/suppliers/supplierApi'
import { adminApi } from '@/features/admin/adminApi'
import { customerVehiclesApi } from '@/features/customers/customerVehiclesApi'
import { api } from '@/lib/api'
import { recognizeVehicleImage } from '@/lib/vehicleOcr'
import { Layout } from '@/components/Layout'
import { Button, Input, Card } from '@/components/ui'
import { OrderCarSections } from './OrderCarSections'
import { CarSuggestInput } from './CarSuggestInput'
import { brandSuggestions, modelSuggestions } from './carCatalog'
import { vinMake } from './vinDecode'
import { useVinAutofill } from './useVinAutofill'
import { useOrderCars } from './useOrderCars'
import { carNumber, carRowId, rowsWithCars, vehicleInfoWithCars, type OrderExtraCar } from './orderCars'
import { OrderItemsHeader } from './OrderItemsHeader'
import { formCarViberText, formOrderViberText } from './orderViberText'
import { buildOrderForDocs as buildOrderForDocsFromForm, printOrderFormDocument } from './orderFormPrint'
import { toast } from '@/components/ui/Toast'
import { OrderPartSuggestions, type OrderPartSuggestion } from './OrderPartSuggestions'
import { looksLikeArticle, type SupplierOfferPick } from './SupplierOfferSuggestions'
import { OrderSearchTable, pickSearchRow } from './OrderSearchTable'
import { cardLineSku } from './orderLineArticle'
import type { OrderSearchRow } from './orderSearchRows'
import { useOrderSearchRows } from './useOrderSearchRows'
import { searchTableStatus } from './useSupplierAnswers'
import { supplierOfferFields, type AvailabilityOurs } from './orderAvailabilityModel'
import { useStaffRights } from '@/lib/staffRights'
import { readOrderItemPhotos } from './orderItemPhotos'
import { availableStock, combinedOrderQty, sameOrderTerms, orderNumber, validateOrderRows, replaceOrderProduct } from './orderUx'
import { useOrderProductSearch } from './useOrderProductSearch'
import { OrderProductSearch } from './OrderProductSearch'
import { focusSearchAfterPick, showReplaceSearch } from './orderReplaceSearch'
import { useCustomerCardScan } from './useCustomerCardScan'
import { useKeyboardPick } from '@/hooks/useKeyboardPick'
import { isEditableTarget, isRecognizableText, placeRecognizedRow, readClipboard, skuKey, textToImages } from './orderClipboard'
import { readOrderFormDraft, readOrderFormDraftSavedAt, writeOrderFormDraft, removeOrderFormDraft, orderFormHasInput } from './orderFormDraft'
import { RestoredOrderFormNotice } from './RestoredOrderFormNotice'
import { useAbandonedFormDraft, useOpenCleanForm } from './useAbandonedFormDraft'
import { OrderNoVehicleRow } from './OrderNoVehicleRow'
import { missingPurchaseError } from './orderPriceView'
import { beginOrderSaveAttempt, checkOrderSaveAttempt, clearOrderSaveAttempt, readOrderSaveAttempt } from './orderSaveAttempt'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { saveOrderForm } from './orderFormSave'
import { normalizeSupplierName, type Supplier } from './SupplierQuickPicker'
import { OrderFormActions } from './OrderFormActions'
import { OrderStepChips } from './OrderStepChips'
import { useVehicleRefresh, vinFromText } from './orderVehicleRefresh'
import { OrderFormHeader, orderVehicleText } from './OrderFormHeader'
import { CustomerOpenOrders } from './CustomerOpenOrders'
import type { OrderLine } from './OrderLineRow'
import { useLineAutoPrice } from './useLineAutoPrice'
import { useLineSupplierHints } from './useLineSupplierHints'
import { customerDiscountPct } from '../customers/customerDiscount'
import { discountableLine, orderLinePrice, validDiscount } from './orderLineDiscount'
import { OrderLines } from './OrderLines'
import { focusLastLineName, looksLikeProductBarcode, pickSearchFallback } from './orderFormKeys'
import { articleLines, isArticleQuery } from './orderArticleLookup'
import { useArticleNames } from './useArticleNames'
import type { PlainLine } from './OrderSearchCompact'
import { useCustomerSearchKeys } from './useCustomerSearchKeys'
import { OrderLanNotice } from './OrderLanNotice'
import { useAuthStore } from '@/stores/authStore'
import { orderVehicleFromDraft } from './orderVehicleDraft'
function saveRecentItem(key: string, value: string) {
  if (!value) return
  try {
    const raw = localStorage.getItem(key)
    const items: string[] = raw ? JSON.parse(raw) : []
    const next = [value, ...items.filter(i => i !== value)].slice(0, 5)
    localStorage.setItem(key, JSON.stringify(next))
  } catch (err) {
    console.error('Failed to save to localStorage:', err)
  }
}

function getRecentItems(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

import { formatMoney } from '@/lib/utils'
import type { Customer, CustomerVehicle } from '@/types/customer'
import { orderDiscount, orderPaidAmount, orderLineAmounts } from './orderMoney'

// ─── Helpers ───
// Марка за VIN — vinDecode.ts (12.12.2026: разом із моделлю й роком).

function uniqueSuppliers(list: Supplier[]): Supplier[] {
  const seen = new Set<string>()
  return list.filter((supplier) => {
    const key = normalizeSupplierName(supplier.name)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Рядок позиції бланка — опис у OrderLineRow.tsx. */
type ItemRow = OrderLine

const EMPTY_ITEM: ItemRow = { name: '', sku: '', qty: '1', sell_price: '0', supplier_id: '', expected_date: '', product_id: null, item_type: 'product', buy_price: '0', source_type: 'supplier' }

interface FormBackup {
  items: ItemRow[]; customerId: string; selectedCustomer: Customer | null
  selectedVehicle: CustomerVehicle | null; vehicles: CustomerVehicle[]
  loadedVehicleInfo: { make?: string; model?: string; year?: number; vin?: string } | null
  loadedOrderVersion?: string; comment: string; isUrgent: boolean; step: 1 | 2 | 3 | 4
  newCustName: string; newCustPhone: string; newVehBrand: string; newVehModel: string
  newVehYear: string; newVehVin: string; showAddCustomer: boolean; showAddVehicle: boolean
  draftHint: CustomerOrder | null; totalPaid: number; loadedStatus: string
  orderDiscountKop?: number
  extraCars?: OrderExtraCar[]; activeCar?: string | null
}

export default function OrderFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const user = useAuthStore((state) => state.session?.user)
  const key = `forsage:order-form:v1:${user?.app_metadata?.tenant_id ?? 'local'}:${user?.id ?? 'anonymous'}:${id ?? 'new'}:${params.toString()}`
  const [revision, setRevision] = useState(0)
  // 05.12.2026 (власник: «плюс — завжди нове»): покинутий новий бланк спершу йде в «Чернетки» (useAbandonedFormDraft.ts).
  const clearing = useOpenCleanForm(key, !id && !params.get('draftId'), () => setRevision((value) => value + 1))
  if (clearing) return <Layout title="Нове замовлення"><p role="status" className="p-4 text-sm text-gray-600" data-order-form-clearing>Попередній незбережений бланк записується в «Чернетки»…</p></Layout>
  return <OrderFormEditor key={`${key}:${revision}`} backupKey={key} onReset={() => setRevision((value) => value + 1)} />
}

function OrderFormEditor({ backupKey, onReset }: { backupKey: string; onReset: () => void }) {
  const canSeeSupplierPurchase = useStaffRights().purchase_prices
  const [initialBackup] = useState(() => {
    try { return { backup: readOrderFormDraft<FormBackup>(backupKey), savedAt: readOrderFormDraftSavedAt(backupKey), pending: readOrderSaveAttempt(backupKey), error: '' } }
    catch (error) { return { backup: null, savedAt: null, pending: null, error: (error as Error).message } }
  })
  const backup = initialBackup.backup
  const [pendingSave, setPendingSave] = useState(initialBackup.pending)
  const [checkingSave, setCheckingSave] = useState(false)
  const backupFinished = useRef(false)
  const [backupState, setBackupState] = useState('')
  const [discardPrompt, setDiscardPrompt] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const { back, returnTo } = useViewNavigation('/orders')
  function showSavedOrder(orderId: string) {
    const target = '/orders/' + orderId
    if (returnTo.split('?')[0] === target) back()
    else navigate(target, { state: location.state })
  }
  const [searchParams] = useSearchParams()
  const { id } = useParams()
  const [loading, setLoading] = useState(!backup && Boolean(id || searchParams.get('draftId')))
  const [loadError, setLoadError] = useState('')
  const sourceDraftId = !id ? searchParams.get('draftId') : null
  // 05.12.2026 (пакет 170): новий бланк відкрито з незбереженої копії — плашка «Почати нове» (RestoredOrderFormNotice.tsx).
  const [restoredOpen, setRestoredOpen] = useState(() => !!backup && !id && !sourceDraftId && orderFormHasInput(backup))
  const [formReady, setFormReady] = useState(!initialBackup.error && !backup && !id && !sourceDraftId)
  const [totalPaid, setTotalPaid] = useState(0)
  // 07.12.2026: знижка на все замовлення (ставить каса) — «До сплати» тут рахував без неї.
  const [orderDiscountKop, setOrderDiscountKop] = useState(0)
  const [loadedStatus, setLoadedStatus] = useState('lead')
  const [draftHint, setDraftHint] = useState<CustomerOrder | null>(null)
  const [draftHintOpen, setDraftHintOpen] = useState(!!sourceDraftId)

  // ORD-3: на десктопі (≥1024px) показуємо всі секції на одному екрані без кроків
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)')
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  // Wizard state
  // 05.12.2026 (пакет 170, рекомендація 5): на телефоні новий бланк відкривається одразу на товарах — клієнта й авто
  // додають кнопками кроків угорі (замовлення без клієнта теж можна зберегти). На ПК усе й так на одному екрані.
  const [step, setStep] = useState<1 | 2 | 3 | 4>(() => !isDesktop && !id && !searchParams.get('customerId') && !searchParams.get('customer_id') ? 3 : 1)

  // Step 1: Customer
  const [customerId, setCustomerId] = useState('')
  const customerLocked = Boolean(id && totalPaid > 0 && customerId)
  const [loadedOrderVersion, setLoadedOrderVersion] = useState<string>()
  const [customerSearch, setCustomerSearch] = useState('')
  const [defaultCustomers, setDefaultCustomers] = useState<Customer[]>([])
  const [searchedCustomers, setSearchedCustomers] = useState<Customer[]>([])
  const [defaultCustomersLoading, setDefaultCustomersLoading] = useState(true)
  const [searchCustomersLoading, setSearchCustomersLoading] = useState(false)
  const [defaultCustomersError, setDefaultCustomersError] = useState('')
  const [searchCustomersError, setSearchCustomersError] = useState('')
  const [customerReadRevision, setCustomerReadRevision] = useState(0)
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  
  // Inline Create Customer
  const [showAddCustomer, setShowAddCustomer] = useState(false)
  const [newCustName, setNewCustName] = useState('')
  const [newCustPhone, setNewCustPhone] = useState('')
  const [addingCustomer, setAddingCustomer] = useState(false)

  // Step 2: Vehicle
  const [vehicles, setVehicles] = useState<CustomerVehicle[]>([])
  const [customerVehiclesError, setCustomerVehiclesError] = useState('')
  const [customerVehiclesLoading, setCustomerVehiclesLoading] = useState(false)
  const [selectedVehicle, setSelectedVehicle] = useState<CustomerVehicle | null>(null)
  // Авто із замовлення, якого немає в гаражі клієнта — щоб при редагуванні
  // НЕ загубити його (інакше vehicle_info затирався б на null при збереженні)
  const [loadedVehicleInfo, setLoadedVehicleInfo] = useState<{ make?: string; model?: string; year?: number; vin?: string } | null>(null)

  // Inline Create Vehicle
  const [showAddVehicle, setShowAddVehicle] = useState(false)
  const [newVehBrand, setNewVehBrand] = useState('')
  const [newVehModel, setNewVehModel] = useState('')
  const [newVehYear, setNewVehYear] = useState('')
  const [newVehVin, setNewVehVin] = useState('')
  const [addingVehicle, setAddingVehicle] = useState(false)
  const [decodingVin, setDecodingVin] = useState(false)
  const [ocrLoading, setOcrLoading] = useState(false)
  const customerVehicleRequest = useRef(0)
  const vehicleReadRevision = useRef(0)
  const [items, setRawItems] = useState<ItemRow[]>([])
  const articleRows = useRef(items)
  useLayoutEffect(() => { articleRows.current = items }, [items])
  // 10.12.2026: кілька авто в одному замовленні (useOrderCars.ts) — нові рядки йдуть до вибраного авто.
  const cars = useOrderCars(setRawItems)
  const setItems = cars.setItems
  const cardPct = totalPaid || orderDiscountKop ? undefined : customerDiscountPct(selectedCustomer ?? {})
  const pricedItems = useMemo(() => items.map(row => orderLinePrice(row, cardPct)), [items, cardPct])
  const totalKop = useMemo(() => pricedItems.reduce((sum, row) => {
    if (!row.name.trim() || row.item_status === 'canceled' || row.item_status === 'returned') return sum
    const price = orderNumber(row.sell_price) || 0
    const qty = orderNumber(row.qty) || 0
    return sum + orderLineAmounts(Math.round(price * 100), qty, row.core_deposit_amount).total
  }, 0), [pricedItems])
  const activeLines = items.filter(row => row.name.trim() && row.item_status !== 'canceled' && row.item_status !== 'returned')
  const orderQuantity = activeLines.reduce((sum, row) => sum + (orderNumber(row.qty) || 0), 0)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [suppliersReady, setSuppliersReady] = useState(false)
  const [comment, setComment] = useState('')
  const [isUrgent, setIsUrgent] = useState(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  // 02.12.2026: авто, додане в картці клієнта, видно в замовленні — список перечитується на кроці «Автомобіль».
  useVehicleRefresh(step, selectedCustomer?.id, customerVehiclesLoading, (id, list) => {
    if (savingRef.current || id !== selectedCustomer?.id) return
    setVehicles(list)
    setSelectedVehicle(current => current ? (list.find(item => item.id === current.id) ?? current) : current)
  })

  useEffect(() => {
    if (id || backup || initialBackup.error) return
    const vin = searchParams.get('vin')?.trim().toUpperCase() ?? ''
    const make = searchParams.get('make')?.trim() ?? ''
    const model = searchParams.get('model')?.trim() ?? ''
    const yearText = searchParams.get('year')?.trim() ?? ''
    const year = Number.parseInt(yearText, 10)
    if (!vin && !make && !model && !Number.isFinite(year)) return

    setNewVehVin(vin)
    setNewVehBrand(make)
    setNewVehModel(model)
    setNewVehYear(Number.isFinite(year) ? String(year) : '')
    setLoadedVehicleInfo({
      vin: vin || undefined,
      make: make || undefined,
      model: model || undefined,
      year: Number.isFinite(year) ? year : undefined,
    })
    setShowAddVehicle(true)
  }, [id, searchParams])

  // Duplicate order initialization (P1 Fix 9)
  useEffect(() => {
    if (id || backup || initialBackup.error || searchParams.toString()) return
    const raw = sessionStorage.getItem('duplicate_order_payload')
    if (raw) {
      sessionStorage.removeItem('duplicate_order_payload')
      try {
        const payload = JSON.parse(raw)
        const request = ++customerVehicleRequest.current
        if (payload.vehicle_info) setLoadedVehicleInfo(payload.vehicle_info)
        if (payload.customer_id) {
          setCustomerId(payload.customer_id)
          // Load customer
          customerApi.get(payload.customer_id)
            .then((r) => {
              if (request !== customerVehicleRequest.current || savingRef.current) return
              if (r.data?.id !== payload.customer_id) throw Error('Картку клієнта не знайдено')
              setSelectedCustomer(r.data)
              setStep(3)
            })
            .catch(() => {
              if (request === customerVehicleRequest.current && !savingRef.current) {
                setCustomerId('')
                setStep(1)
                toast.error('Не вдалося відкрити картку. Перевірте клієнта перед повтором замовлення.')
              }
            })
          // Load vehicles
          customerVehiclesApi.list(payload.customer_id)
            .then((res) => {
              if (request !== customerVehicleRequest.current || savingRef.current) return
              const list = res.data || []
              setVehicles(list)
              if (payload.vehicle_info) {
                const veh = list.find((v) => 
                  v.brand === payload.vehicle_info.make && 
                  v.model === payload.vehicle_info.model && 
                  v.vin === payload.vehicle_info.vin
                )
                if (veh) setSelectedVehicle(veh)
              }
            })
            .catch(() => {})
        }
        // 10.12.2026: повтор замовлення на кілька авто — авто й позиції при них (orderActions.ts дописує car_key).
        cars.loadCars(payload.vehicle_info)
        if (payload.items && payload.items.length > 0) {
          setRawItems(payload.items.map((row: ItemRow) => ({ ...row, local_key: row.local_key ?? crypto.randomUUID() })))
        }
      } catch (e) {
        console.error('Duplication payload error', e)
      }
    }
  }, [id])

  // Чернетка не перетворюється на напівготове замовлення автоматично.
  // Вона висить поруч як список-підказка, а менеджер заповнює нормальну накладну.
  useEffect(() => {
    if (!sourceDraftId || backup || initialBackup.error) return
    let cancelled = false
    orderApi.get(sourceDraftId)
      .then(({ data: draft }) => {
        if (cancelled) return
        const request = ++customerVehicleRequest.current
        setDraftHint(draft)
        setDraftHintOpen(true)
        setComment(draft.comment ?? '')
        if (draft.customer) {
          setCustomerId(draft.customer.id)
          customerApi.get(draft.customer.id)
            .then((result) => { if (request === customerVehicleRequest.current && !savingRef.current && !cancelled) setSelectedCustomer(result.data) })
            .catch(() => {})
          customerVehiclesApi.list(draft.customer.id)
            .then((result) => {
              if (request !== customerVehicleRequest.current || savingRef.current || cancelled) return
              setVehicles(result.data ?? [])
              const matched = (result.data ?? []).find((vehicle) => vehicle.vin === draft.vehicle_info?.vin)
              if (matched) setSelectedVehicle(matched)
            })
            .catch(() => {})
        }
        if (draft.vehicle_info) setLoadedVehicleInfo(draft.vehicle_info)
        setStep(3)
      })
      .catch(() => {
        if (cancelled) return
        toast.error('Чернетку не знайдено')
        navigate('/orders?tab=drafts')
      })
      .finally(() => { if (!cancelled) { setFormReady(true); setLoading(false) } })
    return () => { cancelled = true }
  }, [sourceDraftId, navigate])

  // Load existing order details for editing (P0 Fix 1)
  useEffect(() => {
    if (!id || backup || initialBackup.error) return
    let cancelled = false
    setLoading(true)
    orderApi.get(id)
      .then((r) => {
        if (cancelled) return
        const o = r.data
        if (!o?.updated_at) throw new Error('Не отримано актуальну версію замовлення')
        const request = ++customerVehicleRequest.current
        setLoadedOrderVersion(o.updated_at)
        setTotalPaid(orderPaidAmount(o))
        setOrderDiscountKop(orderDiscount(o))
        setLoadedStatus(o.status)
        const linkedId = o.customer_id === undefined ? o.customer?.id : o.customer_id
        setCustomerId(linkedId ?? '')
        setSelectedCustomer(null)
        setSelectedVehicle(null)
        setVehicles([])
        // Keep the order's own vehicle data even if the customer/garage request is offline.
        if (o.vehicle_info) setLoadedVehicleInfo(o.vehicle_info)
        const carOf = cars.loadCars(o.vehicle_info)

        // Load customer
        if (linkedId) {
          const linked = o.customer?.id === linkedId ? o.customer : null
          const fallbackCust: Customer = {
            id: linkedId,
            phone: linked?.phone ?? '',
            full_name: linked?.full_name ?? null,
            email: '',
            debt_balance: 0,
            notes: null,
            tags: [],
            price_tier_id: null,
            price_tier: null,
            bonus_balance: 0,
            vip_level: 'standard',
            risk_profile: 'low',
            card_barcode: null,
            primary_vin: o.vehicle_info?.vin ?? null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            deleted_at: null,
          }
          setSelectedCustomer(fallbackCust)
          customerApi.get(linkedId)
            .then((res) => {
              if (request !== customerVehicleRequest.current || savingRef.current || cancelled) return
              if (res.data?.id === linkedId) setSelectedCustomer(res.data)
              else setSelectedCustomer(fallbackCust)
            })
            .catch(() => {
              if (request !== customerVehicleRequest.current || savingRef.current || cancelled) return
              setSelectedCustomer(fallbackCust)
            })
          
          // Load vehicles
          customerVehiclesApi.list(linkedId)
            .then((res) => {
              if (request !== customerVehicleRequest.current || savingRef.current || cancelled) return
              const list = res.data || []
              setVehicles(list)
              if (o.vehicle_info) {
                const veh = list.find((v) =>
                  v.brand === o.vehicle_info?.make &&
                  v.model === o.vehicle_info?.model &&
                  v.vin === o.vehicle_info?.vin
                )
                if (veh) setSelectedVehicle(veh)
                // Авто є в замовленні, але не в гаражі — зберігаємо, щоб не загубити
                else setLoadedVehicleInfo(o.vehicle_info as any)
              }
            })
            .catch(() => { if (request === customerVehicleRequest.current && !savingRef.current && !cancelled && o.vehicle_info) setLoadedVehicleInfo(o.vehicle_info) })
        } else if (o.vehicle_info) {
          // Замовлення без клієнта, але з авто — теж не губимо
          setLoadedVehicleInfo(o.vehicle_info as any)
        }
        
        // Set comment & urgency
        let cleanComment = o.comment ?? ''
        if (cleanComment.includes('[ТЕРМІНОВО]')) {
          setIsUrgent(true)
          cleanComment = cleanComment.replace('[ТЕРМІНОВО]', '').trim()
        }
        setComment(cleanComment)
        
        // Суми оплат змінюються лише під час розрахунку.
        
        // Items
        if (o.items && o.items.length > 0) {
          setRawItems(rowsWithCars(o.items.map(item => ({
            id: item.id,
            name: item.name,
            sku: item.sku ?? '',
            qty: item.qty.toString(),
            sell_price: (item.sell_price / 100).toString(),
            core_deposit_amount: item.core_deposit_amount,
            sell_manual: item.sell_price > 0,
            supplier_id: item.supplier_id ?? '',
            expected_date: item.expected_date ? item.expected_date.split('T')[0] : '',
            product_id: item.product_id ?? null,
            item_type: item.item_type ?? 'product',
            item_status: item.item_status,
            buy_price: item.buy_price ? (item.buy_price / 100).toString() : '0',
            source_type: item.source_type ?? (item.product_id ? 'warehouse' : 'supplier'),
          })), carOf))
          // 24.11.2026 (план C2): збережені мініатюри позицій — щоб їх було видно й можна було прибрати.
          void readOrderItemPhotos(o.id).then(photos => {
            if (Object.keys(photos).length) setItems(rows => rows.map(row => row.id && photos[row.id] && row.photo_data_url === undefined ? { ...row, photo_data_url: photos[row.id] } : row))
          })
        }
        // Редагування: клієнт і авто вже відомі — одразу переходимо до позицій,
        // щоб не показувати екран вибору клієнта «з нуля» (плутало користувачів)
        setStep(3)
        setFormReady(true)
      })
      .catch(() => { if (!cancelled) setLoadError('Не вдалося завантажити замовлення. Нічого не змінено.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [id])

  // Швидка націнка: відсотки та округлення беремо з Налаштувань магазину.
  const [quickPercents, setQuickPercents] = useState<number[]>([])
  const [priceRounding, setPriceRounding] = useState<{ enabled: boolean; step: number; dir: 'up' | 'down' | 'nearest' }>({ enabled: false, step: 100, dir: 'nearest' })
  useEffect(() => {
    adminApi.getSettings()
      .then((r) => {
        const s = r.data
        const pcts = Array.isArray(s.quick_percents) ? s.quick_percents.filter((n) => Number(n) > 0) : []
        setQuickPercents(pcts)
        setPriceRounding({
          enabled: s.price_rounding_enabled === true,
          step: Number(s.price_rounding_step) || 100,
          dir: s.price_rounding_dir === 'up' || s.price_rounding_dir === 'down' ? s.price_rounding_dir : 'nearest',
        })
      })
      .catch(() => {})
  }, [])


  useEffect(() => {
    if (!backup) return
    setRawItems(backup.items); cars.restoreCars(backup.extraCars, backup.activeCar)
    setCustomerId(backup.customerId ?? ''); setSelectedCustomer(backup.selectedCustomer ?? null)
    setSelectedVehicle(backup.selectedVehicle ?? null); setVehicles(backup.vehicles ?? [])
    setLoadedVehicleInfo(backup.loadedVehicleInfo ?? null); setLoadedOrderVersion(backup.loadedOrderVersion)
    setComment(backup.comment ?? ''); setIsUrgent(backup.isUrgent ?? false)
    setStep(id && backup.customerId && backup.totalPaid && backup.step === 1 ? 3 : backup.step ?? 1)
    setNewCustName(backup.newCustName ?? ''); setNewCustPhone(backup.newCustPhone ?? '')
    setNewVehBrand(backup.newVehBrand ?? ''); setNewVehModel(backup.newVehModel ?? ''); setNewVehYear(backup.newVehYear ?? ''); setNewVehVin(backup.newVehVin ?? '')
    setShowAddCustomer(backup.showAddCustomer ?? false); setShowAddVehicle(backup.showAddVehicle ?? false)
    setDraftHint(backup.draftHint ?? null); setTotalPaid(backup.totalPaid ?? 0); setOrderDiscountKop(backup.orderDiscountKop ?? 0); setLoadedStatus(backup.loadedStatus ?? 'lead')
    setFormReady(true)
  }, [backup])

  const snapshot: FormBackup = { items, customerId, selectedCustomer, selectedVehicle, vehicles, loadedVehicleInfo, loadedOrderVersion, comment, isUrgent, step,
    newCustName, newCustPhone, newVehBrand, newVehModel, newVehYear, newVehVin, showAddCustomer, showAddVehicle, draftHint, totalPaid, loadedStatus, orderDiscountKop,
    extraCars: cars.extraCars, activeCar: cars.activeCar }
  const snapshotRef = useRef(snapshot)
  const readyRef = useRef(formReady)
  useLayoutEffect(() => { snapshotRef.current = snapshot; readyRef.current = formReady })
  const snapshotJson = JSON.stringify(snapshot)
  useEffect(() => {
    if (!formReady || backupFinished.current) return
    const timer = window.setTimeout(() => {
      if (backupFinished.current) return
      const ok = writeOrderFormDraft(backupKey, snapshotRef.current)
      // 28.11.2026 (пакет 6): копія на пристрої — тихий запобіжник від падіння; на екрані лише коли вона не вдалась.
      setBackupState(ok ? '' : 'Не вдалося зберегти форму на пристрої. Збережіть замовлення перед виходом.')
    }, 300)
    return () => window.clearTimeout(timer)
  }, [backupKey, formReady, snapshotJson])
  // Копія при закритті вкладки; покинутий новий бланк із позиціями — у «Чернетки» (useAbandonedFormDraft.ts).
  const pendingRef = useRef<unknown>(pendingSave)
  useLayoutEffect(() => { pendingRef.current = pendingSave || savingRef.current })
  useAbandonedFormDraft({ backupKey, isNew: !id && !sourceDraftId, readyRef, finishedRef: backupFinished, pendingRef, snapshotRef })

  // Load default/recent customers on mount
  useEffect(() => {
    let cancelled = false
    setDefaultCustomersLoading(true)
    setDefaultCustomersError('')
    void readOrderList(() => customerApi.list({ per_page: 5, sort: 'recent' }), 'Не вдалося завантажити клієнтів. Це не означає, що їх немає в базі.')
      .then(result => {
        if (cancelled) return
        if (result.error) setDefaultCustomersError(result.error)
        else setDefaultCustomers(result.data ?? [])
      })
      .finally(() => { if (!cancelled) setDefaultCustomersLoading(false) })
    return () => { cancelled = true }
  }, [customerReadRevision])

  useEffect(() => {
    supplierApi.list({ per_page: 200, is_active: 'true' })
      .then((r) => { setSuppliers(uniqueSuppliers((r as any).data ?? [])); setSuppliersReady(true) })
      .catch(() => {})
  }, [])

  // Auto-search customers
  useEffect(() => {
    const query = customerSearch.trim()
    if (query.length < 2) {
      setSearchedCustomers([])
      setSearchCustomersLoading(false)
      setSearchCustomersError('')
      return
    }

    let cancelled = false
    setSearchCustomersLoading(true)
    setSearchCustomersError('')
    const timer = window.setTimeout(() => {
      void readOrderList(() => customerApi.list({ search: query, per_page: 8 }), 'Не вдалося перевірити клієнта. Повторіть пошук перед створенням нової картки.')
        .then(result => {
          if (cancelled) return
          if (result.error) setSearchCustomersError(result.error)
          else setSearchedCustomers(result.data ?? [])
        })
        .finally(() => { if (!cancelled) setSearchCustomersLoading(false) })
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [customerSearch, customerReadRevision])

  // A VIN hint may fill a blank brand/model/year, but must never erase a manual/OCR value (useVinAutofill.ts).
  useVinAutofill(newVehVin, [
    { value: newVehBrand, set: setNewVehBrand, from: decoded => decoded.make },
    { value: newVehModel, set: setNewVehModel, from: decoded => decoded.model },
    { value: newVehYear, set: setNewVehYear, from: decoded => decoded.year ? String(decoded.year) : undefined },
  ])

  // Selection handlers
  useEffect(() => () => { customerVehicleRequest.current++; vehicleReadRevision.current++ }, [])
  function invalidateVehicleRead() {
    vehicleReadRevision.current++
    setDecodingVin(false)
    setOcrLoading(false)
  }
  function beginVehicleRead() {
    const revision = ++vehicleReadRevision.current
    const customerRequest = customerVehicleRequest.current
    return () => revision === vehicleReadRevision.current && customerRequest === customerVehicleRequest.current
      && !savingRef.current && !backupFinished.current
  }
  function handleSkipCustomer() {
    if (customerLocked) return
    invalidateVehicleRead()
    customerVehicleRequest.current++
    setSelectedCustomer(null)
    setCustomerId('')
    setSelectedVehicle(null)
    setLoadedVehicleInfo(null)
    setVehicles([])
    setCustomerVehiclesError('')
    setCustomerVehiclesLoading(false)
    setStep(3)
    focusProductSearch()
  }

  /** 27.11.2026, огляд: після вибору клієнта курсор не ставав у пошук товару. На телефоні не чіпаємо — там кроки. */
  function focusProductSearch() {
    if (isDesktop) window.requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }))
  }

  function handleCustomerSelect(c: Customer) {
    if (customerLocked && c.id !== customerId) return
    focusProductSearch()
    invalidateVehicleRead()
    const request = ++customerVehicleRequest.current
    if (customerId && customerId !== c.id) {
      setLoadedVehicleInfo(null)
      setShowAddVehicle(false)
      setNewVehVin(''); setNewVehBrand(''); setNewVehModel(''); setNewVehYear('')
    }
    setSelectedVehicle(null)
    setVehicles([])
    setSelectedCustomer(c)
    setCustomerId(c.id)
    setCustomerSearch('')
    setShowAddCustomer(false)
    setCustomerVehiclesLoading(true)
    setCustomerVehiclesError('')

    // Load customer vehicles
    readOrderList(() => customerVehiclesApi.list(c.id), 'Не вдалося перевірити автомобілі клієнта. Повторіть завантаження перед додаванням авто.')
      .then((r) => {
        if (request !== customerVehicleRequest.current || savingRef.current) return
        if (r.error) {
          setCustomerVehiclesError(r.error)
          setStep(2)
          return
        }
        const list = r.data ?? []
        setVehicles(list)
        // ORD-4: якщо авто рівно одне — підставляємо й одразу до товарів
        if (list.length === 1) {
          setSelectedVehicle(list[0])
          setStep(3)
        } else {
          setStep(2)
        }
      })
      .finally(() => {
        if (request !== customerVehicleRequest.current || savingRef.current) return
        setCustomerVehiclesLoading(false)
      })
  }

  function handleVehicleSelect(v: CustomerVehicle | null) {
    invalidateVehicleRead()
    customerVehicleRequest.current++
    setSelectedVehicle(v)
    setLoadedVehicleInfo(null)
    setShowAddVehicle(false)
    setCustomerVehiclesError('')
    setCustomerVehiclesLoading(false)
    setStep(3)
  }

  // Query parameter support, after selection handlers are initialized.
  useEffect(() => {
    if (backup || id || initialBackup.error) return
    let cancelled = false
    const request = customerVehicleRequest.current
    const qCustomerId = searchParams.get('customer_id') || searchParams.get('customerId')
    if (qCustomerId) {
      customerApi.get(qCustomerId)
        .then((r) => {
          if (cancelled || request !== customerVehicleRequest.current || savingRef.current) return
          if (r.data?.id !== qCustomerId) throw Error('Картку клієнта не знайдено')
          handleCustomerSelect(r.data)
        })
        .catch(() => {
          if (!cancelled && request === customerVehicleRequest.current && !savingRef.current) toast.error('Не вдалося відкрити картку. Виберіть клієнта перед збереженням.')
        })
    }
    return () => { cancelled = true }
  }, [searchParams])

  // Create handlers
  const customerCreateBusy = useRef(false)
  const vehicleCreateBusy = useRef(false)
  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault()
    if (customerCreateBusy.current || savingRef.current) return
    if (customerListLoading || customerListError) return
    if (!newCustPhone.trim()) {
      toast.error('Введіть номер телефону')
      return
    }
    customerCreateBusy.current = true
    const request = customerVehicleRequest.current
    setAddingCustomer(true)
    try {
      const res = await customerApi.quickCreate(newCustPhone.trim(), newCustName.trim())
      if (res.data && request === customerVehicleRequest.current && !savingRef.current) {
        toast.success(res.meta?.reused ? 'Клієнт уже є в базі — вибрано його картку' : 'Клієнта створено!')
        saveRecentItem('recent_phones', newCustPhone.trim())
        handleCustomerSelect(res.data)
      }
    } catch (err) {
      // Телефон уже в базі — не глухий кут, а підставляємо існуючого клієнта
      if (err instanceof Error && /вже існує/i.test(err.message)) {
        try {
          const found = await customerApi.list({ search: newCustPhone.trim(), page: 1, per_page: 8 })
          const matches = exactPhoneMatches(found.data, newCustPhone)
          const existing = matches.length === 1 ? matches[0] : null
          if (existing && request === customerVehicleRequest.current && !savingRef.current) {
            toast.success(`Клієнт уже є в базі — вибрано: ${existing.full_name ?? existing.phone}`)
            handleCustomerSelect(existing)
            return
          }
        } catch { /* впадемо в загальну помилку нижче */ }
      }
      toast.error(err instanceof Error ? err.message : 'Помилка при створенні клієнта')
    } finally {
      customerCreateBusy.current = false
      setAddingCustomer(false)
    }
  }

  async function handleDecodeVin() {
    if (savingRef.current || vehicleCreateBusy.current) return
    const vin = newVehVin.trim()
    if (vin.length < 11) { toast.error('Введіть VIN (мінімум 11 символів)'); return }
    const isCurrent = beginVehicleRead()
    setOcrLoading(false)
    setDecodingVin(true)
    try {
      const { data } = await api.get<{ data: { make: string; model: string; year: string } }>(
        `/api/v1/vin/decode?vin=${encodeURIComponent(vin)}`,
      )
      if (!isCurrent()) return
      if (data.make) setNewVehBrand(data.make)
      if (data.model) setNewVehModel(data.model)
      if (data.year) setNewVehYear(String(data.year))
      if (data.make || data.model) toast.success('VIN декодовано')
      else toast.warning('Сервіс не повернув марку/модель за цим VIN')
    } catch (e) {
      if (isCurrent()) toast.error(e instanceof Error ? e.message : 'Помилка декодування VIN')
    } finally {
      if (isCurrent()) setDecodingVin(false)
    }
  }

  async function handleVinPhoto(file: File) {
    if (savingRef.current || vehicleCreateBusy.current) return
    const isCurrent = beginVehicleRead()
    setDecodingVin(false)
    setOcrLoading(true)
    try {
      const data = await recognizeVehicleImage(file)
      if (!isCurrent()) return
      if (data.vin) setNewVehVin(data.vin)
      if (data.make) setNewVehBrand(data.make)
      if (data.model) setNewVehModel(data.model)
      if (data.year) setNewVehYear(String(data.year))
      const vehicleLabel = [data.make, data.model, data.year].filter(Boolean).join(' ')
      toast.success(data.vin ? `VIN розпізнано: ${data.vin}` : `Автомобіль розпізнано: ${vehicleLabel}`)
    } catch (error) {
      if (isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося розпізнати фото')
    } finally {
      if (isCurrent()) setOcrLoading(false)
    }
  }
  async function handleCreateVehicle(e: React.FormEvent) {
    e.preventDefault()
    if (vehicleCreateBusy.current || savingRef.current) return
    // 25.11.2026: список авто міг не завантажитись (ПК менеджера) — додати авто все одно можна, щоб не зупиняти замовлення.
    if (customerVehiclesLoading) return
    const existingCar = savedVehicleByVin(vehicles, newVehVin)
    if (existingCar) {
      handleVehicleSelect(existingCar)
      toast.success('Цей VIN уже є в картці клієнта. Вибрано збережене авто.')
      return
    }
    if (!newVehBrand.trim() || !newVehModel.trim()) {
      toast.error('Введіть марку та модель')
      return
    }
    vehicleCreateBusy.current = true
    invalidateVehicleRead()
    const request = customerVehicleRequest.current
    setAddingVehicle(true)
    try {
      const res = await customerVehiclesApi.create(customerId, {
        brand: newVehBrand.trim(),
        model: newVehModel.trim(),
        year: newVehYear ? parseInt(newVehYear) : null,
        vin: newVehVin.trim() || null,
      })
      if (res.data && request === customerVehicleRequest.current && !savingRef.current) {
        toast.success('Автомобіль додано!')
        const saved = res.data
        setVehicles(current => [...current.filter(car => car.id !== saved.id), saved])
        if (newVehVin.trim()) saveRecentItem('recent_vins', newVehVin.trim())
        handleVehicleSelect(saved)
      }
    } catch {
      toast.error('Помилка додавання автомобіля')
    } finally {
      vehicleCreateBusy.current = false
      setAddingVehicle(false)
    }
  }

  // Єдине поле пошуку товару в замовленні: шукаємо ЛИШЕ у власній базі.
  const { search, setSearch, searchResults, setSearchResults, searchLoading, searchError, settledQuery, loadingMore, canLoadMore, loadMore } = useOrderProductSearch()
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null)
  const pickRequest = useRef(0)
  const replacingRef = useRef(false)
  useEffect(() => { replacingRef.current = replaceIndex !== null }, [replaceIndex])
  const searchInputRef = useRef<HTMLInputElement>(null)
  // 05.12.2026 (власник: «щоб можна було знайти клієнта по штрихкоду картки»): картка клієнта, відсканована в пошук товару.
  useCustomerCardScan({ query: search, settledQuery, loading: searchLoading, productCount: searchResults.length, onCustomer: customer => {
    setSearch('')
    if (!selectedCustomer) { handleCustomerSelect(customer); toast.success('Клієнт за карткою: ' + (customer.full_name || customer.phone)); return }
    if (selectedCustomer.id === customer.id) { toast.success('Цей клієнт уже вибраний'); return }
    toast.error(`Це картка клієнта ${customer.full_name || customer.phone}. Щоб змінити клієнта, натисніть «змінити».`)
  } })
  /** «Раніше замовляли» і «Де є» під пошуком — для Enter / ↓, коли на складі порожньо (orderFormKeys.ts). */
  const searchExtrasRef = useRef<HTMLDivElement>(null)

  // 09.12.2026: на телефоні — пошук угорі екрана без клавіатури, список заміни видно одразу (orderReplaceSearch.ts).
  function startReplacement(index: number) {
    pickRequest.current++
    setReplaceIndex(index)
    setSearch(items[index].sku || items[index].name)
    showReplaceSearch(searchInputRef.current)
  }

  // Товар не знайдено в базі → одразу додаємо inline-рядок «під замовлення»
  // з підставленою назвою. Без окремого модального вікна — заповнюємо прямо тут.
  function openBackorder() {
    addManualItemRow(search.trim())
    setSearch('')
    setSearchResults([])
  }
  function addProductAsItem(p: Product) {
    if (savingRef.current || backupFinished.current) return
    const target = replaceIndex !== null ? items[replaceIndex] : undefined
    if (replaceIndex !== null && !canReplaceLine(articleRows.current[replaceIndex], target)) {
      toast.warning('Рядок змінився. Виберіть позицію для заміни ще раз.')
      setReplaceIndex(null)
      return
    }
    setItems((rows) => {
      const stock = availableStock(p)
      if (replaceIndex !== null) {
        return rows.map((row, index) => index === replaceIndex && canReplaceLine(row, target) ? replaceOrderProduct(row, p) : row)
      }
      const base = rows
      // 10.12.2026: той самий товар додає кількість лише в межах свого авто (orderCars.ts).
      const existingIndex = base.findIndex((row) => row.product_id === p.id && sameOrderTerms(row, {
        car_key: cars.activeCar ?? undefined, qty: '1', sell_price: kopecksToHryvnia(p.retail_price),
        source_type: stock > 0 || p.is_service ? 'warehouse' : 'supplier',
      }))
      if (existingIndex >= 0) {
        return base.map((row, index) => index === existingIndex
          ? { ...row, qty: combinedOrderQty(row.qty, '1') }
          : row)
      }
      return [...base, {
        ...EMPTY_ITEM,
        local_key: crypto.randomUUID(),
        name: p.name,
        // 30.11.2026 (пакет Б): службовий код «AUTO-…» у рядок замовлення не кладемо — людині він нічого не каже.
        // 05.12.2026: у картки внутрішній код, а шукали номер виробника з її назви — у рядок стає цей номер.
        sku: cardLineSku(p, search),
        sell_price: kopecksToHryvnia(p.retail_price),
        buy_price: p.purchase_price ? kopecksToHryvnia(p.purchase_price) : '0',
        product_id: p.id,
        core_deposit_amount: p.requires_core_return ? p.core_deposit_amount : undefined,
        stock,
        source_type: stock > 0 || p.is_service ? 'warehouse' : 'supplier',
        item_type: p.is_service ? 'service' : 'product',
      }]
    })
    setSearch('')
    setSearchResults([])
    toast.success(replaceIndex !== null ? target?.product_id === p.id ? 'Цей товар уже в рядку.' : 'Товар замінено. Кількість і ціна продажу збережені.' : `Додано: ${p.name}`)
    setReplaceIndex(null)
    // 27.11.2026, огляд: після «Додати» курсор зникав — для наступної позиції знову клікали в пошук.
    focusSearchAfterPick(searchInputRef.current, replaceIndex !== null)
  }
  // 30.11.2026 (пакет Б, п. 8): одна таблиця результатів — наші картки, товари постачальників і аналоги (orderSearchRows.ts).
  // Під час заміни товару в рядку — лише наші картки, постачальників не питаємо.
  // 05.12.2026: за номером показуємо сам товар, решта — за кнопкою (useOrderSearchRows.ts, orderSearchFocus.ts).
  const { supplierAnswers, searchRows, searchColumns, searchFocus } = useOrderSearchRows({ search, searchResults, replacing: replaceIndex !== null })
  // Enter, натиснутий, поки постачальники ще відповідають, чекає сам товар, а не бере схожий.
  const keyboardPick = useKeyboardPick({ query: search, settledQuery, loading: searchLoading || searchFocus.waiting, items: searchRows,
    onPick: (row: OrderSearchRow) => { pickSearchRow(row, replaceIndex !== null, ours => { void addAvailableOurs(ours) }, addSupplierOffer) } })

  // 23.11.2026 (план B1b): «У замовлення» з аналогів у «Товарах» відкриває нове замовлення з ?product=<товар>.
  // Товар додається звичним шляхом форми — один раз, коли форма готова.
  const productFromLink = !id ? productIdFromParam(searchParams.get('product')) : null
  const productFromLinkDone = useRef(false)
  const addProductRef = useRef(addProductAsItem)
  useEffect(() => { addProductRef.current = addProductAsItem })
  useEffect(() => {
    if (!productFromLink || !formReady || productFromLinkDone.current) return
    productFromLinkDone.current = true
    void productApi.get(productFromLink).then(found => { addProductRef.current(found.data) }, () => { toast.error('Товар для замовлення не знайдено') })
  }, [productFromLink, formReady])

  // Копіювання списку для месенджера (підтвердження клієнту)
  // 05.12.2026 (пакет 170): текст для Вайбера — orderViberText.ts (без артикулів і хвоста постачальника).
  // 10.12.2026: на кілька авто — загальний текст по авто, і окремий під кожним авто (formCarViberText).
  const viberForm = () => ({ items: pricedItems, selectedVehicle, loadedVehicleInfo, fullyPaid: totalPaid >= totalKop - discountKop && totalKop > 0, discountKop,
    suppliers: suppliers.map(supplier => supplier.name), extraCars: cars.extraCars })
  const formViberText = () => formOrderViberText(viberForm())

  // Замовлення з поточного стану бланка для документів, ще до збереження (orderFormPrint.ts; з 10.12.2026 — і наступні авто).
  const buildOrderForDocs = () => buildOrderForDocsFromForm({
    id, rows: pricedItems, customer: selectedCustomer, vehicle: selectedVehicle, loadedVehicleInfo,
    extraCars: cars.extraCars, totalKop, discountKop, totalPaid, comment,
  })

  // Рахунок-фактура, видаткова накладна, бланк — orderFormPrint.ts.
  function printDoc(kind: 'invoice' | 'delivery' | 'form') { printOrderFormDocument(kind, items, buildOrderForDocs) }

  // Items manipulation
  function removeItem(i: number) { pickRequest.current++; setItems((p) => p.filter((_, idx) => idx !== i)); setReplaceIndex(null) }

  // 22.11.2026 (етап 2 плану): скриншот кошика постачальника → позиції замовлення.
  // Вставка Ctrl+V будь-де на бланку, перетягування файла або невелика кнопка біля списку позицій.
  const [cartBusy, setCartBusy] = useState(false)
  const cartBusyRef = useRef(false)
  // 24.11.2026 (рішення власника): одне завантаження фото додає всі товари в це замовлення; ще фото в те саме
  // замовлення — ще товари (нічого не замінюється). Кілька фото за раз розбираються по черзі.
  async function addCartScreenshot(input: File | File[] | null, fromText = false) {
    const files = (Array.isArray(input) ? input : input ? [input] : []).filter((file) => file.type.startsWith('image/')).slice(0, 10)
    if (!files.length || cartBusyRef.current || savingRef.current) return
    cartBusyRef.current = true
    setCartBusy(true)
    try {
      const { recognizeCartScreenshot, CART_TEXT_INSTRUCTION } = await import('./orderCartScreenshot')
      let added = 0, skipped = 0, empty = 0, fromStock = 0, linked = 0
      for (const file of files) {
        const result = fromText ? await recognizeCartScreenshot(file, CART_TEXT_INSTRUCTION) : await recognizeCartScreenshot(file)
        skipped += result.skipped
        if (!result.rows.length) { empty += 1; continue }
        added += result.rows.length
        // 25.11.2026: розкласти по місцях — позицію з артикулом шукаємо в базі (склад чи постачальник).
        const placed = await Promise.all(result.rows.map(async (row) => {
          if (skuKey(row.sku).length < 3) return placeRecognizedRow(row, [])
          try { return placeRecognizedRow(row, (await productApi.search(row.sku, 10, { silent: true })).data ?? []) } catch { return placeRecognizedRow(row, []) }
        }))
        linked += placed.filter((row) => row.product_id).length
        fromStock += placed.filter((row) => row.source_type === 'warehouse').length
        setItems((current) => [
          ...current.filter((row) => row.name.trim() || row.sku.trim()),
          ...placed.map((row) => ({ ...EMPTY_ITEM, local_key: crypto.randomUUID(), ...row })),
        ])
      }
      if (!added) { toast.error(fromText ? 'У тексті не знайдено позицій.' : 'На скриншоті не знайдено позицій. Спробуйте чіткіший знімок кошика.'); return }
      const photos = fromText ? ' з тексту' : files.length > 1 ? ` з ${files.length} фото` : ' зі скриншота'
      const placedNote = linked ? `; знайдено в базі: ${linked}${fromStock ? ` (на складі: ${fromStock})` : ''}` : ''
      toast.success(`Додано ${added} поз.${photos}${placedNote}${empty ? `; без позицій: ${empty} фото` : ''}${skipped ? `; пропущено без назви: ${skipped}` : ''}. Перевірте кількість і поставте ціни продажу.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося розпізнати скриншот')
    } finally {
      cartBusyRef.current = false
      setCartBusy(false)
    }
  }
  /** 25.11.2026: текст із буфера (кошик чи список) — малюємо на картинці й розпізнаємо тим самим шляхом. */
  async function addClipboardText(text: string) {
    if (cartBusyRef.current || savingRef.current) return
    try {
      await addCartScreenshot(await textToImages(text), true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося розпізнати текст')
    }
  }
  /** Кнопка «Вставити з буфера»: картинка — як скриншот, текст — як список позицій. */
  async function pasteFromClipboard() {
    if (cartBusyRef.current) return
    try {
      const content = await readClipboard()
      if (content.kind === 'images') await addCartScreenshot(content.files)
      else if (content.kind === 'text' && articleLines(content.text)) await articleNames.addArticleList(articleLines(content.text) ?? [])
      else if (content.kind === 'text') await addClipboardText(content.text)
      else toast.error('У буфері немає ні картинки, ні тексту з позиціями. Скопіюйте скриншот або текст кошика.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати буфер обміну')
    }
  }
  const addCartScreenshotRef = useRef(addCartScreenshot)
  const addClipboardTextRef = useRef(addClipboardText)
  const addArticleListRef = useRef<(lines: readonly string[]) => Promise<void>>(async () => undefined)
  useEffect(() => { addCartScreenshotRef.current = addCartScreenshot; addClipboardTextRef.current = addClipboardText })
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.items ?? []).filter((item) => item.kind === 'file' && item.type.startsWith('image/')).map((item) => item.getAsFile()).filter((file): file is File => Boolean(file))
      if (files.length) {
        event.preventDefault()
        void addCartScreenshotRef.current(files)
        return
      }
      // Текст у поле вводу вставляється як завжди; поза полями (просто Ctrl+V у вікні замовлення) — розпізнаємо.
      const text = event.clipboardData?.getData('text/plain') ?? ''
      // 30.11.2026: список артикулів (по одному в рядку) — у поле пошуку або просто у вікно замовлення: кожен стає
      // позицією з назвою з бази, без платного розпізнавання. В інші поля (коментар) текст вставляється як завжди.
      const list = articleLines(text)
      if (list && !replacingRef.current && (!isEditableTarget(event.target) || event.target === searchInputRef.current)) {
        event.preventDefault()
        void addArticleListRef.current(list)
        return
      }
      if (isEditableTarget(event.target) || !isRecognizableText(text)) return
      event.preventDefault()
      void addClipboardTextRef.current(text)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  function addSuggestedPart(part: OrderPartSuggestion) {
    setItems((rows) => [...rows.filter((row) => row.name.trim() || row.sku.trim()), {
      ...EMPTY_ITEM, local_key: crypto.randomUUID(), source_type: 'supplier',
      name: part.name, sku: part.sku, supplier_id: part.supplier_id ?? '',
      ...(part.photo ? { photo_data_url: part.photo } : {}),
      buy_price: part.buy_price > 0 ? kopecksToHryvnia(part.buy_price) : '0',
      sell_price: part.sell_price > 0 ? kopecksToHryvnia(part.sell_price) : '0',
    }])
    setSearch('')
    setSearchResults([])
  }

  // 24.11.2026: товар постачальника з API (Омега) — рядок «під замовлення»: ціна продажу за сіткою, закупка постачальника,
  // очікувана дата — за «днями до відправки» складу. Картка складу не створюється.
  function addSupplierOffer(pick: SupplierOfferPick) {
    setItems((rows) => [...rows.filter((row) => row.name.trim() || row.sku.trim()), { ...EMPTY_ITEM, local_key: crypto.randomUUID(), ...supplierOfferFields(pick) }])
    setSearch('')
    setSearchResults([])
  }

  // 30.11.2026 (власник: «не треба складів… замовляти можемо де завгодно»): позиція лише з назвою, номером і орієнтовною ціною.
  function addPlainLine(line: PlainLine) {
    setItems((rows) => [...rows.filter((row) => row.name.trim() || row.sku.trim()), { ...EMPTY_ITEM, local_key: crypto.randomUUID(), source_type: 'supplier',
      name: line.name, sku: line.sku, sell_price: line.price ? kopecksToHryvnia(line.price) : '0' }])
    setSearch(''); setSearchResults([]); toast.success('Додано: ' + line.name); searchInputRef.current?.focus()
  }

  // 30.11.2026 («Де є»): наш товар з таблиці — картка з каси (точний залишок); аналог, знайдений лише в хмарній копії,
  // беремо з каси за id; не вдалося — шукаємо його номер, щоб менеджер вибрав зі списку.
  async function addAvailableOurs(ours: AvailabilityOurs) {
    const request = replaceIndex === null ? null : ++pickRequest.current
    if (ours.product) { addProductAsItem(ours.product); return }
    try {
      const result = (await productApi.get(ours.id)).data
      if ((request === null || request === pickRequest.current) && result?.id === ours.id) addProductAsItem(result)
    } catch { if (request === null || request === pickRequest.current) setSearch(ours.sku || ours.name) }
  }

  // 30.11.2026 (пакет А): після «Новий рядок» курсор — у назві нового рядка, а не на кнопці.
  const focusNewLine = useRef(false)
  function addManualItemRow(name = '') {
    focusNewLine.current = true
    setItems((rows) => [...rows, { ...EMPTY_ITEM, local_key: crypto.randomUUID(), source_type: 'supplier', name }])
  }
  useEffect(() => {
    if (!focusNewLine.current) return
    focusNewLine.current = false
    // 10.12.2026: кілька авто — новий рядок у переліку вибраного авто (OrderCarSections.tsx), а не першого.
    focusLastLineName(document.querySelector(cars.extraCars.length ? `[data-order-car="${carNumber(cars.extraCars, cars.activeCar)}"]` : '[data-order-items-table]'))
  }, [items.length])

  // 30.11.2026 (слово власника: «вбиваємо артикул — і з бази підтягується назва… копіювати і вставляти артикули»):
  // артикул у назві рядка й вставлений список артикулів (useArticleNames.ts).
  const articleNames = useArticleNames<ItemRow>({ setItems, rows: () => articleRows.current, addProduct: addProductAsItem, addPlain: addPlainLine, addOffer: addSupplierOffer, addManual: addManualItemRow })
  const addArticleList = articleNames.addArticleList; useEffect(() => { addArticleListRef.current = addArticleList })

  // Швидка націнка: рахує ціну продажу від закупки за обраним відсотком,
  // з округленням як у Налаштуваннях (price_rounding_*).
  const MARKUP_PRESETS = [20, 30, 40, 50, 70, 100]
  const markupOptions = quickPercents.length ? quickPercents : MARKUP_PRESETS
  function applyMarkup(index: number, pct: number) {
    setItems((rows) => rows.map((row, i) => {
      if (i !== index) return row
      const buy = orderNumber(row.buy_price ?? '0') || 0
      if (buy <= 0) {
        toast.error('Спершу вкажіть ціну закупки')
        return row
      }
      return { ...row, ...markedUpPrice(buy, pct, priceRounding) }
    }))
  }

  // «За таблицею» й автоціна після введення закупки — useLineAutoPrice.ts (05.12.2026, пакет 167: ціну від постачальника
  // зміна закупки перераховує, ціну картки й ціну, введену людиною, лише піднімає; правила — orderLineAutoPrice.ts).
  const autoPrice = useLineAutoPrice<ItemRow>({ rows: () => articleRows.current, setItems, blocked: () => savingRef.current || backupFinished.current })


  async function createSupplierFromName(name: string): Promise<Supplier | null> {
    const cleanName = name.trim()
    if (!cleanName) { toast.error('Вкажіть назву постачальника'); return null }
    const existing = suppliers.find((supplier) => normalizeSupplierName(supplier.name) === normalizeSupplierName(cleanName))
    if (existing) return existing
    try {
      const { data } = await supplierApi.create({ name: cleanName })
      setSuppliers((current) => uniqueSuppliers([data, ...current]))
      toast.success('Постачальника «' + data.name + '» додано')
      return data
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося додати постачальника')
      return null
    }
  }

  // 05.12.2026 (пакет 167): постачальник у рядку ставиться сам за назвою з підключення (useLineSupplierHints.ts).
  useLineSupplierHints<ItemRow>({ items, setItems, suppliers, ready: suppliersReady, create: createSupplierFromName })

  // Сума до сплати: знижка береться з картки клієнта у касі, у замовленні її не дублюємо.
  const discountKop = Math.min(orderDiscountKop, totalKop)
  const toPayKop = Math.max(0, totalKop - discountKop - totalPaid)
  const surplus = orderEditSurplus(totalKop, discountKop, totalPaid)
  // Save a draft without advancing supply status. Only explicit registration activates it.
  async function handleSave(action: 'save' | 'order' = 'save') {
    if (savingRef.current || pendingSave || initialBackup.error) return
    if (articleNames.checking()) { toast.warning('Перевіряємо артикул. Дочекайтеся відповіді та повторіть збереження.'); return }
    if (items.some(row => row.name.trim() && discountableLine(row, cardPct) && !validDiscount(row.discount_input))) {
      toast.error('Знижка має бути від 0 до 100% і не більше двох знаків після коми')
      setStep(3)
      return
    }
    const validItems = pricedItems.filter((row) => row.name.trim())
    if (!validItems.length) { toast.error('Додайте хоча б одну позицію з назвою'); setStep(3); return }
    const error = validateOrderRows(validItems) ?? (action === 'order' ? missingPurchaseError(validItems, canSeeSupplierPurchase) : null)
    if (error) { toast.error(error); setStep(3); return }
    let vehicleInfo = selectedVehicle
      ? { make: selectedVehicle.brand, model: selectedVehicle.model, year: selectedVehicle.year ?? undefined, vin: selectedVehicle.vin ?? undefined }
      : loadedVehicleInfo
    if (showAddVehicle && selectedCustomer) {
      try { vehicleInfo = orderVehicleFromDraft({ brand: newVehBrand, model: newVehModel, year: newVehYear, vin: newVehVin }) ?? vehicleInfo }
      catch (error) { toast.error(error instanceof Error ? error.message : 'Перевірте дані автомобіля'); setStep(2); return }
    }
    savingRef.current = true
    invalidateVehicleRead()
    customerVehicleRequest.current++
    setSaving(true)
    const payload: CreateOrderPayload = {
      ...(id ? { expected_updated_at: loadedOrderVersion } : {}),
      customer_id: customerId || null,
      ...(!id ? { source: action === 'save' ? 'mobile_draft' as const : 'walk_in' as const } : {}),
      // 10.12.2026: наступні авто — у vehicle_info.cars із номерами своїх позицій (orderCars.ts).
      vehicle_info: vehicleInfoWithCars(vehicleInfo, validItems, cars.extraCars),
      comment: [isUrgent ? '[ТЕРМІНОВО]' : '', comment.trim()].filter(Boolean).join(' ') || null,
      items: validItems.map((row) => ({
        id: carRowId(row), name: row.name.trim(), sku: row.sku.trim() || null,
        product_id: row.product_id || null,
        qty: orderNumber(row.qty),
        sell_price: Math.round(orderNumber(row.sell_price) * 100),
        buy_price: Math.round(orderNumber(row.buy_price ?? '0') * 100),
        supplier_id: row.source_type === 'supplier' ? row.supplier_id || null : null,
        source_type: row.source_type ?? (row.product_id ? 'warehouse' : 'supplier'),
        item_type: row.item_type ?? 'product', item_status: row.item_status,
        expected_date: row.source_type === 'supplier' && row.expected_date ? row.expected_date : null,
        ...(row.photo_data_url !== undefined ? { photo_data_url: row.photo_data_url || null } : {}),
      })),
    }
    try {
      if (!writeOrderFormDraft(backupKey, snapshotRef.current)) throw new Error('Не вдалося зберегти форму на пристрої. Запис замовлення не розпочато.')
      const attempt = isDesktopRuntime() ? beginOrderSaveAttempt(backupKey, payload, id, action === 'order') : null
      if (attempt) setPendingSave(attempt)
      const { order: saved, activationError } = await saveOrderForm(orderApi, { ...payload, ...(attempt ? { operation_id: attempt.operationId } : {}) }, {
        id, version: loadedOrderVersion, activate: action === 'order',
        onPersisted: finishSavedForm,
      })
      if (saved.lan_sync && saved.lan_sync.state !== 'cached') {
        toast.warning(saved.lan_sync.message)
      } else if (activationError) {
        toast.warning('Чернетку збережено, але оформлення не завершено: ' + (activationError instanceof Error ? activationError.message : 'спробуйте з картки замовлення'))
      } else {
        toast.success(action === 'order' ? 'Замовлення оформлено' : id ? 'Зміни збережено' : 'Чернетку збережено')
      }
      showSavedOrder(saved.id)
    } catch (saveError) {
      try {
        if (readOrderSaveAttempt(backupKey)) {
          const recovered = await checkOrderSaveAttempt(backupKey, orderApi.getSaveResult)
          if (recovered) {
            finishSavedForm()
            toast.warning('Замовлення збережене. Відповідь загубилася; відкриваємо наявну картку без повторного запису.')
            showSavedOrder(recovered.id)
            return
          }
          setPendingSave(null)
        }
      } catch {
        toast.error('Результат збереження ще невідомий. Дані форми залишилися; натисніть «Перевірити збереження» перед наступною дією.')
        return
      }
      toast.error(saveError instanceof Error ? saveError.message : 'Помилка збереження. Введені дані залишилися у формі.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  function finishSavedForm() {
    backupFinished.current = true
    try { removeOrderFormDraft(backupKey); clearOrderSaveAttempt(backupKey); setPendingSave(null) }
    catch { toast.warning('Замовлення збережено, але локальний журнал не очищено. При поверненні у форму перевірте результат, не створюйте повторно.') }
  }

  async function handleCheckSave() {
    if (savingRef.current) return
    savingRef.current = true; setCheckingSave(true)
    try {
      const saved = await checkOrderSaveAttempt(backupKey, orderApi.getSaveResult)
      if (saved) { finishSavedForm(); toast.success('Знайдено збережене замовлення'); showSavedOrder(saved.id) }
      else { setPendingSave(null); toast.warning('Попередній запис не відбувся. Можна продовжити редагування та зберегти.') }
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не вдалося перевірити збереження') }
    finally { savingRef.current = false; setCheckingSave(false) }
  }


  function addDraftHintItemToOrder(item: CustomerOrder['items'][number]) {
    const nextRow: ItemRow = {
      ...EMPTY_ITEM,
      local_key: crypto.randomUUID(),
      name: item.name,
      sku: item.sku ?? '',
      qty: String(item.qty || 1),
      sell_price: item.sell_price ? kopecksToHryvnia(item.sell_price) : '0',
      core_deposit_amount: item.core_deposit_amount,
      buy_price: item.buy_price ? kopecksToHryvnia(item.buy_price) : '0',
      product_id: item.product_id ?? null,
      supplier_id: item.supplier_id ?? '',
      item_type: item.item_type ?? 'product',
      source_type: item.source_type ?? (item.product_id ? 'warehouse' : 'supplier'),
    }
    setItems((current) => {
      const emptyIndex = current.findIndex((row) => !row.name.trim())
      if (emptyIndex >= 0) return current.map((row, index) => index === emptyIndex ? nextRow : row)
      return [...current, nextRow]
    })
    setStep(3)
    toast.success(`Додано з чернетки: ${item.name}`)
  }
  // Ctrl+S only saves; it never silently advances the order status.
  const saveRef = useRef(handleSave)
  useLayoutEffect(() => { saveRef.current = handleSave })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  // Customer List to show
  const customerList = customerSearch.trim().length >= 2 ? searchedCustomers : defaultCustomers
  const customerListLoading = customerSearch.trim().length >= 2 ? searchCustomersLoading : defaultCustomersLoading
  const customerListError = customerSearch.trim().length >= 2 ? searchCustomersError : defaultCustomersError
  const hasValidItems = items.some((item) => item.name.trim().length > 0)

  // 30.11.2026 (пакет А, useCustomerSearchKeys.ts): курсор — у пошуку клієнта (був у пошуку товару нижче екрана: телефон
  // клієнта набирався туди); Enter вибирає єдиного знайденого. У редагуванні курсор, як і раніше, у пошуку товару.
  const { inputRef: customerSearchRef, listRef: customerListRef, onKeyDown: onCustomerSearchKey, onType: onCustomerSearchType } = useCustomerSearchKeys({ query: customerSearch, loading: customerListLoading, customers: customerList,
    onPick: handleCustomerSelect, focusWhen: !loading && !id && isDesktop && step === 1,
    // 05.12.2026 (власник: «штрихкод у замовленні не працює?»): скан товару в пошук клієнта, клієнта з таким кодом немає —
    // переносимо в пошук товару й додаємо перший знайдений (orderFormKeys.looksLikeProductBarcode).
    onNoMatch: query => {
      if (!looksLikeProductBarcode(query)) return
      setCustomerSearch('')
      setSearch(query)
      keyboardPick.pickWhenReady(query)
      if (!isDesktop) setStep(3)
      searchInputRef.current?.focus()
    } })

  if (initialBackup.error || loadError) return <Layout title="Замовлення" onBack={back}><p role="alert" className="p-4 text-red-700">{initialBackup.error || loadError}</p><Button onClick={onReset}>Повторити завантаження</Button></Layout>
  if (loading) {
    return (
      <Layout title={id ? "Редагування замовлення" : "Нове замовлення"} onBack={back}>
        <div className="flex items-center justify-center min-h-[300px]">
          <p className="text-gray-400 text-sm">Завантаження даних замовлення...</p>
        </div>
      </Layout>
    )
  }

  return (
    <Layout title={id ? "Редагування замовлення" : "Нове замовлення"} onBack={back}>
      <OrderLanNotice />
      {pendingSave && <div role="alert" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
        <p>Збереження замовлення ще не підтверджене. Спочатку перевірте результат — це не створює новий документ.</p>
        <Button disabled={saving || checkingSave} onClick={handleCheckSave}>Перевірити збереження</Button>
      </div>}
      <fieldset disabled={saving || checkingSave || !!pendingSave} className={`mx-auto min-w-0 max-w-4xl space-y-4 transition-[margin] lg:max-w-none ${draftHintOpen ? 'xl:mr-[26rem]' : ''}`}>
        {restoredOpen && !pendingSave && <RestoredOrderFormNotice savedAt={initialBackup.savedAt} onContinue={() => setRestoredOpen(false)} onStartNew={() => {
          try { removeOrderFormDraft(backupKey) } catch { toast.error('Не вдалося очистити форму'); return }
          backupFinished.current = true
          onReset()
        }} />}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
          <p role="status">{backupState}</p>
          {/* 03.12.2026: на порожньому бланку відкидати нічого — посилання лише коли щось уже введено. */}
          {(discardPrompt || orderFormHasInput(snapshot)) && <button type="button" onClick={() => setDiscardPrompt(true)} className="underline">Відкинути незбережені правки</button>}
        </div>
        {discardPrompt && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          <p>Прибрати введені зміни з цього пристрою? Збережене замовлення не буде видалено.</p>
          <div className="mt-2 flex gap-2">
            <Button variant="danger" onClick={() => {
              try { removeOrderFormDraft(backupKey) } catch { toast.error('Не вдалося очистити форму'); return }
              backupFinished.current = true
              onReset()
            }}>Відкинути правки</Button>
            <Button variant="secondary" onClick={() => setDiscardPrompt(false)}>Продовжити редагування</Button>
          </div>
        </div>}
        
        {/* Step Indicator — лише в покроковому (мобільному) режимі; пройдений крок — кнопка (OrderStepChips.tsx). */}
        {!isDesktop && <OrderStepChips step={step} hasCustomer={Boolean(selectedCustomer)} customerLocked={customerLocked} onStep={setStep} />}

        {/* 30.11.2026 (пакет Б, п. 7): на ПК клієнт і авто — одним рядком над пошуком (замість двох зелених карток і «Специфікації»). */}
        {isDesktop && step > 1 && (
          <OrderFormHeader customerName={selectedCustomer?.full_name ?? null} customerPhone={selectedCustomer?.phone ?? null}
            debtKop={Number((selectedCustomer as { debt_balance?: number } | null)?.debt_balance ?? 0)}
            vehicle={selectedCustomer ? { text: orderVehicleText(selectedVehicle, loadedVehicleInfo), vin: selectedVehicle?.vin ?? loadedVehicleInfo?.vin ?? null } : null}
            vehicleChoosing={step === 2} onChangeCustomer={customerLocked ? undefined : () => setStep(1)} onChangeVehicle={() => setStep(2)} />
        )}
        {/* 30.11.2026 (пакет Б, п. 10): у клієнта вже є відкрите замовлення — підказка дописати туди, а не створювати друге. */}
        {step > 1 && selectedCustomer && (
          <CustomerOpenOrders customerId={selectedCustomer.id} currentOrderId={id}
            onOpen={(orderId, edit) => navigate(edit ? '/orders/' + orderId + '/edit' : '/orders/' + orderId)} />
        )}

        {/* ─────────────── STEP 1: SELECT CUSTOMER ─────────────── */}
        {step === 1 && (
          <div className="space-y-6">
            {isDesktop && step > 1 ? (
              // 30.11.2026 (пакет Б): на ПК вибраний клієнт — у шапці бланка (OrderFormHeader.tsx), окремої картки немає.
              null
            ) : (
            <Card className="max-w-2xl mx-auto lg:max-w-none">
              <div className="text-center space-y-2 mb-6">
                <h3 className="text-lg font-bold text-gray-900">{id ? 'Клієнт замовлення' : 'Нове замовлення'}</h3>
                <p className="text-sm text-gray-500">Оберіть клієнта, щоб розпочати оформлення</p>
              </div>

              {/* Search Bar */}
              <div className="relative mb-6">
                <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  ref={customerSearchRef}
                  data-order-customer-search
                  value={customerSearch}
                  onChange={(e) => { onCustomerSearchType(); setCustomerSearch(e.target.value) }}
                  onKeyDown={onCustomerSearchKey}
                  placeholder="Пошук: Ім'я, Телефон або VIN..."
                  className="w-full bg-gray-50 border border-gray-200 rounded-xl pl-10 pr-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400"
                />
              </div>

              {/* Customers list */}
              {customerListLoading ? (
                <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden mb-6 bg-white" aria-label="Завантаження клієнтів">
                  {Array.from({ length: 3 }, (_, i) => (
                    <div key={i} className="px-4 py-3.5 flex items-center gap-3 animate-pulse">
                      <div className="w-9 h-9 rounded-full bg-gray-100" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-1/2 rounded bg-gray-100" />
                        <div className="h-3 w-1/3 rounded bg-gray-100" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : customerListError ? (
                <OrderReadError message={customerListError} onRetry={() => setCustomerReadRevision(value => value + 1)} />
              ) : customerList.length > 0 ? (
                <div ref={customerListRef} className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden mb-6 bg-white shadow-sm">
                  {customerList.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => handleCustomerSelect(c)}
                      className="w-full text-left px-4 py-3.5 flex items-center justify-between hover:bg-gray-50/50 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
                          <User size={16} />
                        </div>
                        <div>
                          <p className="font-bold text-gray-900 text-sm">{c.full_name ?? 'Без імені'}</p>
                          <p className="text-xs text-gray-400 mt-0.5">{c.phone}</p>
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-2">
                        {c.debt_balance > 0 && (
                          <span className="text-xs bg-red-50 text-red-600 font-semibold px-2 py-0.5 rounded">
                            Борг {formatMoney(c.debt_balance)}
                          </span>
                        )}
                        {c.primary_vin ? (
                          <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded">
                            {vinMake(c.primary_vin)} ({c.primary_vin.slice(0, 6)}...)
                          </span>
                        ) : (
                          <span className="text-[10px] text-gray-300">Немає авто</span>
                        )}
                        <ChevronRight size={16} className="text-gray-400" />
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-center text-gray-400 py-6 border border-dashed border-gray-200 rounded-xl mb-6">
                  Клієнтів не знайдено
                </div>
              )}

              {/* DASHED ADD CUSTOMER BUTTON */}
              {!showAddCustomer ? (
                <div className="space-y-3">
                  {!customerListError && <button
                    disabled={customerListLoading || Boolean(customerListError)}
                    onClick={() => {
                      if (customerListLoading || customerListError) return
                      const phone = customerPhoneFromSearch(customerSearch)
                      if (phone) setNewCustPhone(current => current.trim() ? current : phone)
                      setShowAddCustomer(true)
                    }}
                    className="w-full border-2 border-dashed border-gray-200 hover:border-yellow-400 hover:bg-yellow-50/20 text-gray-600 hover:text-yellow-700 font-semibold py-3 px-4 rounded-xl text-center text-sm transition-all duration-200 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Plus size={16} /> Створити нового клієнта
                  </button>}
                  <button
                    onClick={handleSkipCustomer}
                    className="w-full border border-gray-200 hover:border-gray-300 hover:bg-gray-50 text-gray-700 font-semibold py-3 px-4 rounded-xl text-center text-sm transition-all duration-200 cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    ⚡ Швидке замовлення без клієнта
                  </button>
                </div>
              ) : (
                <form onSubmit={handleCreateCustomer} className="border border-yellow-100 bg-yellow-50/20 rounded-xl p-4 space-y-4">
                  <h4 className="font-bold text-yellow-800 text-sm">Створення нового клієнта</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                      label="Повне ім'я клієнта"
                      value={newCustName}
                      onChange={(e) => setNewCustName(e.target.value)}
                      placeholder="Вардан..."
                      required
                    />
                    <div>
                    <Input
                      label="Телефон клієнта"
                      value={newCustPhone}
                      onChange={(e) => setNewCustPhone(e.target.value)}
                      placeholder="0973829369"
                      required
                    />
                    <CustomerPhoneNotice phone={newCustPhone} quick />
                    {getRecentItems('recent_phones').length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1.5 items-center">
                        <span className="text-[10px] text-gray-400 font-semibold uppercase tracking-wider">Нещодавні:</span>
                        {getRecentItems('recent_phones').map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setNewCustPhone(p)}
                            className="text-[10px] bg-gray-100 hover:bg-yellow-100 text-gray-700 px-2 py-0.5 rounded-full transition font-mono border border-gray-200/50"
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setShowAddCustomer(false)}>Скасувати</Button>
                    <Button type="submit" size="sm" disabled={addingCustomer || customerListLoading || Boolean(customerListError)}>Зберегти клієнта</Button>
                  </div>
                </form>
              )}
            </Card>
            )}
          </div>
        )}

        {/* ─────────────── STEP 2: SELECT VEHICLE ─────────────── */}
        {(isDesktop ? step <= 2 : step === 2) && selectedCustomer && (
          <div className="space-y-6 max-w-2xl mx-auto lg:max-w-none">
            {isDesktop && step > 2 ? (
              // Вибране авто — теж у шапці бланка.
              null
            ) : isDesktop && !customerVehiclesLoading && !customerVehiclesError && vehicles.length === 0 && !showAddVehicle ? (
              <OrderNoVehicleRow onAdd={() => setShowAddVehicle(true)} onSkip={() => handleVehicleSelect(null)} />
            ) : (
            <Card>
              <div className="flex items-center gap-3 border-b border-gray-100 pb-4 mb-4">
                <div>
                  <h3 className="font-bold text-gray-900 text-base">Оберіть автомобіль для замовлення</h3>
                  <p className="text-xs text-gray-400 mt-0.5">Клієнт: {selectedCustomer.full_name ?? 'Без імені'} ({selectedCustomer.phone})</p>
                </div>
              </div>

              {/* Vehicles List */}
              {customerVehiclesLoading ? (
                <p role="status" className="py-4 text-sm text-gray-500">Перевіряємо автомобілі клієнта…</p>
              ) : customerVehiclesError ? (
                <OrderReadError message={customerVehiclesError} onRetry={() => handleCustomerSelect(selectedCustomer)} />
              ) : vehicles.length > 0 ? (
                <div className="space-y-3 mb-6">
                  {vehicles.map((v) => (
                    <button
                      key={v.id}
                      onClick={() => handleVehicleSelect(v)}
                      className="w-full border border-gray-100 hover:border-yellow-400 hover:bg-yellow-50/10 rounded-xl p-4 flex items-center justify-between transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-yellow-50 text-yellow-600 flex items-center justify-center font-bold">
                          <Car size={16} />
                        </div>
                        <div className="text-left">
                          <p className="font-bold text-gray-900 text-sm">{v.brand} {v.model}{v.year ? ` (${v.year})` : ''}</p>
                          {v.vin && <p className="text-xs text-gray-400 font-mono mt-0.5">{v.vin}</p>}
                        </div>
                      </div>
                      <ChevronRight size={16} className="text-gray-400" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-center text-gray-400 py-6 border border-dashed border-gray-200 rounded-xl mb-6">
                  Немає прив'язаних автомобілів
                </div>
              )}

              {/* Inline Create Vehicle */}
              {!showAddVehicle ? (
                <div className="flex flex-col gap-2">
                  <button
                    disabled={customerVehiclesLoading}
                    onClick={() => setShowAddVehicle(true)}
                    className="w-full border-2 border-dashed border-gray-200 hover:border-yellow-400 hover:bg-yellow-50/20 text-gray-600 hover:text-yellow-700 font-semibold py-3 px-4 rounded-xl text-center text-sm transition-all duration-200 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Plus size={16} /> Додати новий автомобіль
                  </button>
                  
                  <Button variant="secondary" onClick={() => handleVehicleSelect(null)} className="w-full mt-2">
                    Пропустити вибір авто
                  </Button>
                </div>
              ) : (
                <form onSubmit={handleCreateVehicle} className="border border-yellow-100 bg-yellow-50/20 rounded-xl p-4 space-y-4">
                  <h4 className="font-bold text-yellow-800 text-sm">Додавання автомобіля</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                    <Input
                      label="VIN-код (17 знаків)"
                      value={newVehVin}
                      onChange={(e) => { invalidateVehicleRead(); setNewVehVin(e.target.value.toUpperCase()) }}
                      placeholder="KNEDE241260000300"
                    />
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 whitespace-nowrap">
                      <label className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer">
                        {ocrLoading ? 'Розпізнавання…' : '📷 VIN з фото'}
                        <input type="file" accept="image/*" capture="environment" className="hidden"
                          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleVinPhoto(f); e.target.value = '' }} />
                      </label>
                      <button type="button" onClick={handleDecodeVin} disabled={decodingVin || newVehVin.trim().length < 11}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700 disabled:opacity-40 disabled:cursor-not-allowed">
                        {decodingVin ? 'Декодування…' : '✨ Декодувати (марка/модель/рік)'}
                      </button>
                      {/* 02.12.2026 (власник: «немає вставки VIN з буфера обміну»). */}
                      <button type="button" data-order-vin-paste
                        onClick={async () => {
                          try {
                            const vin = vinFromText(await navigator.clipboard.readText())
                            if (!vin) { toast.error('У буфері немає VIN'); return }
                            invalidateVehicleRead(); setNewVehVin(vin)
                            if (vin.length !== 17) toast.warning(`Вставлено ${vin.length} знаків — у VIN має бути 17`)
                          } catch { toast.error('Немає доступу до буфера — вставте VIN у поле (Ctrl+V)') }
                        }}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-700">
                        📋 Вставити VIN
                      </button>
                    </div>
                    {getRecentItems('recent_vins').length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1.5 items-center">
                        <span className="text-[10px] text-gray-400 font-semibold uppercase tracking-wider">Нещодавні:</span>
                        {getRecentItems('recent_vins').map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => { invalidateVehicleRead(); setNewVehVin(v) }}
                            className="text-[10px] bg-gray-100 hover:bg-yellow-100 text-gray-700 px-2 py-0.5 rounded-full transition font-mono border border-gray-200/50"
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                    <CarSuggestInput
                      label="Марка / Бренд"
                      value={newVehBrand}
                      onValueChange={value => { invalidateVehicleRead(); setNewVehBrand(value) }}
                      suggest={brandSuggestions}
                      placeholder="Kia"
                      required
                    />
                    <CarSuggestInput
                      label="Модель"
                      value={newVehModel}
                      onValueChange={value => { invalidateVehicleRead(); setNewVehModel(value) }}
                      suggest={value => modelSuggestions(newVehBrand, value)}
                      placeholder="Rio"
                      required
                    />
                    <Input
                      label="Рік випуску"
                      value={newVehYear}
                      onChange={(e) => { invalidateVehicleRead(); setNewVehYear(e.target.value) }}
                      placeholder="2015"
                      type="number"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={() => { invalidateVehicleRead(); setShowAddVehicle(false) }}>Скасувати</Button>
                    <Button type="submit" size="sm" disabled={addingVehicle || customerVehiclesLoading}>Додати автомобіль</Button>
                  </div>
                </form>
              )}
            </Card>
            )}
          </div>
        )}

        {/* ─────────────── STEP 3: PARTS SPECIFICATION ─────────────── */}
        {(isDesktop || step === 3) && (
          <div className="space-y-6">
            {/* Телефон: заголовок кроку. На ПК клієнт і авто — у шапці бланка, сума — в нижній панелі (пакет Б).
                03.12.2026: стрілки «назад» у заголовках кроків прибрано — їх дублюють кроки-кнопки вгорі й «Назад» унизу. */}
            {!isDesktop && (
            <div className="bg-white border border-gray-100 rounded-2xl px-3 py-2 shadow-sm flex flex-wrap justify-between items-center gap-x-3 gap-y-1" data-order-phone-header>
              <div className="flex items-center gap-3">
                <div>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Клієнт: <span className="font-bold text-gray-700">{selectedCustomer ? (selectedCustomer.full_name ?? 'Без імені') : 'Гість'}</span>
                    {/* 02.12.2026 (власник: «не можу вибрати чи змінити клієнта»): на телефоні була лише «Назад» двічі. */}
                    {!customerLocked && <button type="button" onClick={() => setStep(1)} className="ml-1.5 text-yellow-700 hover:text-yellow-800 font-semibold underline" data-order-change-customer>змінити</button>}
                    {selectedCustomer && (selectedCustomer as any).debt_balance > 0 && (
                      <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-700"
                        title="У клієнта є непогашений борг">
                        ⚠ Борг: {formatMoney((selectedCustomer as any).debt_balance)}
                      </span>
                    )}
                    {selectedCustomer && (
                      <> | Авто: <span className="font-bold text-gray-700">{selectedVehicle ? `${selectedVehicle.brand} ${selectedVehicle.model}${selectedVehicle.year ? ` (${selectedVehicle.year})` : ''}` : loadedVehicleInfo ? (`${loadedVehicleInfo.make ?? ''} ${loadedVehicleInfo.model ?? ''}`.trim() || 'З замовлення') : 'Не обрано'}</span>
                        <button type="button" onClick={() => setStep(2)} className="ml-1.5 text-yellow-600 hover:text-yellow-700 font-semibold underline">змінити</button>
                      </>
                    )}
                  </p>
                </div>
              </div>
              {/* 11.12.2026 (незручність 16): заголовок кроку і сума великим блоком з’їдали екран — сума одним рядком. */}
              <p className="text-sm font-bold text-yellow-600">{formatMoney(totalKop - discountKop)}{discountKop > 0 && <span className="ml-1 text-xs font-normal text-gray-500">знижка −{formatMoney(discountKop)}</span>}</p>
            </div>
            )}

            {/* ─── Єдине поле пошуку товару ─── */}
            {/* 06.12.2026: поле й підписи — OrderProductSearch.tsx (піднімається вгору, щойно почали шукати). */}
            <OrderProductSearch search={search} onSearch={setSearch} inputRef={searchInputRef}
              onKeyDown={(e) => {
                // 30.11.2026 (пакет А): на складі порожньо — Enter бере «Раніше замовляли» або перший рядок «Де є», ↓ веде туди.
                if (!keyboardPick.onKeyDown(e) && searchRows.length === 0 && !searchLoading && pickSearchFallback(e.key, searchExtrasRef.current)) e.preventDefault()
              }}
              replaceIndex={replaceIndex} onCancelReplace={() => { pickRequest.current++; setReplaceIndex(null); setSearch('') }}
              loading={searchLoading && !loadingMore} error={!searchLoading ? searchError : null}>

              {/* 30.11.2026 (пакет Б): одна таблиця — наші картки, товари постачальників і аналоги (OrderSearchTable.tsx). */}
              {/* 27.11.2026: пошук віддавав рівно 50 товарів і мовчав, що їх більше. 05.12.2026: одна кнопка «Показати ще»
                  у таблиці (розгортає й дочитує базу); таблиця не зникає, поки дочитується (useOrderProductSearch.loadingMore). */}
              {(!searchLoading || loadingMore) && (
                <OrderSearchTable query={search} rows={searchRows} columns={searchColumns} activeIndex={keyboardPick.active} replacing={replaceIndex !== null}
                  showPurchase={canSeeSupplierPurchase} status={searchTableStatus(supplierAnswers, isArticleQuery(search, looksLikeArticle))} focus={searchFocus}
                  more={{ can: canLoadMore, loading: loadingMore, load: loadMore }}
                  onPickOurs={ours => { void addAvailableOurs(ours) }} onPickProduct={addProductAsItem} onPickOffer={addSupplierOffer} onPickPlain={addPlainLine} onSearch={setSearch} />
              )}
              {/* Довідник запчастин «під замовлення»: спершу склад (вище), потім те, що вже замовляли. */}
              <div ref={searchExtrasRef}>
              {replaceIndex === null && <OrderPartSuggestions query={search} onPick={addSuggestedPart} />}
              </div>

              {/* Не знайдено → пропонуємо додати під замовлення */}
              {replaceIndex === null && !searchLoading && !searchError && search.trim().length >= 2 && searchRows.length === 0 && !searchFocus.waiting && (
                <button
                  type="button"
                  onClick={openBackorder}
                  className="mt-3 w-full flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-yellow-300 bg-yellow-50 px-4 py-6 text-center hover:bg-yellow-100 transition-colors"
                >
                  <span className="text-sm font-bold text-yellow-800">Додати товар під замовлення</span>
                  <span className="text-xs text-yellow-700">У базі не знайдено. Знайдіть у постачальника та внесіть вручну.</span>
                </button>
              )}

              {replaceIndex !== null && !searchLoading && !searchError && search.trim().length >= 2 && searchResults.length === 0 && <p className="mt-2 text-sm text-gray-500">У наших картках збігів немає. Для пропозицій постачальників змініть артикул у рядку.</p>}

            </OrderProductSearch>

            {/* ─── Додані позиції замовлення ─── */}
            <Card padding="none">
              <OrderItemsHeader count={activeLines.length} quantity={orderQuantity} cartBusy={cartBusy}
                onCartFiles={files => { void addCartScreenshot(files) }} onPaste={() => { void pasteFromClipboard() }} />
              {/* 10.12.2026: позиції по авто й «Ще додати авто» — OrderCarSections.tsx (одне авто — як було). */}
              <OrderCarSections rows={items} cars={cars.extraCars} activeCar={cars.activeCar}
                mainCar={{ text: orderVehicleText(selectedVehicle, loadedVehicleInfo), vin: selectedVehicle?.vin ?? loadedVehicleInfo?.vin ?? null }}
                carViberText={key => formCarViberText(viberForm(), key)}
                onChooseCar={key => { cars.chooseCar(key); if (isDesktop) searchInputRef.current?.focus({ preventScroll: true }) }}
                onAddCar={input => { const car = cars.addCar(input); if (car && isDesktop) searchInputRef.current?.focus({ preventScroll: true }); return Boolean(car) }}
                onUpdateCar={cars.updateCar} onRemoveCar={cars.removeCar} onNewLine={() => addManualItemRow()}
                renderLines={(indexes, firstNumber) => (
                  <OrderLines items={items} setItems={setItems} indexes={indexes} firstNumber={firstNumber} cardPct={cardPct} suppliers={suppliers} markupOptions={markupOptions} showPurchase={canSeeSupplierPurchase}
                    onRemove={removeItem} onReplace={startReplacement} onMarkup={applyMarkup} onMarkupTable={index => { void autoPrice.priceByTable(index) }}
                    onBuyCommitted={autoPrice.buyCommitted}
                    onNameCommitted={(row, changed) => { void articleNames.refill(row, 'name', changed) }} onSkuCommitted={(row, changed) => { void articleNames.refill(row, 'sku', changed) }}
                    onCreateSupplier={createSupplierFromName} />
                )}
                /* Підсумок під таблицею позицій (23.11.2026, план 4.3): разом, внесено, до сплати.
                   03.12.2026: лише коли є передоплата — інакше та сама сума вже в нижній панелі (ПК) і в «Специфікації» (телефон). */
                totals={hasValidItems && (totalPaid > 0 || discountKop > 0) && (
                    <div className="flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 border-t border-gray-100 px-4 py-3 text-sm" data-order-items-total>
                      <span className="text-gray-600">Разом: <b className="text-gray-900">{formatMoney(totalKop)}</b></span>
                      {discountKop > 0 && <span className="text-gray-600">Знижка: <b>−{formatMoney(discountKop)}</b></span>}
                      {totalPaid > 0 && <span className="text-green-700">Внесено: <b>{formatMoney(totalPaid)}</b></span>}
                      {surplus > 0 && <strong role="status" className="text-amber-800">Внесено понад суму замовлення {formatMoney(surplus)}. Перевірте позиції.</strong>}
                      <span className="text-gray-600">До сплати: <b className="text-lg text-yellow-700">{formatMoney(toPayKop)}</b></span>
                    </div>
                  )
                } />

              {!isDesktop && (
                <div className="px-4 py-3 border-t border-gray-100 flex gap-2 justify-end bg-gray-50/50">
                  <Button variant="secondary" onClick={() => setStep(selectedCustomer ? 2 : 1)}>Назад</Button>
                  <Button disabled={!hasValidItems} onClick={() => setStep(4)}>Далі</Button>
                </div>
              )}
              {/* 05.12.2026 (огляд зручності): на порожньому бланку не лаємо наперед — підказка «Почніть із пошуку» вже є. */}
              {!isDesktop && !hasValidItems && items.length > 0 && (
                <p className="px-4 pb-3 text-xs text-orange-600" data-order-need-line>
                  Додайте хоча б одну позицію, щоб перейти далі.
                </p>
              )}
            </Card>

          </div>
        )}

        {/* ─────────────── STEP 4: SUMMARY & CHECKOUT ─────────────── */}
        {(isDesktop || step === 4) && (
          <div className="space-y-6 max-w-3xl mx-auto lg:max-w-none">
            {/* 03.12.2026 (власник: «прибрати дублі кнопок, простота й лаконічність»): заголовок «Завершення оформлення»
                прибрано — на телефоні крок і так видно вгорі (кроки-кнопки), на ПК це зайвий блок; стрілка «Назад» дублювала
                крок «Запчастини» й кнопку внизу. На ПК клієнт, авто й сума вже є в шапці бланка й у нижній панелі. */}
            <div className={`grid grid-cols-1 gap-6 ${isDesktop ? '' : 'md:grid-cols-2'}`}>

              {/* Order Info Summary — лише на телефоні (там шапки бланка немає) */}
              {!isDesktop && <Card className="space-y-4">
                <h4 className="font-bold text-gray-800 text-sm border-b border-gray-100 pb-2">Деталі контрагента</h4>
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Клієнт:</span>
                    <span className="font-semibold text-gray-800">{selectedCustomer ? (selectedCustomer.full_name ?? 'Без імені') : 'Гість'}</span>
                  </div>
                  {selectedCustomer && (
                    <>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Телефон:</span>
                        <span className="font-semibold text-gray-800">{selectedCustomer.phone}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Автомобіль:</span>
                        <span className="font-semibold text-gray-800">
                          {selectedVehicle
                            ? `${selectedVehicle.brand} ${selectedVehicle.model}`
                            : loadedVehicleInfo
                              ? `${loadedVehicleInfo.make ?? ''} ${loadedVehicleInfo.model ?? ''}`.trim() || 'З замовлення'
                              : 'Не прив\'язано'}
                        </span>
                      </div>
                    </>
                  )}
                  {(selectedVehicle?.vin || loadedVehicleInfo?.vin) && (
                    <div className="flex justify-between">
                      <span className="text-gray-500">VIN-код:</span>
                      <span className="font-mono text-xs text-gray-800">{selectedVehicle?.vin ?? loadedVehicleInfo?.vin}</span>
                    </div>
                  )}
                </div>

                {/* 03.12.2026: сума — у нижній панелі; тут лише коли є передоплата (внесено / до сплати). */}
                {totalPaid > 0 && <>
                <h4 className="font-bold text-gray-800 text-sm border-b border-gray-100 pb-2 pt-2">Сума замовлення</h4>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Загальна сума товарів:</span>
                    <span className="font-semibold text-gray-800">{formatMoney(totalKop)}</span>
                  </div>
                  {discountKop > 0 && <div className="flex justify-between"><span className="text-gray-500">Знижка:</span><span className="font-semibold text-gray-800">−{formatMoney(discountKop)}</span></div>}
                  <div className="flex justify-between items-center border-t border-gray-100 pt-2">
                    <span className="text-gray-500 font-semibold">До сплати:</span>
                    <span className="text-xl font-extrabold text-yellow-600">
                      {formatMoney(toPayKop)}
                    </span>
                  </div>
                  {totalPaid > 0 && <div className="flex justify-between text-green-700"><span>Вже сплачено:</span><span>{formatMoney(totalPaid)}</span></div>}
                </div>
                </>}
              </Card>}

              {/* Checkout Actions */}
              <Card className="space-y-4">
                <h4 className="font-bold text-gray-800 text-sm border-b border-gray-100 pb-2">Коментар</h4>

                {/* Comment Box */}
                <div className="space-y-3">
                  <div>
                    {/* 03.12.2026: підпис «Коментар до замовлення» повторював заголовок «Коментар» — лишився лише для читачів екрана. */}
                    {/* Швидкі теги коментаря (ORD-34) */}
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {['Передзвонити', 'Самовивіз', 'Потрібна накладна', 'Доставка'].map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setComment((c) => c.includes(tag) ? c : (c.trim() ? `${c.trim()}, ${tag}` : tag))}
                          className="text-[11px] font-medium px-2 py-1 rounded-full bg-gray-100 text-gray-600 hover:bg-yellow-100 hover:text-yellow-700 transition-colors"
                        >
                          + {tag}
                        </button>
                      ))}
                    </div>
                    <textarea
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="Особливі побажання клієнта..."
                      aria-label="Коментар до замовлення"
                      rows={2}
                      className="w-full bg-white border border-gray-200 rounded-lg p-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-yellow-400"
                    />
                  </div>

                  {/* Urgency checkbox */}
                  <label className="flex items-center gap-2 text-xs font-bold text-red-600 hover:text-red-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isUrgent}
                      onChange={(e) => setIsUrgent(e.target.checked)}
                      className="rounded text-red-500 focus:ring-red-400 h-3.5 w-3.5"
                    />
                    🔥 ТЕРМІНОВО (позначити замовлення червоним)
                  </label>
                </div>
              </Card>

            </div>

          </div>
        )}

        {/* Документи й збереження — OrderFormActions.tsx. 30.11.2026 (пакет А): панель — останній елемент УСІЄЇ форми,
            а не розділу «Завершення оформлення»: так вона закріплена внизу від початку бланка, а не лише в його кінці. */}
        {(isDesktop || step === 4) && (
          <OrderFormActions hasValidItems={hasValidItems} saving={saving} isDesktop={isDesktop} totalKop={totalKop} toPayKop={toPayKop} lineCount={activeLines.length}
            editing={Boolean(id)} draft={!id || ['lead', 'quoted'].includes(loadedStatus)}
            onPrint={printDoc} viberText={formViberText} onSave={action => { void handleSave(action) }} />
        )}

      </fieldset>

      {draftHint && !draftHintOpen && (
        <button
          type="button"
          onClick={() => setDraftHintOpen(true)}
          className="fixed bottom-4 right-4 z-30 rounded-full border border-yellow-300 bg-yellow-400 px-4 py-2 text-sm font-extrabold text-black shadow-xl hover:bg-yellow-300"
        >
          Чернетка-підказка · {draftHint.items.length}
        </button>
      )}
      {draftHint && draftHintOpen && (
        <aside className="fixed bottom-4 right-4 top-20 z-30 flex w-[24rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-yellow-300 bg-white shadow-2xl">
          <div className="flex items-start justify-between gap-3 border-b border-yellow-200 bg-yellow-50 px-4 py-3">
            <div className="flex gap-2">
              <ClipboardList size={19} className="mt-0.5 shrink-0 text-yellow-700" />
              <div>
                <p className="font-bold text-gray-900">Чернетка-підказка</p>
                <p className="text-xs text-gray-500">Залишається відкритою, поки ви її не закриєте</p>
              </div>
            </div>
            <button type="button" onClick={() => setDraftHintOpen(false)} className="rounded-lg p-1.5 text-gray-500 hover:bg-white" aria-label="Закрити чернетку">
              <X size={18} />
            </button>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-gray-900">{draftHint.customer?.full_name ?? 'Без імені'}</p>
              {draftHint.customer?.phone && <p className="font-mono text-gray-600">{draftHint.customer.phone}</p>}
              {draftHint.vehicle_info?.vin && (
                <p className="break-all rounded-lg bg-gray-100 px-2.5 py-2 font-mono text-sm font-bold tracking-wide text-gray-900">
                  VIN {draftHint.vehicle_info.vin}
                </p>
              )}
            </div>
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-gray-400">Що потрібно знайти</p>
              <ol className="space-y-2">
                {draftHint.items.map((item, index) => (
                  <li key={item.id} className="flex items-start gap-2 rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm font-medium text-gray-800">
                    <span className="text-gray-400">{index + 1}.</span>
                    <span className="min-w-0 flex-1">{item.name}</span>
                    <button type="button" onClick={() => addDraftHintItemToOrder(item)} className="shrink-0 rounded-lg bg-white px-2 py-1 text-xs font-bold text-yellow-700 shadow-sm hover:bg-yellow-100">
                      + в заказ
                    </button>
                  </li>
                ))}
              </ol>
            </div>
            {draftHint.comment && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <p className="mb-1 text-xs font-bold uppercase">Нотатка</p>
                <p className="whitespace-pre-wrap">{draftHint.comment}</p>
              </div>
            )}
          </div>
        </aside>
      )}

    </Layout>
  )
}
