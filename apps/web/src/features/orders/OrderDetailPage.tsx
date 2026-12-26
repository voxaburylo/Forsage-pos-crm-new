import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { SupplierArrivalToggle } from '@/features/inventory/SupplierArrivalToggle'
import { arriveAll, hasArrivalSwitch, useOrderArrival } from './orderArrival'
import { OrderExpectedDate } from './OrderExpectedDate'
import { IssuedNotice, WorkPanel } from './useOrderWork'
import { orderWorkState, type IssueResult } from './orderWorkState'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Phone, MessageSquare, FilePen, ChevronDown, Pencil, Copy } from 'lucide-react'
import { orderApi, type CustomerOrder, type CustomerOrderStatus, type ItemStatus } from './orderApi'
import { applyStatusToItems } from './orderStatusItems'
import { OrderDocumentButtons } from './OrderDocumentButtons'
import { canRecordOrderContact, contactOutcomeLabel } from './OrderContactAction'
import { customerName } from './customerLabel'
import { ViberCopyButton } from './ViberCopyButton'
import { copyViberText, orderCarViberText, orderViberText } from './orderViberText'
import { itemsByCar } from './orderCars'
import { CopyValue } from '@/components/CopyValue'
import { OrderItemActions, useSupplierNames } from './OrderItemActions'
import { formatOrderNo, startRepeatOrder } from './orderActions'
import { Layout } from '@/components/Layout'
import { Button, Card, Badge } from '@/components/ui'
import { Modal } from '@/components/ui/Modal'
import { toast } from '@/components/ui/Toast'
import { formatMoney, formatDate } from '@/lib/utils'
import { productApi } from '@/features/products/productApi'
import { QuickCustomerEditModal } from '@/features/customers/QuickCustomerEditModal'
import { customerApi } from '@/features/customers/customerApi'
import type { Customer } from '@/types/customer'
import type { Product } from '@/types/product'
import { loadProductLabelSettings, printLabels, printLabelDocument } from '@/features/labels/LabelDesigner'
import { arrivalLinks, orderArrivalNotice, buildOrderLabelDocument } from './orderArrivalNotice'
import { OrderSplitLinks } from './OrderSplitLinks'
import { IssuedReceipt } from './IssuedReceipt'
import { itemPhotoThumbnails, useOrderItemPhotos } from './orderItemPhotos'
import { loadSellerRequisites, loadOrderThumbnails, printOrderForm } from './orderDocuments'
import { isTerminalOrderStatus } from './orderStatus'
import { allItemsReadyToIssue, allowedOrderStatusTransitions, missingIssueProducts } from './orderWorkflow'
import { itemReadyToHandOver } from './orderReadiness'
import { isPickedStock, mixedOrderProgress, orderStage, stageRepeatsStatus } from './orderStage'
import { canUseOrderCash, orderEditPath } from './orderUx'
import { orderContact, originalRequest } from './quickDraft'
import { isDraftOrder } from './orderQueues'
import { orderCardTitle } from './orderCardTitle'
import { useAuthStore } from '@/stores/authStore'
import { OrderLanBadge, OrderLanNotice } from './OrderLanNotice'
import { SitePaidOrderNotice } from './SitePaidOrderNotice'
import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'
import { HandOverOrderButton, canHandOverHere, hasArrivedOpenItems } from './HandOverOrderButton'
import { ManagerOrderPayment } from './ManagerOrderPayment'
import { useStaffRights } from '@/lib/staffRights'
import { ProductSupplyNote } from './ProductSupplyNote'
import { useOrderItemSupply } from './useOrderItemSupply'
import { OrderProductLink, UnlinkedPackages } from './OrderProductLink'
import { itemPurchaseText } from './orderPriceView'
import { orderDiscount, orderDue, orderPaidAmount, orderPayable } from './orderMoney'
import { orderBalanceLabel } from './orderListDebt'
import { cancellationText } from './orderSettlementText'
import { useLineCancellation } from './OrderLineCancellation'

interface Payment {
  id: string
  amount: number
  method: string
  is_fiscal: boolean
  notes: string | null
  created_at: string
}

interface ActivityEntry {
  id: string
  action: string
  details: any
  created_at: string
  user_id: string | null
  user_name?: string
  user_phone?: string
}

const ACTION_LABELS: Record<string, string> = {
  created: 'Створено',
  'item_status:pending': 'Додано позицію',
  'item_status:ordered': 'Замовлено у постачальника',
  'item_status:arrived': 'Прийнято на склад',
  'item_status:handed': 'Видано клієнту',
  'item_status:canceled': 'Скасовано позицію',
  'item_status:returned': 'Повернуто позицію',
  items_returned: 'Повернуто товар за чеком',
  status_changed: 'Змінено статус',
  payment_added: 'Додано платіж',
  completed: 'Завершено',
  canceled: 'Скасовано',
  bulk_arrival: 'Масове приймання',
  kp_sent_telegram: 'КП відправлено в Telegram',
  telegram_sent: 'Сповіщення в Telegram',
  deadline_reminder_sent: 'Нагадування про дедлайн',
  deadline_critical: 'Прострочено!',
}

const ORDER_DETAIL_READ_TIMEOUT_MS = 10_000

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

type BadgeColor = 'green' | 'orange' | 'red' | 'blue' | 'gray' | 'yellow'

const STATUS_CONFIG: Record<CustomerOrderStatus, { label: string; color: BadgeColor }> = {
  lead:       { label: 'Чернетка',   color: 'blue'   },
  quoted:     { label: 'Чернетка',   color: 'gray'   },
  new:        { label: 'Нове',       color: 'gray'   },
  in_progress:{ label: 'В роботі',   color: 'yellow' },
  ordered:    { label: 'Замовлено',  color: 'yellow' },
  arrived:    { label: 'Приїхало',    color: 'green'  },
  called:     { label: 'Дозвін',     color: 'green'  },
  no_answer:  { label: 'Недозвін',   color: 'orange' },
  ready:      { label: 'До видачі',  color: 'green'  },
  completed:  { label: 'Видано',     color: 'green'  },
  canceled:   { label: 'Скасовано',  color: 'red'    },
  archived:   { label: 'Архів',      color: 'gray'   },
}

const ITEM_STATUS_LABEL: Record<ItemStatus, string> = {
  pending:  'Очікує',
  ordered:  'Замовлено',
  arrived:  'Приїхало',
  handed:   'Видано',
  canceled: 'Скасовано',
  returned: 'Повернуто',
}

const ITEM_STATUS_COLOR: Record<ItemStatus, BadgeColor> = {
  pending:  'gray',
  ordered:  'yellow',
  arrived:  'green',
  handed:   'green',
  canceled: 'red',
  returned: 'red',
}

function itemStatusLabel(item: CustomerOrder['items'][number], localState?: CustomerOrder['lan_sync'], orderStatus = 'new'): string {
  // 07.12.2026: робота (послуга) — не товар на полиці; «На складі · заброньовано» про неї вводило в оману.
  if (item.item_type === 'service') return item.item_status === 'pending' ? 'Робота' : item.item_status === 'handed' ? 'Виконано' : ITEM_STATUS_LABEL[item.item_status]
  if (localState && item.item_status === 'pending' && item.source_type === 'warehouse') return 'Резерв потребує підтвердження'
  if (item.item_status === 'pending' && item.source_type === 'supplier') return 'Під замовлення'
  // 30.11.2026 (пакет А): складський товар оформленого замовлення заброньований і готовий до видачі; чернетка броні не тримає.
  if (item.item_status === 'pending' && item.source_type === 'warehouse') return itemReadyToHandOver(item, orderStatus) ? 'На складі · заброньовано' : 'Є на складі'
  // 05.12.2026 (огляд зручності): зібраний зі складу товар — «Зібрано», а не «Приїхало» (то для постачальника).
  if (isPickedStock(item)) return 'Зібрано'
  return ITEM_STATUS_LABEL[item.item_status]
}

const ITEM_STATUS_ACTIONS: Record<string, Array<{ status: ItemStatus; label: string }>> = {
  pending:  [{ status: 'ordered', label: 'Замовлено постачальнику' }, { status: 'canceled', label: 'Скасувати' }],
  ordered:  [{ status: 'arrived', label: 'Приїхало' }, { status: 'canceled', label: 'Скасувати' }],
  // Issuing stock is intentionally absent here: it must create a receipt in POS.
}

function OrderCustomerMessages({ order: initial }: { order: CustomerOrder }) {
  const [open, setOpen] = useState(false)
  const [fresh,setFresh] = useState<CustomerOrder|null>()
  // A cashier may have taken a payment while the manager was looking at this order.
  // Recheck when opening the message. Copying remains a direct user gesture on mobile.
  const verify = Boolean(orderArrivalNotice(initial))
  useEffect(()=>{
    if (!open || !verify) return
    let active=true
    setFresh(undefined)
    void orderApi.get(initial.id,{silent:true}).then(({data})=>{
      if (active) setFresh(data?.id===initial.id && data.customer_id===initial.customer_id &&
        !data.lan_sync && orderContact(data).phone===orderContact(initial).phone ? data : null)
    }).catch(()=>{if(active)setFresh(null)})
    return ()=>{active=false}
  },[initial,open,verify])
  const order=verify && open && fresh ? fresh : initial
  const notice = orderArrivalNotice(order)
  const links = arrivalLinks(orderContact(order).phone, notice?.message ?? '')
  const hasPrices = order.items.some(item => !item.is_draft_note && !['canceled', 'returned'].includes(item.item_status) && item.name.trim())
  const itemClass = 'flex min-h-11 md:min-h-9 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-slate-800 hover:bg-slate-50'
  async function copy(message: string) {
    if (!await copyViberText(message)) {
      toast.error('Не вдалося скопіювати повідомлення.')
      return
    }
    // 23.12.2026: вікно лишається — після копіювання ще треба «Відкрити чат у Viber».
    toast.success('Текст скопійовано')
  }
  if (!hasPrices && !notice) return null
  return <>
    <Button variant="secondary" icon={<MessageSquare size={15} />} aria-haspopup="dialog"
      className="min-h-11 md:min-h-9 md:py-1.5" onClick={() => {setFresh(undefined);setOpen(true)}}>Клієнту</Button>
    <Modal open={open} onClose={() => {setOpen(false);setFresh(undefined)}} title={'Повідомлення · ' + formatOrderNo(order)} size="sm">
      {verify && !fresh ? <p className="text-sm text-slate-700" role="status">
        {fresh===null ? 'Оновіть замовлення і звірте клієнта та суму.' : 'Звіряємо оплату…'}
      </p> :
      <div data-order-arrival-actions className="divide-y divide-slate-100">
        {hasPrices && <button type="button" data-order-viber-copy className={itemClass}
          onClick={() => void copy(orderViberText(order))}>Скопіювати ціни та склад замовлення</button>}
        {notice && <div className="py-2">
          <p className="whitespace-pre-line break-words px-2 pb-2 text-sm text-slate-600">{notice.message}</p>
          <button type="button" className={itemClass} onClick={() => void copy(notice.message)}>
            Скопіювати текст про {notice.complete ? 'прибуття' : 'часткове прибуття'}
          </button>
          {links && <a className={itemClass} href={links.sms}>Відкрити SMS із текстом про прибуття</a>}
        </div>}
        {links && <a className={itemClass} href={links.viber}>Відкрити чат у Viber</a>}
      </div>}
    </Modal>
  </>
}

/** Телефон у картці: подзвонити або скопіювати. Однаково для клієнта з картки й контакту без неї. */
function PhoneLine({ phone }: { phone: string }) {
  return <span className="inline-flex items-center gap-1">
    <a href={`tel:${phone}`} className="inline-flex min-h-11 items-center gap-1 font-mono text-gray-700 hover:text-gray-900 md:min-h-9">
      <Phone size={13} /> {phone}
    </a>
    <button type="button" onClick={() => {
      navigator.clipboard.writeText(phone).then(() => toast.success('Телефон скопійовано'), () => toast.error('Не вдалося скопіювати телефон'))
    }} className="inline-flex size-11 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 md:size-9" aria-label="Скопіювати телефон" title="Скопіювати телефон">
      <Copy size={15} />
    </button>
  </span>
}

export default function OrderDetailPage() {
  // Перехід до POS залишаємо тільки для старої локальної збірки без оплати в картці.
  const atTill = isDesktopRuntime()
  const canUseCash = useAuthStore((state) => canUseOrderCash(state.session?.user.app_metadata?.role)) && atTill && !desktopBridge()?.orders?.addPayment
  const navigate = useNavigate()
  const { open, back, returnState } = useViewNavigation('/orders')
  const { id } = useParams<{ id: string }>()
  const connected = useWritesToMainPc()
  const arrival = useOrderArrival()
  const [pickingId, setPickingId] = useState<string>()
  const [workBusy, setWorkBusy] = useState(false)
  const [receipt, setReceipt] = useState<IssueResult>()
  const workArea = useRef<HTMLDivElement>(null)
  useEffect(() => { setPickingId(undefined); setWorkBusy(false); setReceipt(undefined) }, [id])
  useEffect(() => {
    if (pickingId || receipt) workArea.current?.scrollIntoView({ block: 'start' })
  }, [pickingId, receipt])

  const [order, setOrder]     = useState<CustomerOrder | null>(null)
  const [loading, setLoading] = useState(true)
  const [statusBusy, setStatusBusy] = useState(false)
  const statusLock = useRef(false)
  const [now]                 = useState(() => new Date())

  const [itemLabelModal, setItemLabelModal] = useState(false)
  const [selectedOrderItem, setSelectedOrderItem] = useState<any | null>(null)
  const supplierNames = useSupplierNames()
  // 05.12.2026 (пакет 169): закупка під ціною продажу позиції — тим, кому дозволено.
  const showPurchase = useStaffRights().purchase_prices
  // 11.12.2026: звідки товар позиції — у кого купували й у кого він є зараз (для замовлень сайту постачальника в рядку немає).
  const itemSupply = useOrderItemSupply(order)
  const [itemLabelCopies, setItemLabelCopies] = useState(1)
  const [printingLabel, setPrintingLabel] = useState(false)

  const [cancelModal, setCancelModal] = useState(false)
  const [canceling, setCanceling]     = useState(false)

  const [payments, setPayments] = useState<Payment[]>([])
  const [readingPayments, setReadingPayments] = useState(true)
  const [actionsOpen, setActionsOpen] = useState(false)
  // 24.11.2026 (план C2): мініатюри позицій (зі скриншота кошика чи з довідника) — зберігає головний ПК.
  const itemPhotos = useOrderItemPhotos(id, order?.updated_at)

  const [quickCustomer, setQuickCustomer] = useState<Customer | null>(null)
  const [customerEditorOpen, setCustomerEditorOpen] = useState(false)

  useEffect(() => {
    if (!actionsOpen) return
    const handleClick = () => setActionsOpen(false)
    window.addEventListener('click', handleClick)
    return () => window.removeEventListener('click', handleClick)
  }, [actionsOpen])

  const request=useRef(0)
  const load = useCallback(async () => {
    if (!id) return
    const latest=++request.current
    setLoading(true)
    try {
      const result = await orderApi.get(id, { silent: true })
      if (latest!==request.current) return
      setOrder((result as { data: CustomerOrder }).data)
    } catch (error) {
      if (latest!==request.current) return
      toast.error(getErrorMessage(error, 'Замовлення не знайдено'))
      back()
    } finally {
      if (latest===request.current) setLoading(false)
    }
  }, [id, back])

  useEffect(() => { void load(); return ()=>{request.current++} }, [load])
  useEffect(() => {
    const refresh = () => { void load() }
    window.addEventListener('forsage:lan-orders-changed', refresh)
    return () => window.removeEventListener('forsage:lan-orders-changed', refresh)
  }, [load])

  async function openCustomerEditor() {
    if (!order?.customer) return
    try {
      const result = await customerApi.get(order.customer.id)
      setQuickCustomer(result.data)
      setCustomerEditorOpen(true)
    } catch {
      toast.error('Не вдалося завантажити клієнта')
    }
  }

  useEffect(() => {
    if (!id) return
    let active = true
    setPayments([])
    setReadingPayments(true)
    orderApi.listPayments(id, { silent: true, timeoutMs: ORDER_DETAIL_READ_TIMEOUT_MS })
      .then((r) => { if (active) setPayments((r.data ?? []) as Payment[]) })
      .catch(() => {})
      .finally(() => { if (active) setReadingPayments(false) })
    return () => { active = false }
  }, [id, order?.updated_at, order?.total_paid, order?.prepayment])

  const cancellation=useLineCancellation(order,()=>void load())
  async function handleItemStatus(itemId: string, status: ItemStatus) {
    if (!id) return
    if (status==='canceled') return cancellation.ask(itemId)
    try {
      await orderApi.updateItemStatus(id, itemId, status, { silent: true })
      toast.success('Статус позиції оновлено')
      load()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося оновити статус позиції')) }
  }

  async function handleOrderStatus(status: CustomerOrderStatus) {
    if (!id || !order || order.id !== id || status === order.status || statusLock.current ||
        loading || workBusy || arrival.busy || order.lan_sync) return
    statusLock.current = true
    setStatusBusy(true)
    try {
      // 12.12.2026: «Замовлено» / «Приїхало» відмічають усі позиції разом (orderStatusItems.ts).
      const itemsResult = await applyStatusToItems(order, status, {
        updateItemStatus: (orderId, itemId, itemStatus) => orderApi.updateItemStatus(orderId, itemId, itemStatus, { silent: true }),
        bulkArrival: itemIds => arriveAll(order,itemIds),
      })
      if (itemsResult) {
        if (itemsResult.ok) toast.success(itemsResult.message)
        else toast.error(itemsResult.message)
        await load()
        return
      }
      const result = await orderApi.updateStatus(id, status, undefined, { silent: true, expected_updated_at:order.updated_at })
      const contact = status === 'called' || status === 'no_answer'
      if (contact && (result.data?.id !== id || result.data.status !== status)) {
        throw new Error('Не вдалося підтвердити результат дзвінка. Перевірте замовлення.')
      }
      toast.success(contact ? contactOutcomeLabel(status) : 'Статус замовлення оновлено')
      await load()
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не вдалося змінити статус'))
      await load()
    } finally { statusLock.current = false; setStatusBusy(false) }
  }

  function openOrderPaymentInPos() {
    if (!order) return
    const search = order.order_number ? String(order.order_number) : order.id
    navigate(`/pos?order=${encodeURIComponent(search)}`)
  }

  async function handleCancel() {
    if (!id || !order || canceling) return
    setCanceling(true)
    try {
      await orderApi.cancel(id, false, null, true, { silent: true })
      toast.success(totalPaid > 0
        ? 'Замовлення скасовано. Перевірте кошти й бонуси в картці клієнта.'
        : 'Замовлення скасовано')
      setCancelModal(false)
      load()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося скасувати замовлення')) } finally { setCanceling(false) }
  }

  async function handlePrintItemLabelConfirm() {
    if (!selectedOrderItem || printingLabel) return

    setPrintingLabel(true)
    try {
      let catalogProduct: Product | null = null
      if (selectedOrderItem.product_id) {
        try {
          catalogProduct = (await productApi.get(selectedOrderItem.product_id)).data
        } catch {
          // Позицію замовлення все одно можна надрукувати без картки каталогу.
        }
      }

      const now = new Date().toISOString()
      const labelProduct: Product = {
        id: catalogProduct?.id ?? selectedOrderItem.product_id ?? selectedOrderItem.id,
        sku: selectedOrderItem.sku || catalogProduct?.sku || '',
        name: selectedOrderItem.name || catalogProduct?.name || 'Товар',
        barcode: catalogProduct?.barcode || selectedOrderItem.sku || null,
        additional_barcodes: catalogProduct?.additional_barcodes ?? null,
        brand_id: catalogProduct?.brand_id ?? null,
        category_id: catalogProduct?.category_id ?? null,
        unit: catalogProduct?.unit ?? 'шт',
        purchase_price: selectedOrderItem.buy_price,
        retail_price: selectedOrderItem.sell_price,
        qty_on_hand: catalogProduct?.qty_on_hand ?? 0,
        reorder_point: catalogProduct?.reorder_point ?? 0,
        notes: catalogProduct?.notes ?? null,
        is_active: catalogProduct?.is_active ?? true,
        is_service: selectedOrderItem.item_type === 'service',
        storage_bin: catalogProduct?.storage_bin ?? null,
        is_favorite: catalogProduct?.is_favorite ?? false,
        photo_url: catalogProduct?.photo_url ?? null,
        specs: catalogProduct?.specs ?? null,
        created_at: catalogProduct?.created_at ?? now,
        updated_at: catalogProduct?.updated_at ?? now,
      }

      const settings = await loadProductLabelSettings()
      const copies = Math.max(1, Math.min(999, Math.floor(Number(itemLabelCopies) || 1)))
      await printLabels(
        settings,
        Array.from({ length: copies }, () => labelProduct),
        false,
      )
      setItemLabelModal(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося надрукувати етикетку')
    } finally {
      setPrintingLabel(false)
    }
  }

  if (loading && order?.id !== id) return <Layout title="Замовлення"><div className="text-center py-20 text-gray-400">Завантаження...</div></Layout>
  if (!order) return null

  const unlinked = missingIssueProducts(order)>0
  const conf = order.status==='ready' && unlinked ? {label:'Приїхало',color:'yellow' as const}
    : STATUS_CONFIG[order.status] ?? { label: order.status, color: 'gray' as const }
  const progress = mixedOrderProgress(order)
  const summary = orderStage(order)
  const stage = (unlinked && summary?.color==='green') || (progress && summary && /^Приїхало \d+ з \d+$/.test(summary.label)) ? null : summary
  // 07.12.2026: одне правило з касою — знижка віднімається (orderMoney.ts). Було «сума − сплачено»: повністю
  // оплачене замовлення зі знижкою показувало «Залишок» на суму знижки. Скасоване нічого не винне.
  const totalPaid = orderPaidAmount(order)
  const discount = orderDiscount(order)
  const remaining = orderDue(order)
  // 11.12.2026 («Так, усі 9»): блок «Оплати» згорнутий, поки не було жодної оплати й передоплати (і головний ПК не чекає підтвердження).
  const noPaymentsYet = payments.length === 0 && totalPaid <= 0 && !order.lan_sync
  // 30.11.2026 (пакет А): товар зі складу з бронню готовий до видачі так само, як прибулий.
  const allArrived = allItemsReadyToIssue(order)
  const allHanded  = order.items.every((i) => ['handed', 'canceled', 'returned'].includes(i.item_status))
  const terminal    = isTerminalOrderStatus(order.status)
  const serverActionsReady = !order.lan_sync
  const canComplete = serverActionsReady && allArrived && !allHanded && !terminal && !isDraftOrder(order)
  const canCancel   = serverActionsReady && !terminal
  // 11.12.2026: чернетка — те саме, що у списку (orderQueues.ts): будь-яке ще не оформлене замовлення. Раніше картка
  // вважала чернеткою лише нотатку з телефона, і неоформлене замовлення мало «Зібрати», «Видати», «Замовлено постачальнику».
  const isDraft     = isDraftOrder(order)
  // Чи показує картка нижче кнопку видачі на місці (ті самі умови, що в HandOverOrderButton).
  const handOverHere = serverActionsReady && !terminal && !isDraft && canHandOverHere() && hasArrivedOpenItems(order)
  const noteLines = originalRequest(order)
  const contact = orderContact(order)
  // Звичайне (не чернетка, не завершене/скасоване) замовлення можна редагувати
  // напряму — раніше кнопки редагування тут не було взагалі
  const canEdit     = !isDraft && !terminal && order.lan_sync?.state !== 'blocked'
  const workOpen = pickingId === order.id && !terminal && !isDraft && serverActionsReady
  const hasPendingWarehouseItems = workOpen || (connected && !!desktopBridge()?.orders?.get && !!orderWorkState(order)?.pending)
  const labelItems = atTill && !terminal && !isDraft
    ? order.items.filter(item => item.item_status === 'arrived' && item.item_type !== 'service') : []

  return (
    <Layout
      title={orderCardTitle(formatOrderNo(order), formatDate(order.created_at))}
      onBack={back}
      actions={
        <div className="relative flex max-w-full flex-wrap items-center gap-1.5 md:gap-2 [&>button]:min-h-11 md:[&>button]:min-h-9 md:[&>button]:py-1.5">
          {isDraft && order.lan_sync?.state !== 'blocked' && (
            <Button variant="secondary" icon={<FilePen size={15} />} onClick={() => open(orderEditPath(order))}>
              <span>{noteLines===null?'Редагувати чернетку':'Дозамовлення'}</span>
            </Button>
          )}
          {canEdit && (
            <Button variant="secondary" icon={<Pencil size={15} />} onClick={() => open(`/orders/${id}/edit`)}>
              <span>Редагувати</span>
            </Button>
          )}
          {atTill && serverActionsReady && order.status === 'completed' && order.sale_id && (
            <>
              <Button variant="secondary" onClick={() => open(`/returns?saleId=${order.sale_id}&orderId=${id}`)}>
                <span>Повернути</span>
              </Button>
              <Button variant="secondary" onClick={() => open(`/returns?saleId=${order.sale_id}&exchangeOrderId=${id}`)}>
                <span>Обміняти</span>
              </Button>
            </>
          )}
          {/* 22.12.2026 (слово власника «на твій розсуд»): оплачене й готове видають кнопкою «Видати товар» нижче, на місці —
              друга така сама кнопка в шапці вела на екран каси. Із залишком до оплати шапка, як і була, веде в касу. */}
          {canUseCash && canComplete && (remaining > 0 || !handOverHere) && (
            <Button onClick={openOrderPaymentInPos}>
              {remaining > 0 ? <><span className="sm:hidden">Оплата</span><span className="hidden sm:inline">Оплата / видача в касі</span></> : <span>Видати товар</span>}
            </Button>
          )}

          <OrderCustomerMessages key={order.id} order={order} />
          {/* 11.12.2026 («Так, усі 9»): усі документи — однією кнопкою «Документи» (OrderDocumentButtons.tsx). */}
          <OrderDocumentButtons order={order} onPrintForm={async () => {
            const thumbnails = { ...itemPhotoThumbnails(itemPhotos), ...await loadOrderThumbnails(order, desktopBridge()?.catalog?.photoThumbnails) }
            try {
              printOrderForm(order, loadSellerRequisites(), thumbnails)
            } catch (err) {
              console.error(err)
              toast.error('Не вдалося надрукувати бланк. Перевірте, чи не заблоковані спливаючі вікна.')
            }
          }} />

          {/* 23.12.2026: після документів — щоб «Клієнту» й «Документи» стояли на одному місці в кожній картці. */}
          {serverActionsReady && hasPendingWarehouseItems && !terminal && !isDraft && (
            <Button variant="secondary" disabled={workBusy || statusBusy} aria-expanded={workOpen} data-order-pick
              onClick={() => setPickingId(workOpen ? undefined : order.id)}>
              {workOpen ? 'Згорнути' : <span>Звірити товар</span>}
            </Button>
          )}

          {/* Випадаюче меню для другорядних дій */}
          <div className="md:relative"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setActionsOpen(false) }}
            onKeyDown={event => {
              if (actionsOpen && event.key === 'Escape') {
                setActionsOpen(false)
                event.currentTarget.querySelector('button')?.focus()
              }
            }}>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setActionsOpen(!actionsOpen); }}
              className="min-h-11 md:min-h-9 px-3 py-1.5 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors text-sm font-medium flex items-center gap-1 text-gray-700"
              aria-expanded={actionsOpen}
            >
              Дії <ChevronDown size={14} className={`transition-transform duration-200 ${actionsOpen ? 'rotate-180' : ''}`} />
            </button>

            {actionsOpen && (
              <div data-order-actions-menu className="absolute right-0 top-full mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] bg-white border border-gray-200 rounded-lg shadow-lg py-1.5 z-30 [&>button]:min-h-11 md:[&>button]:min-h-9">
                <button
                  onClick={() => startRepeatOrder(order, navigate)}
                  className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2 font-medium"
                >
                  Повторити замовлення
                </button>
                {labelItems.length > 0 && <button type="button" className="w-full px-4 py-2 text-left text-sm font-medium text-gray-700 hover:bg-gray-50"
                  onClick={() => {
                    void loadProductLabelSettings().catch(() => ({}))
                      .then(size => printLabelDocument(buildOrderLabelDocument([{ order_number: order.order_number ?? 0, customer_name: order.customer?.full_name ?? null,
                        customer_phone: order.customer?.phone ?? null, items: labelItems.map(item => ({ name: item.name, qty: Number(item.qty) || 0 })) }], size as { width_mm?: number; height_mm?: number })))
                      .catch(error => toast.error(error instanceof Error ? error.message : 'Не вдалося надрукувати наклейку'))
                  }}>Наклейка на товар</button>}
                <button
                  onClick={() => {
                    const text = [
                      `Замовлення ${formatOrderNo(order)}`,
                      order.customer ? `Клієнт: ${order.customer.full_name ?? order.customer.phone}` : '',
                      ...order.items.filter(i => i.item_status !== 'canceled').map((i) => `• ${i.name}${i.sku ? ` (${i.sku})` : ''} — ${i.qty} × ${formatMoney(i.sell_price)}`),
                      discount ? 'Знижка −' + formatMoney(discount) : '',
                      `Разом: ${formatMoney(orderPayable(order))}`,
                      totalPaid ? 'Внесено ' + formatMoney(totalPaid) : '',
                      remaining > 0 ? `${orderBalanceLabel(order.status)}: ${formatMoney(remaining)}` : '',
                    ].filter(Boolean).join('\n')
                    navigator.clipboard.writeText(text)
                      .then(() => toast.success('Замовлення скопійовано'))
                      .catch(() => toast.error('Не вдалося скопіювати'))
                    setActionsOpen(false)
                  }}
                  className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2 font-medium"
                >
                  Скопіювати з артикулами й оплатою
                </button>
                {order.chat_id && (
                  <button
                    onClick={() => navigate(`/orders?tab=bots&chat_id=${order.chat_id}`)}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2 font-medium"
                  >
                    Чат
                  </button>
                )}
                {canCancel && (
                  <div className="border-t border-gray-100 my-1" />
                )}
                {canCancel && (
                  <button
                    onClick={() => setCancelModal(true)}
                    className="w-full text-left px-4 py-2 text-sm text-red-900 hover:bg-gray-50 flex items-center gap-2 font-medium"
                  >
                    Скасувати замовлення
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      }
    >
      <div data-order-detail className="mx-auto max-w-[1400px] space-y-4 [&>div]:shadow-none">
        <OrderLanNotice />
        <SitePaidOrderNotice comment={order.comment} />
        {order.lan_sync && <Card className="space-y-2 border-amber-200 bg-amber-50">
          <OrderLanBadge order={order} />
          <p className="text-sm">{order.lan_sync.message}</p>
          {order.lan_sync.state === 'blocked' && <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={async () => {
              try { await desktopBridge()?.orders?.retryOffline?.(order.lan_sync?.local_id || order.id); await load() }
              catch (error) { toast.error(error instanceof Error ? error.message : 'Повтор не виконано') }
            }}>Повторити передавання</Button>
            <Button variant="secondary" onClick={async () => {
              try { await navigator.clipboard.writeText(JSON.stringify(order, null, 2)); toast.success('Ваші правки скопійовано') }
              catch { toast.error('Не вдалося скопіювати правки') }
            }}>Копіювати мої правки</Button>
            <Button variant="secondary" onClick={async () => {
              if (!window.confirm('Відкинути тільки локальні правки цього замовлення? Дані головного ПК залишаться без змін. Спершу скопіюйте потрібні правки.')) return
              try {
                await desktopBridge()?.orders?.discardOffline?.(order.lan_sync?.local_id || order.id)
                navigate('/orders')
              } catch (error) { toast.error(error instanceof Error ? error.message : 'Правки не відкинуто') }
            }}>Відкинути локальні правки</Button>
          </div>}
        </Card>}

        {/* Шапка */}
        <Card padding="sm">
          {/* 07.12.2026: на телефоні блок суми — під даними клієнта (раніше виходив за правий край екрана). */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-3 flex-wrap">
                {canCancel && !isDraft ? (
                  <select
                    value={order.status}
                    disabled={arrival.busy || workBusy || loading || statusBusy}
                    data-order-contact={canRecordOrderContact(order) || undefined}
                    title={canRecordOrderContact(order) ? 'Позначте результат дзвінка клієнту про прибуття' : undefined}
                    onChange={(e) => handleOrderStatus(e.target.value as CustomerOrderStatus)}
                    className="min-h-11 md:min-h-9 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-800 outline-none focus:ring-2 focus:ring-slate-400"
                    aria-label="Загальний статус замовлення"
                  >
                    {[order.status, ...allowedOrderStatusTransitions(order.status).filter(next=>!['called','no_answer'].includes(next) || canRecordOrderContact(order))].map((status) => (
                      <option key={status} value={status}>{status===order.status ? conf.label : STATUS_CONFIG[status]?.label ?? status}</option>
                    ))}
                  </select>
                ) : <Badge color={conf.color}>{conf.label}</Badge>}
                {/* 30.11.2026 (пакет А): що з замовленням зараз — з позицій («Замовлено 1 з 2», «Приїхало — подзвонити»). */}
                {/* 05.12.2026 (огляд зручності): той самий напис двічі поруч не показуємо. */}
                {stage && !stageRepeatsStatus(stage.label, conf.label) && <span title={stage.hint} data-order-stage><Badge color={stage.color}>{stage.label}</Badge></span>}
                {progress && <span className="w-full text-sm font-medium text-gray-800" data-order-progress>{progress}</span>}
                {order.source === 'messenger' && <MessageSquare size={14} className="text-slate-500" />}
                {order.source === 'phone' && <Phone size={14} className="text-slate-500" />}
                {/* 11.12.2026 («Так, усі 9»): дата створення вже є в заголовку картки — другу тут не показуємо. */}
              </div>

              <div className="text-sm text-gray-600 space-y-1">
                {order.customer ? (
                  <div className="flex flex-wrap items-center gap-x-2">
                    <button onClick={openCustomerEditor}
                      className="inline-flex min-h-11 max-w-full items-center gap-1.5 break-words text-left text-base font-semibold text-gray-900 hover:underline md:min-h-9" title="Швидко змінити ім’я або телефон">
                      <span className="min-w-0 break-words">{customerName(order.customer)}</span>
                      <Pencil size={14} aria-hidden className="shrink-0 text-gray-500"/>
                    </button>
                    {order.customer.phone && (
                      <PhoneLine phone={order.customer.phone} />
                    )}
                  </div>
                ) : contact.name || contact.phone ? (
                  <div className="flex flex-wrap items-center gap-x-2 [overflow-wrap:anywhere]">
                    {contact.name && <span className="font-medium text-gray-900">{contact.name}</span>}
                    {contact.phone && <PhoneLine phone={contact.phone} />}
                  </div>
                ) : (
                  <div className="text-gray-400">Клієнт не вказаний</div>
                )}

                {/* Автомобіль замовлення */}
                {order.vehicle_info && (
                  <div className="space-y-1">
                    <div>{[order.vehicle_info.make, order.vehicle_info.model, order.vehicle_info.year].filter(Boolean).join(' ') || 'Автомобіль'}</div>
                    {order.vehicle_info.vin && (
                      <button type="button" onClick={() => {
                        navigator.clipboard.writeText(order.vehicle_info?.vin ?? '').then(() => toast.success('VIN скопійовано'), () => toast.error('Не вдалося скопіювати VIN'))
                      }} className="inline-flex min-h-11 max-w-full items-center gap-1.5 break-all rounded-lg bg-gray-50 px-2.5 py-1.5 font-mono text-sm font-medium text-gray-900 hover:bg-gray-100 md:min-h-9">
                        VIN {order.vehicle_info.vin} <Copy size={13} />
                      </button>
                    )}
                  </div>
                )}

                <OrderSplitLinks order={order} />
                {!order.lan_sync && order.status==='completed' && order.sale_id &&
                  <IssuedReceipt key={order.sale_id} saleId={order.sale_id} customerId={order.customer_id ?? order.customer?.id ?? null} />}
                {order.comment ? (
                  <div className="break-words border-l-2 border-gray-200 pl-2 text-gray-700">{order.comment}</div>
                ) : null}
                {order.pickup_deadline_at && (
                  <div className={`text-sm mt-2 ${new Date(order.pickup_deadline_at) < now ? 'text-red-800 font-semibold' : 'text-gray-600'}`}>
                    Термін видачі: {formatDate(order.pickup_deadline_at)}
                    {new Date(order.pickup_deadline_at) < now && ` (прострочено на ${Math.floor((now.getTime() - new Date(order.pickup_deadline_at).getTime()) / 86400000)} дн.)`}
                  </div>
                )}
                {order.pickup_cell && (
                  <div className="text-sm mt-2 text-gray-800 font-semibold">
                    Комірка зберігання: {order.pickup_cell}
                  </div>
                )}
              </div>
            </div>

            {!workOpen && <div className="space-y-1 border-t border-gray-100 pt-3 text-right tabular-nums sm:max-w-[48%] sm:shrink-0 sm:border-0 sm:pt-0" data-order-totals>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 sm:justify-end">
                <span className="text-sm text-gray-600">Сума замовлення</span>
                <b className="whitespace-nowrap text-base text-gray-900">{formatMoney(orderPayable(order))}</b>
              </div>
              {discount > 0 && <div className="text-sm text-gray-600">Позиції {formatMoney(order.total_amount)} · знижка −{formatMoney(discount)}</div>}
              {totalPaid > 0 && <div className="text-sm font-medium text-emerald-800">{order.status === 'canceled' ? 'Було сплачено до скасування' : 'Сплачено'}: {formatMoney(totalPaid)}</div>}
              {remaining > 0 && (terminal || allHanded || totalPaid > 0) && (
                <div className="text-base font-semibold text-slate-900">{terminal || allHanded ? orderBalanceLabel(order.status) : 'Залишок'}: {formatMoney(remaining)}</div>
              )}
            </div>}
          </div>
          {!workOpen && <ManagerOrderPayment order={order} onChanged={() => { void load() }}>
            {serverActionsReady && !terminal && !isDraft && <HandOverOrderButton order={order} onDone={() => { void load() }} secondary={canUseCash && canComplete} />}
          </ManagerOrderPayment>}
        </Card>

        {/* Позиції */}
        {(workOpen || receipt) && <div className="scroll-mt-3" ref={workArea}>
          {receipt && <IssuedNotice result={receipt} close={() => setReceipt(undefined)} />}
          {workOpen && <Suspense fallback={<p role="status">Відкриваємо позиції…</p>}>
            <WorkPanel key={order.id} id={order.id} version={order.updated_at}
              onBusy={setWorkBusy} onReload={() => void load()}
              onIssued={result => {
                setReceipt(result)
                setPickingId(undefined)
                setWorkBusy(false)
                void load()
              }} />
          </Suspense>}
        </div>}
        {!workOpen && (
        <Card padding="sm">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-gray-800">Позиції замовлення</h3>
          </div>
          <UnlinkedPackages order={order} disabled={!connected || arrival.busy || loading || workBusy} onBusy={setWorkBusy} onRefresh={load}/>

          {noteLines!==null && noteLines.length>0 && <details className="mb-3 rounded-lg bg-amber-50 px-3 text-sm text-slate-900">
            <summary className="cursor-pointer py-2.5 font-semibold">{isDraft ? 'Чернетка' : 'Вихідна записка'} · {noteLines.length}</summary>
            <ol className="list-decimal space-y-1.5 pb-3 pl-5 [overflow-wrap:anywhere]">{noteLines.map((line,i)=><li key={i}>{line}</li>)}</ol>
          </details>}
          {order.items.length === 0 ? (
            !noteLines?.length && <p className="text-sm text-slate-500">Позиції відсутні</p>
          ) : (
            <div className="space-y-3">
              {/* 10.12.2026: замовлення на кілька авто — позиції по авто й «Для Вайбера» під кожним (orderCars.ts). */}
              {itemsByCar(order.items, order.vehicle_info).map(group => (
              <div key={group.key ?? 'main'} className="divide-y divide-slate-100" data-order-car={group.title ? group.number : undefined}>
              {group.title && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-1.5 pt-1 [&>button]:min-h-11 md:[&>button]:min-h-9 [&>button]:text-sm">
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-sm font-semibold text-gray-900">Авто {group.number}: <span className="font-normal break-words">{group.vin ? group.car : group.title}</span>
                    {group.vin && <CopyValue value={group.vin} label="VIN" className="font-mono font-normal" />}</span>
                  <ViberCopyButton size="sm" compact car={group.number} text={() => orderCarViberText(order, group.key)} />
                </div>
              )}
              {group.items.map((item) => {
                const toggleArrival = connected && !item.partial_received_qty && hasArrivalSwitch(order,item)
                const actions = !terminal && serverActionsReady && !isDraft ? (ITEM_STATUS_ACTIONS[item.item_status] ?? []).filter(action =>
                  action.status==='canceled' || (!item.partial_received_qty && !toggleArrival && item.source_type==='supplier' && item.item_type!=='service')) : []
                return (
                  <div key={item.id} className="flex flex-col gap-2 py-3 text-sm lg:flex-row lg:items-center lg:gap-4" data-order-line>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start gap-2 flex-wrap">
                        {itemPhotos[item.id] && <img src={itemPhotos[item.id]} alt="" loading="lazy" draggable={false} data-order-item-photo className="h-10 w-10 shrink-0 rounded border border-gray-100 bg-white object-contain" />}
                        {item.product_id
                          ? <Link to={`/products/${item.product_id}`} state={returnState} title="Відкрити картку товару" data-order-item-product-link className="min-w-0 break-words font-semibold text-gray-900 leading-snug underline decoration-gray-300 underline-offset-2 hover:decoration-gray-700">{item.name}</Link>
                          : <span className="min-w-0 break-words font-semibold text-gray-900 leading-snug">{item.name}</span>}
                        {item.sku && <CopyValue value={item.sku} label="Артикул" className="-my-2.5 break-all font-mono text-sm text-gray-700 md:-my-2">{item.name.includes(item.sku) ? <></> : undefined}</CopyValue>}
                      </div>
                      <div className="flex items-center gap-2 mt-1 md:mt-1.5 flex-wrap">
                        {item.partial_received_qty ? <Badge color="blue">Приїхало {item.partial_received_qty} з {item.qty} шт.</Badge> : toggleArrival
                          ? <SupplierArrivalToggle item={item} disabled={arrival.busy || loading}
                            onChange={status=>void arrival.change(order,item,status,load)} />
                          : <Badge color={!order.lan_sync && item.item_status === 'pending' && itemReadyToHandOver(item, order.status) ? 'green' : ITEM_STATUS_COLOR[item.item_status]}>{itemStatusLabel(item, order.lan_sync, order.status)}</Badge>}
                        {!item.product_id && <OrderProductLink order={order} item={item}
                          disabled={!connected || arrival.busy || loading || workBusy} onBusy={setWorkBusy} onRefresh={load}/>}
                        {/* 29.11.2026 (пакет 4): постачальник рядка видно одразу. */}
                        {item.supplier_id && supplierNames.get(item.supplier_id) && <span className="text-sm text-gray-700" data-order-item-supplier>{supplierNames.get(item.supplier_id)}</span>}
                        <OrderExpectedDate item={item}/>
                      </div>
                      {item.product_id && <ProductSupplyNote supply={itemSupply.get(item.product_id)} showPurchase={showPurchase} className="mt-1" />}
                    </div>
                    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:grid-cols-[1fr_16rem] lg:grid-cols-[12rem_16rem] lg:gap-4">
                      <span data-order-line-price className="min-w-0 text-right text-base font-semibold tabular-nums text-gray-950"><span>{item.qty} × {formatMoney(item.sell_price)}</span>
                        {item.returned_qty != null && item.returned_qty > 0 && (
                          <span className="block text-sm font-normal text-amber-800" data-order-item-refund>
                            Повернуто {item.returned_qty} · {formatMoney(item.refunded_amount ?? 0)} · у клієнта {Math.max(0, Math.round((item.qty - item.returned_qty) * 1000) / 1000)}
                          </span>
                        )}
                        {itemPurchaseText(item, showPurchase) && <span className="block text-sm font-normal text-gray-700" data-order-item-purchase>{itemPurchaseText(item, showPurchase)}</span>}</span>
                      <OrderItemActions actions={actions ?? []} onAction={status => void handleItemStatus(item.id, status as ItemStatus)}
                        onLabel={() => { setSelectedOrderItem(item); setItemLabelCopies(Math.ceil(item.qty)); setItemLabelModal(true) }} />
                    </div>
                  </div>
                )
              })}
              </div>
              ))}
            </div>
          )}
        </Card>

        )}
        {/* Підсумки — в шапці. Історія показує лише окремі платежі та спосіб передоплати. */}
        {noPaymentsYet ? (serverActionsReady && !terminal && canUseCash && !canComplete && (
          <Card padding="sm" className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-gray-800" data-order-payments-collapsed>Оплати</h3>
            <Button className="min-h-11 md:min-h-9 md:py-1.5" variant="secondary" onClick={openOrderPaymentInPos}>Оплата / видача через касу</Button>
          </Card>
        )) : (
        <Card padding="sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-gray-800">Оплати</h3>
            {serverActionsReady && !terminal && canUseCash && !canComplete && (
              <Button className="min-h-11 md:min-h-9 md:py-1.5" variant="secondary" onClick={openOrderPaymentInPos}>Оплата / видача через касу</Button>
            )}
          </div>
          {/* 12.12.2026: пояснення «гроші лише в касі» прибрано — власник: «це й так зрозуміло». */}
          {payments.length === 0 ? (
            <p className="text-sm text-gray-600" role="status">
              {readingPayments ? 'Звіряємо платежі…' : totalPaid > 0
                ? `Внесено ${formatMoney(totalPaid)}. Історія недоступна. Не повторюйте платіж.`
                : 'Історію оплат можна перевірити після підтвердження головного ПК.'}
            </p>
          ) : (
            <div className="overflow-x-auto"><table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-gray-500 uppercase border-b border-gray-100">
                  <th className="text-left px-2 py-1.5">Дата</th>
                  <th className="text-right px-2 py-1.5">Сума</th>
                  <th className="text-center px-2 py-1.5">Метод</th>
                  <th className="text-center px-2 py-1.5">ПРРО</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-gray-50">
                    <td className="px-2 py-1.5 text-gray-500">{new Date(p.created_at).toLocaleDateString('uk-UA')}</td>
                    <td className="px-2 py-1.5 text-right font-semibold">{formatMoney(p.amount)}</td>
                    <td className="px-2 py-1.5 text-center">
                      <Badge color={p.method === 'cash' ? 'green' : p.method === 'card' ? 'blue' : 'yellow'}>
                        {p.method === 'cash' ? 'Готівка' : p.method === 'card' ? 'Термінал' : p.method === 'bonus' ? 'Бонуси' : p.method === 'account' ? 'З рахунку' : 'Переказ'}
                      </Badge>
                    </td>
                    <td className="px-2 py-1.5 text-center">{p.is_fiscal ? 'Так' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}

          {order.prepayment > 0 && order.prepayment_method && (
            <div className="mt-3 flex flex-wrap justify-between gap-x-3 border-t border-gray-100 pt-3 text-sm text-gray-600">
              <span>Тип передоплати</span>
              <span className="font-medium">
                {order.prepayment_method === 'cash' ? 'Готівка' : order.prepayment_method === 'card' ? 'Термінал' : 'Переказ'}
              </span>
            </div>
          )}
        </Card>
        )}

        {/* Журнал активності */}
        {order.activity && order.activity.length > 0 && (
          <details className="rounded-lg border border-gray-100 bg-white p-4">
            <summary className="cursor-pointer text-sm font-medium text-gray-700">Журнал дій</summary>
            <div className="space-y-2">
              {[...order.activity]
                .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
                .map((entry) => {
                  const e = entry as ActivityEntry
                  return (
                    <div key={e.id} className="flex gap-3 items-start text-sm">
                      <div className="w-2 h-2 rounded-full bg-slate-300 mt-1.5 shrink-0" />
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-gray-700 font-medium">
                            {ACTION_LABELS[e.action] ?? e.action}
                          </span>
                          {e.user_name && (
                            <span className="text-gray-500 text-xs font-semibold" title={e.user_phone}>
                              ({e.user_name})
                            </span>
                          )}
                          <span className="text-gray-400 text-xs">{formatDate(e.created_at)}</span>
                        </div>
                        {e.action === 'payment_added' && e.details?.amount && (
                          <div className="text-xs text-green-600">
                            {formatMoney(e.details.amount)} ({e.details.method})
                          </div>
                        )}
                        {e.action === 'status_changed' && e.details?.new_status && (
                          <div className="text-xs text-gray-500">
                            Новий статус: {STATUS_CONFIG[e.details.new_status as CustomerOrderStatus]?.label ?? e.details.new_status}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
            </div>
          </details>
        )}
      </div>

      {/* Модал скасування */}
      {cancellation.dialog}
      <Modal open={cancelModal} onClose={() => { if (!canceling) setCancelModal(false) }} title="Скасувати замовлення" size="sm">
        {order && (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              {cancellationText(order)}
            </div>
            <div className="flex gap-3">
              <Button variant="danger-outline" onClick={handleCancel} loading={canceling} className="min-h-11 flex-1 md:min-h-9 md:py-1.5">
                Скасувати замовлення
              </Button>
              <Button variant="secondary" className="min-h-11 md:min-h-9 md:py-1.5" disabled={canceling} onClick={() => setCancelModal(false)}>Назад</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Модалка друку етикетки заказної позиції */}
      {itemLabelModal && selectedOrderItem && (
        <Modal
          open={itemLabelModal}
          onClose={() => setItemLabelModal(false)}
          title="Друк етикетки замовлення"
          size="sm"
        >
          <div className="space-y-4">
            <div>
              <p className="font-semibold text-gray-900">{selectedOrderItem.name}</p>
              <p className="text-xs text-gray-400">Артикул: {selectedOrderItem.sku || '—'}</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Кількість копій
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={itemLabelCopies}
                onChange={(e) => setItemLabelCopies(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-gray-100 [&>button]:min-h-11 md:[&>button]:min-h-9 md:[&>button]:py-1.5">
              <Button variant="secondary" onClick={() => setItemLabelModal(false)}>
                Скасувати
              </Button>
              <Button
                className="min-h-11 bg-slate-800 text-white hover:bg-slate-900 md:min-h-9 md:py-1.5"
                onClick={handlePrintItemLabelConfirm}
                loading={printingLabel}
              >
                Друкувати
              </Button>
            </div>
          </div>
        </Modal>
      )}

      <QuickCustomerEditModal
        customer={quickCustomer}
        open={customerEditorOpen}
        onClose={() => setCustomerEditorOpen(false)}
        onSaved={(customer) => {
          setQuickCustomer(customer)
          setOrder((current) => current ? {
            ...current,
            customer: current.customer ? {
              ...current.customer,
              phone: customer.phone,
              full_name: customer.full_name,
            } : current.customer,
          } : current)
        }}
      />
    </Layout>
  )
}
