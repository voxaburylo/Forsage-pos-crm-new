import { useWebDataRevision } from '@/hooks/useWebDataRevision'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { useListViewState, useViewNavigation } from '@/hooks/useViewNavigation'
import {
  Plus, Phone, MessageSquare, ClipboardList,
  AlertCircle, Search, Send, User, Car, ExternalLink,
  Trash2, X, Check,
} from 'lucide-react'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/authStore'
import { orderNumber, validateOrderRows, isReadyOrderStatus, isWorkOrderStatus, orderEditPath } from './orderUx'
import { orderApi } from './orderApi'
import { OrderLanBadge, OrderLanNotice } from './OrderLanNotice'
import { isCompletedOrderStatus, isTerminalOrderStatus } from './orderStatus'
import { startRepeatOrder, formatOrderNo } from './orderActions'
import { quickRegisterOrder } from './orderQuickRegister'
import { quickDraftList } from './quickDraft'
import { orderPaidAmount, orderPayable } from './orderMoney'
import { cancellationText, paymentHint } from './orderSettlementText'
import { useStaffRights } from '@/lib/staffRights'
import { customerApi } from '@/features/customers/customerApi'
import { supplierApi } from '@/features/suppliers/supplierApi'
import { customerVehiclesApi } from '@/features/customers/customerVehiclesApi'
import { recognizeVehicleImage } from '@/lib/vehicleOcr'
import { Menu } from 'lucide-react'
import { Sidebar } from '@/components/Sidebar'
import { Badge, Button, Modal, Input } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatMoney, formatDate, formatDateTime } from '@/lib/utils'
import type { CustomerVehicle } from '@/types/customer'
import { BoundedCache } from '@/lib/boundedCache'
import { createReadPoller } from '@/lib/readPoller'
import { isDesktopAccessLocked } from '@/lib/desktopAccessState'
import { isDraftOrder as isDraft } from './orderQueues'
import { OrderVinPhotoButton } from './OrderVinPhotoButton'
import { isQuickDraft } from './draftAge'
import { OrderNewButton } from './OrderNewButton'
import { DraftsGrid } from './DraftsGrid'
import { orderTabFromUrl } from './OrderStatusTabs'
import { OptionSelect } from '@/components/OptionSelect'
import { readOrderList } from './orderConvenience'
import { OrdersTable } from './OrdersTable'
import { orderDayRange, orderListSortOf, type OrderListSort } from './orderListDays'
import { changeOrderSearch, orderListScope, orderMatchesListSearch, SEARCHABLE_ORDER_STATUSES } from './orderListFilter'
import { OrderReadError } from './OrderReadError'
import { readOrderHistoryPage } from './orderHistoryPage'
import { SOURCE_CONFIG, STATUS_CONFIG, type BadgeColor, type CustomerOrder } from './ordersPageModel'
import { OrderInlineView } from './OrderInlineView'
import { contactOutcomeLabel } from './OrderContactAction'

// ───────────────────────── Constants ─────────────────────────

const VIN_REGEX = /[A-HJ-NPR-Z0-9]{17}/gi
const VIN_WMI: Record<string, string> = {
  WBA: 'BMW', WBS: 'BMW', WDB: 'Mercedes-Benz', WDD: 'Mercedes-Benz',
  WAU: 'Audi', WUA: 'Audi', WVW: 'Volkswagen', VF1: 'Renault',
  JTD: 'Toyota', JHM: 'Honda', KMH: 'Hyundai', KNA: 'Kia',
  SAL: 'Land Rover', YV1: 'Volvo', ZAR: 'Alfa Romeo', ZFA: 'Fiat',
  WF0: 'Ford', W0L: 'Opel', JSA: 'Mazda', TMB: 'Škoda',
}
function vinMake(vin: string): string {
  return VIN_WMI[vin.slice(0, 4).toUpperCase()] ?? VIN_WMI[vin.slice(0, 3).toUpperCase()] ?? 'Авто'
}

const PLATFORM_COLORS: Record<string, string> = {
  telegram: 'bg-blue-500',
}
const PLATFORM_LABELS: Record<string, string> = { telegram: 'TG' }
const ORDERS_READ_TIMEOUT_MS = 10_000
const ORDERS_WRITE_TIMEOUT_MS = 15_000

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

// ───────────────────────── Types ─────────────────────────

interface Chat {
  id: string; channel_id: string; platform_chat_id: string
  customer_id: string | null; username: string | null
  first_name: string | null; phone: string | null
  last_message_at: string | null; unread_count: number
  channel: { id: string; name: string; platform: string }
  customer: { id: string; phone: string; full_name: string | null } | null
}

interface Message {
  id: string; chat_id: string
  sender_type: 'customer' | 'manager' | 'bot'
  text: string; created_at: string
}


interface CustomerSearchResult {
  id: string; phone: string; full_name: string | null
}

type Vehicle = CustomerVehicle

type Tab = 'all' | 'open' | 'drafts' | 'bots' | 'active' | 'ready' | 'completed' | 'canceled'

type Selection = { kind: 'chat'; id: string } | { kind: 'order'; id: string } | null

// ───────────────────────── Helpers ─────────────────────────

function avatarLetter(chat: Chat): string {
  const name = chat.customer?.full_name ?? chat.first_name ?? chat.username
  return name ? name[0].toUpperCase() : '#'
}

function chatLabel(chat: Chat): string {
  return chat.customer?.full_name ?? chat.first_name ?? chat.username ?? `ID ${chat.platform_chat_id.slice(0, 6)}`
}

function uniqueNamed<T extends { name: string }>(list: T[]): T[] {
  const seen = new Set<string>()
  return list.filter((item) => {
    const key = item.name.trim().toLocaleLowerCase('uk-UA')
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ───────────────────────── Left list rows ─────────────────────────

function ChatRow({ chat, active, onClick }: {
  chat: Chat; active: boolean; onClick: () => void
}) {
  const letter = avatarLetter(chat)
  const label = chatLabel(chat)
  const platformColor = PLATFORM_COLORS[chat.channel.platform] ?? 'bg-gray-400'

  return (
    <button onClick={onClick}
      className={`w-full text-left px-3 py-2.5 flex items-center gap-2.5 transition-colors border-b border-gray-50 ${
        active ? 'bg-yellow-50 border-l-4 border-l-yellow-400' : 'hover:bg-gray-50 border-l-4 border-l-transparent'
      }`}>
      <div className="relative shrink-0">
        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-gray-200 to-gray-300 flex items-center justify-center text-sm font-bold text-gray-600">
          {letter}
        </div>
        <span className={`absolute -bottom-0.5 -right-0.5 ${platformColor} text-white text-[8px] font-bold px-1 py-0.5 rounded`}>
          {PLATFORM_LABELS[chat.channel.platform] ?? 'MSG'}
        </span>
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold text-gray-900 text-sm truncate">{label}</p>
          {chat.last_message_at && (
            <span className="text-[10px] text-gray-400 shrink-0">
              {new Date(chat.last_message_at).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between mt-0.5">
          <p className="text-[11px] text-gray-400 truncate">
            {chat.customer ? chat.customer.phone : 'Без клієнта'}
          </p>
          {chat.unread_count > 0 && (
            <span className="bg-green-500 text-white text-[10px] font-bold min-w-[18px] h-4 px-1.5 rounded-full flex items-center justify-center shrink-0">
              {chat.unread_count > 99 ? '99+' : chat.unread_count}
            </span>
          )}
        </div>
      </div>
    </button>
  )
}

function OrderRow({ order, active, onClick }: {
  order: CustomerOrder; active: boolean; onClick: () => void
}) {
  const conf = STATUS_CONFIG[order.status] ?? { label: order.status, color: 'gray' as BadgeColor }
  const srcConf = SOURCE_CONFIG[order.source] ?? { label: order.source, icon: <AlertCircle size={9} /> }
  const draft = isDraft(order)
  const name = order.customer?.full_name ?? order.customer?.phone ?? 'Без клієнта'
  return (
    <button onClick={onClick}
      className={`w-full text-left px-3 py-2.5 flex flex-col gap-1 transition-colors border-b border-gray-50 ${
        active ? 'bg-yellow-50 border-l-4 border-l-yellow-400' : 'hover:bg-gray-50 border-l-4 border-l-transparent'
      }`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[11px] text-gray-500 shrink-0">{formatOrderNo(order)}</span>
          <span className="font-semibold text-sm text-gray-900 truncate">{name}</span>
        </div>
        <span className="text-[10px] text-gray-400 shrink-0">{formatDate(order.created_at)}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Badge color={conf.color}>{conf.label}</Badge>
          <OrderLanBadge order={order} />
          {draft && (
            <span className="text-[9px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded-full font-semibold">
              Чернетка
            </span>
          )}
          <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-500">
            {srcConf.icon}&nbsp;{srcConf.label}
          </span>
        </div>
        <span className="text-xs font-bold text-gray-700 shrink-0">
          {order.total_amount > 0 ? formatMoney(orderPayable(order)) : '—'}
        </span>
      </div>
    </button>
  )
}

// ───────────────────────── CustomerPanel (right) ─────────────────────────

function CustomerPanel({ chat, messages, onCustomerLinked }: {
  chat: Chat
  messages: Message[]
  onCustomerLinked: (customerId: string) => void
}) {
  const navigate = useNavigate()
  const customer = chat.customer
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [orders, setOrders] = useState<CustomerOrder[]>([])
  const [chatOrders, setChatOrders] = useState<CustomerOrder[]>([])
  const [chatHasMore, setChatHasMore] = useState(false)
  const [customerHasMore, setCustomerHasMore] = useState(false)
  const [historyIncomplete, setHistoryIncomplete] = useState(false)
  const [loading, setLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [vehicleError, setVehicleError] = useState('')
  const [showAddVehicle, setShowAddVehicle] = useState(false)
  const [vehicleForm, setVehicleForm] = useState({ brand: '', model: '', year: '', vin: '' })
  const [savingV, setSavingV] = useState(false)
  const [addingVin, setAddingVin] = useState<string | null>(null)
  const [showOrderModal, setShowOrderModal] = useState(false)
  const [searchPhone, setSearchPhone] = useState('')
  const [searchResults, setSearchResults] = useState<CustomerSearchResult[]>([])
  const [searchError, setSearchError] = useState('')
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchRevision, setSearchRevision] = useState(0)
  const [linking, setLinking] = useState(false)
  const customerId = customer?.id
  const loadDataRequestRef = useRef(0)

  const loadData = useCallback(() => {
    const requestId = ++loadDataRequestRef.current
    const isCurrentRequest = () => requestId === loadDataRequestRef.current
    setLoading(true)
    setHistoryError('')
    setVehicleError('')

    const ordersRequest = Promise.all([
      readOrderHistoryPage({ chat_id: chat.id }, 0, 10),
      customerId ? readOrderHistoryPage({ customer_id: customerId }, 0, 25) : Promise.resolve(null),
    ])
      .then(([chatPage, customerPage]) => {
        if (!isCurrentRequest()) return
        setChatOrders(chatPage.data); setChatHasMore(chatPage.hasMore)
        setOrders(customerPage?.data ?? []); setCustomerHasMore(customerPage?.hasMore ?? false)
        setHistoryIncomplete(chatPage.incomplete || Boolean(customerPage?.incomplete))
      })
      .catch(() => { if (isCurrentRequest()) setHistoryError('Не вдалося завантажити історію замовлень. Відсутність записів не підтверджена.') })

    const requests: Promise<unknown>[] = [ordersRequest]
    if (customerId) {
      requests.push(
        readOrderList(() => customerVehiclesApi.list(customerId), 'Не вдалося перевірити автомобілі клієнта. Повторіть завантаження перед додаванням авто.')
          .then((response) => {
            if (!isCurrentRequest()) return
            if (response.error) setVehicleError(response.error)
            else setVehicles(response.data ?? [])
          }),
      )
    } else {
      setVehicles([])
      setOrders([])
    }

    Promise.allSettled(requests)
      .finally(() => { if (isCurrentRequest()) setLoading(false) })
  }, [chat.id, customerId])

  useEffect(() => {
    setChatOrders([]); setOrders([]); setVehicles([])
    setChatHasMore(false); setCustomerHasMore(false); setHistoryIncomplete(false)
    loadData()
    return () => { loadDataRequestRef.current += 1 }
  }, [loadData])

  useEffect(() => {
    const query = searchPhone.trim()
    if (query.length < 3) {
      setSearchResults([])
      setSearchError('')
      setSearchLoading(false)
      return
    }
    let cancelled = false
    setSearchLoading(true)
    setSearchError('')
    const timer = window.setTimeout(() => {
      void readOrderList(() => customerApi.list({ search: query, per_page: 5 }), 'Не вдалося перевірити клієнта. Введений пошук збережено.')
        .then((result) => {
          if (cancelled) return
          if (result.error) setSearchError(result.error)
          else setSearchResults(result.data ?? [])
        })
        .finally(() => { if (!cancelled) setSearchLoading(false) })
    }, 400)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [searchPhone, searchRevision])

  const detectedVins = useMemo(() => {
    const out = new Set<string>()
    for (const m of messages) {
      if (!m.text) continue
      const matches = m.text.match(VIN_REGEX)
      if (matches) matches.forEach((v) => out.add(v.toUpperCase()))
    }
    return Array.from(out)
  }, [messages])

  async function linkCustomer(customerId: string) {
    setLinking(true)
    try {
      await api.patch(`/api/v1/chats/${chat.id}/link-customer`, { customer_id: customerId }, { silent: true, timeoutMs: ORDERS_WRITE_TIMEOUT_MS })
      toast.success('Клієнта прив\'язано')
      onCustomerLinked(customerId)
      setSearchPhone(''); setSearchResults([])
    } catch (error) { toast.error(getErrorMessage(error, 'Помилка прив\'язки')) }
    finally { setLinking(false) }
  }

  async function addVehicle() {
    if (!customer?.id || !vehicleForm.brand || !vehicleForm.model) { toast.error('Введіть марку та модель'); return }
    setSavingV(true)
    try {
      const { data } = await customerVehiclesApi.create(customer.id, {
        brand: vehicleForm.brand.trim(), model: vehicleForm.model.trim(),
        year: vehicleForm.year ? parseInt(vehicleForm.year) : null,
        vin: vehicleForm.vin.trim() || null,
      })
      setVehicles((prev) => [...prev, data])
      setVehicleForm({ brand: '', model: '', year: '', vin: '' })
      setShowAddVehicle(false)
      toast.success('Авто додано')
    } catch { toast.error('Помилка') }
    finally { setSavingV(false) }
  }

  async function addDetectedVin(vin: string) {
    if (!customer?.id) return
    setAddingVin(vin)
    try {
      const { data } = await customerVehiclesApi.create(customer.id, {
        brand: vinMake(vin), model: 'VIN: ' + vin.slice(0, 8), vin,
      })
      setVehicles((prev) => [...prev, data])
      toast.success(`Авто з VIN ${vin} додано`)
    } catch { toast.error('Помилка додавання авто') }
    finally { setAddingVin(null) }
  }

  return (
    <aside className="w-80 shrink-0 flex flex-col gap-3 overflow-y-auto bg-gray-50 border-l border-gray-200 p-4">

      {/* Клієнт */}
      <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 flex items-center gap-2">
          <User size={13} /> Клієнт
        </p>
        {customer ? (
          <div className="flex items-start justify-between">
            <div>
              <p className="font-bold text-gray-900">{customer.full_name ?? 'Без імені'}</p>
              <p className="text-sm text-gray-500 flex items-center gap-1 mt-1">
                <Phone size={12} /> {customer.phone}
              </p>
            </div>
            <button onClick={() => navigate('/customers/' + customer.id)} title="Відкрити картку клієнта та повну історію замовлень"
              className="text-blue-500 hover:text-blue-700 p-1.5 hover:bg-blue-50 rounded-lg transition-colors">
              <ExternalLink size={15} />
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-gray-400">Клієнта не прив'язано</p>
            <Input placeholder="Пошук по телефону / імені..." value={searchPhone}
              onChange={(e) => setSearchPhone(e.target.value)} />
            {searchLoading && <p role="status" className="text-sm text-gray-500">Шукаємо клієнта…</p>}
            {searchError && <OrderReadError message={searchError} onRetry={() => setSearchRevision(value => value + 1)} />}
            {!searchLoading && !searchError && searchPhone.trim().length >= 3 && searchResults.length === 0 && <p className="text-sm text-gray-500">Клієнтів за цим запитом не знайдено.</p>}
            {!searchLoading && !searchError && searchResults.length > 0 && (
              <div className="border border-gray-200 rounded-xl overflow-hidden shadow-sm">
                {searchResults.map((c) => (
                  <button key={c.id} onClick={() => linkCustomer(c.id)} disabled={linking}
                    className="w-full text-left px-3 py-2.5 hover:bg-yellow-50 text-sm border-b border-gray-50 last:border-0 transition-colors">
                    <span className="font-medium text-gray-900">{c.full_name ?? '—'}</span>
                    <span className="text-gray-400 ml-2 text-xs">{c.phone}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Замовлення цього чату */}
      <div className="bg-yellow-50/60 rounded-2xl border border-yellow-200 p-4 shadow-sm">
        <p className="text-xs font-bold text-yellow-700 uppercase tracking-widest mb-3 flex items-center gap-2">
          <ClipboardList size={13} /> Останні замовлення цього чату
        </p>
        {loading && chatOrders.length === 0 ? (
          <p className="text-sm text-gray-400">Завантаження...</p>
        ) : historyError ? (
          <OrderReadError message={historyError} onRetry={loadData} />
        ) : chatOrders.length === 0 ? (
          <div className="space-y-2">
            <p className="text-xs text-gray-500">
              Замовлень до цього чату ще немає. Створіть чернетку чи лід — клієнта можна прив'язати пізніше.
            </p>
            <Button onClick={() => setShowOrderModal(true)} icon={<Plus size={14} />} className="w-full">
              Нове замовлення
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {chatOrders.map((o) => (
              <div key={o.id} className="bg-white p-3 rounded-xl border border-gray-100 shadow-sm flex flex-col gap-1.5">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-bold text-gray-700">{formatOrderNo(o)}</span>
                  <Badge color={(STATUS_CONFIG[o.status]?.color ?? 'gray') as BadgeColor}>
                    {STATUS_CONFIG[o.status]?.label ?? o.status}
                  </Badge>
                </div>
                <div className="text-sm font-semibold text-gray-900">{formatMoney(o.total_amount)}</div>
                {o.items && o.items.length > 0 && (
                  <p className="text-xs text-gray-500 truncate">{o.items.map((i) => i.name).join(', ')}</p>
                )}
                <button onClick={() => navigate('/orders/' + o.id)}
                  className="mt-1 text-xs text-blue-500 font-medium hover:underline text-left flex items-center gap-1">
                  Детальніше <ExternalLink size={12} />
                </button>
              </div>
            ))}
            {chatHasMore && <p className="text-xs text-gray-500">Показано останні {chatOrders.length}. Це не вся історія замовлень.</p>}
            {historyIncomplete && <p role="alert" className="text-xs text-amber-700">Зв’язку з головним ПК немає. Показано збережені замовлення; повнота історії не підтверджена.</p>}
            <Button onClick={() => setShowOrderModal(true)} icon={<Plus size={14} />} className="w-full mt-2">
              Ще одне замовлення
            </Button>
          </div>
        )}
      </div>

      {/* Виявлені VIN */}
      {customer && detectedVins.length > 0 && (
        <div className="bg-blue-50/60 rounded-2xl border border-blue-100 p-4 shadow-sm">
          <p className="text-xs font-bold text-blue-700 uppercase tracking-widest mb-2 flex items-center gap-2">
            🔑 Виявлені VIN-коди
          </p>
          <div className="space-y-2">
            {detectedVins.map((vin) => {
              const already = vehicles.some((v) => v.vin === vin)
              return (
                <div key={vin} className="flex flex-col gap-1 bg-white p-2.5 rounded-xl border border-gray-100">
                  <span className="text-xs font-mono font-bold text-gray-800 break-all">{vin}</span>
                  <span className="text-[10px] text-gray-400">Марка: {vinMake(vin)}</span>
                  {already ? (
                    <span className="text-[11px] text-green-600 font-medium flex items-center gap-1 mt-1">
                      <Check size={11} /> Вже в гаражі
                    </span>
                  ) : (
                    <button onClick={() => addDetectedVin(vin)} disabled={addingVin === vin || loading}
                      className="mt-1 bg-blue-500 text-white rounded px-2 py-1 text-[11px] font-semibold hover:bg-blue-600 disabled:opacity-50 self-start transition-colors">
                      + Додати в гараж
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Авто */}
      {customer && (
        <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-widest flex items-center gap-2">
              <Car size={13} /> Автомобілі
            </p>
            <button onClick={() => setShowAddVehicle(!showAddVehicle)} disabled={loading}
              className="text-yellow-500 hover:text-yellow-600 hover:bg-yellow-50 p-1 rounded-lg transition-colors">
              <Plus size={16} />
            </button>
          </div>
          {loading ? (
            <p className="text-sm text-gray-400">Завантаження...</p>
          ) : vehicleError ? (
            <OrderReadError message={vehicleError} onRetry={loadData} />
          ) : vehicles.length === 0 ? (
            <p className="text-sm text-gray-400">Авто не додано</p>
          ) : (
            <div className="space-y-2">
              {vehicles.map((v) => (
                <div key={v.id} className="flex items-start justify-between bg-gray-50 rounded-xl px-3 py-2.5">
                  <div>
                    <p className="text-sm font-semibold text-gray-800">
                      {v.brand} {v.model} {v.year ? `(${v.year})` : ''}
                    </p>
                    {v.vin && <p className="text-xs font-mono text-gray-400 mt-0.5">{v.vin}</p>}
                  </div>
                  <button onClick={async () => {
                    if (!customer?.id) return
                    if (!window.confirm(`Видалити авто ${[v.brand, v.model].filter(Boolean).join(' ') || 'клієнта'}?`)) return
                    try { await customerVehiclesApi.delete(customer.id, v.id); setVehicles((p) => p.filter((x) => x.id !== v.id)) }
                    catch { toast.error('Помилка') }
                  }} className="text-gray-300 hover:text-red-400 ml-2 p-1 rounded transition-colors">
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {showAddVehicle && !loading && (
            <div className="mt-3 pt-3 border-t border-gray-100 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {(['brand', 'model', 'year', 'vin'] as const).map((field) => (
                  <input key={field}
                    placeholder={field === 'brand' ? 'Марка *' : field === 'model' ? 'Модель *' : field === 'year' ? 'Рік' : 'VIN'}
                    type={field === 'year' ? 'number' : 'text'}
                    value={vehicleForm[field]}
                    onChange={(e) => setVehicleForm((f) => ({ ...f, [field]: field === 'vin' ? e.target.value.toUpperCase() : e.target.value }))}
                    className="border border-gray-200 rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300" />
                ))}
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={addVehicle} loading={savingV} className="flex-1">
                  <Check size={14} /> Зберегти
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setShowAddVehicle(false)}>
                  <X size={14} />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Інші замовлення клієнта */}
      {customer && !historyError && (() => {
        const others = orders.filter((o) => o.chat_id !== chat.id)
        if (others.length === 0 && !customerHasMore) return null
        return (
          <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 flex items-center gap-2">
              <ClipboardList size={13} /> Останні інші замовлення клієнта
            </p>
            <div className="space-y-2">
              {others.slice(0, 4).map((o) => (
                <button key={o.id} onClick={() => navigate('/orders/' + o.id)}
                  className="flex items-center justify-between text-sm py-1 w-full text-left hover:bg-gray-50 rounded px-1">
                  <div className="flex-1 min-w-0">
                    <p className="text-gray-800 font-medium truncate">{o.items[0]?.name ?? 'Замовлення'}</p>
                    <p className="text-gray-400 text-xs">{STATUS_CONFIG[o.status]?.label ?? o.status}</p>
                  </div>
                  <span className="text-gray-700 font-semibold ml-3 shrink-0">{formatMoney(o.total_amount)}</span>
                </button>
              ))}
              <p className="text-xs text-gray-500">Повна історія та старіші замовлення — у картці клієнта.</p>
            </div>
          </div>
        )
      })()}

      {showOrderModal && (
        <QuickOrderModal
          customer={customer}
          vehicles={vehicles}
          chatId={chat.id}
          onClose={() => setShowOrderModal(false)}
          onCreated={() => { setShowOrderModal(false); loadData() }}
        />
      )}
    </aside>
  )
}

// ───────────────────────── QuickOrderModal ─────────────────────────

interface QuickOrderItem { name: string; qty: string; sell_price: string }

function QuickOrderModal({ customer, vehicles, chatId, onClose, onCreated }: {
  customer: { id: string; phone: string; full_name: string | null } | null
  vehicles: Vehicle[]; chatId?: string
  onClose: () => void; onCreated: () => void
}) {
  const role = useAuthStore(s => s.session?.user?.app_metadata?.role)
  const [vehicleId, setVehicleId] = useState(() => vehicles.length === 1 ? vehicles[0].id : '')
  const [comment, setComment] = useState('')
  const [items, setItems] = useState<QuickOrderItem[]>([{ name: '', qty: '1', sell_price: '0' }])
  const [sendPrices, setSendPrices] = useState(true)
  const [saving, setSaving] = useState(false)
  const vehicle = vehicles.find((v) => v.id === vehicleId)
  const submitting = useRef(false)
  const validItems = items.filter(r => r.name.trim())
  const error = validateOrderRows(validItems)
  const lines = validItems.map(row => ({
    name: row.name.trim(), qty: orderNumber(row.qty),
    sell_price: Math.round(orderNumber(row.sell_price) * 100),
    buy_price: 0, source_type: 'supplier' as const,
  }))
  const total = error ? 0 : lines.reduce((sum, row) => sum + Math.round(row.sell_price * row.qty), 0)

  function updateItem(i: number, key: keyof QuickOrderItem, val: string) {
    setItems((prev) => prev.map((row, idx) => idx === i ? { ...row, [key]: val } : row))
  }

  async function handleCreate() {
    if (submitting.current) return
    if (validItems.length === 0) { toast.error('Додайте хоча б одну позицію'); return }
    if (items.some(row => !row.name.trim() && (row.sell_price !== '0' || row.qty !== '1'))) {
      toast.error('Заповніть назву деталі або видаліть незавершений рядок')
      return
    }
    if (error) { toast.error(error); return }
    submitting.current = true
    setSaving(true)
    try {
      const result = await orderApi.create({
        customer_id: customer?.id ?? null,
        chat_id: chatId ?? null,
        source: 'messenger',
        vehicle_info: vehicle ? { make: vehicle.brand, model: vehicle.model, year: vehicle.year ?? undefined, vin: vehicle.vin ?? undefined } : null,
        comment: comment.trim() || null,
        prepayment: 0,
        prepayment_method: null,
        prepayment_is_fiscal: false,
        items: lines,
      }, { silent: true })
      if (!result?.data?.id) throw new Error('Сервер не повернув ID')

      const pending = result.data.lan_sync && result.data.lan_sync.state !== 'cached'
      if (pending) {
        toast.warning(result.data.lan_sync!.message + (sendPrices ? ' Ціни клієнту не надіслано.' : ''))
      } else {
        toast.success('Замовлення створено')
        if (sendPrices && chatId) {
          const details = lines.map((r, i) => `${i + 1}. ${r.name} — ${(r.sell_price / 100).toFixed(2)} грн × ${r.qty}`).join('\n')
          const msg = `🔧 *Нове замовлення #${result.data.order_number ?? result.data.id.slice(0, 8)}*\n\n${details}\n\n💰 *Сума:* ${formatMoney(result.data.total_amount ?? total)}\n\nМенеджер зв'яжеться з вами! 🚀`
          try {
            await api.post(`/api/v1/chats/${chatId}/send`, { text: msg }, undefined, { silent: true, timeoutMs: ORDERS_WRITE_TIMEOUT_MS })
          } catch { toast.warning('Замовлення створено. Надсилання цін не підтверджено. Перевірте чат перед повтором.') }
        }
      }
      onCreated()
    } catch (e) { toast.error(getErrorMessage(e, 'Помилка створення замовлення')) }
    finally { submitting.current = false; setSaving(false) }
  }

  return (
    <Modal open onClose={() => { if (!submitting.current) onClose() }} title="Нове замовлення з чату" size="lg">
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        <div className="bg-gray-50 rounded-xl p-3 text-sm">
          {customer ? (
            <p className="font-semibold text-gray-900">{customer.full_name ?? customer.phone}
              <span className="text-gray-400 font-normal ml-2">{customer.phone}</span>
            </p>
          ) : (
            <p className="font-semibold text-orange-600">Без прив'язаного клієнта — буде створено лід цього чату</p>
          )}
          {vehicles.length > 0 && (
            <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}
              className="mt-2 w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300">
              <option value="">— Без авто —</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>{v.brand} {v.model} {v.year ? `(${v.year})` : ''}{v.vin ? ` — ${v.vin}` : ''}</option>
              ))}
            </select>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-semibold text-gray-700">Позиції</p>
            <button onClick={() => setItems((p) => [...p, { name: '', qty: '1', sell_price: '0' }])}
              className="text-yellow-500 hover:text-yellow-600 text-xs font-medium flex items-center gap-1">
              <Plus size={13} /> Додати
            </button>
          </div>
          <div className="space-y-2">
            {items.map((row, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_32px] sm:grid-cols-[minmax(0,1fr)_80px_100px_32px] gap-2 items-center">
                <input aria-label={`Назва деталі ${i + 1}`} placeholder="Назва деталі *" value={row.name} onChange={(e) => updateItem(i, 'name', e.target.value)}
                  className="col-span-full min-w-0 sm:col-span-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300" />
                <input type="text" inputMode="decimal" aria-label={`Кількість ${i + 1}`} placeholder="К-сть" value={row.qty} onChange={(e) => updateItem(i, 'qty', e.target.value)}
                  className="min-w-0 border border-gray-200 rounded-lg px-2 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-yellow-300" />
                <input type="text" inputMode="decimal" aria-label={`Ціна продажу ${i + 1}`} placeholder="Ціна, грн" value={row.sell_price} onChange={(e) => updateItem(i, 'sell_price', e.target.value)}
                  className="min-w-0 border border-gray-200 rounded-lg px-2 py-2 text-sm text-right focus:outline-none focus:ring-2 focus:ring-yellow-300" />
                <button aria-label={`Видалити рядок ${i + 1}`} onClick={() => setItems((p) => p.filter((_, idx) => idx !== i))} disabled={items.length === 1}
                  className="text-gray-300 hover:text-red-400 disabled:opacity-30"><X size={16} /></button>
              </div>
            ))}
          </div>
          {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
          {total > 0 && (
            <p className="text-right mt-2 text-sm text-gray-600">
              Сума: <span className="font-bold text-gray-900">{formatMoney(total)}</span>
            </p>
          )}
        </div>

        {chatId && (
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input type="checkbox" checked={sendPrices} onChange={(e) => setSendPrices(e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-400" />
            <span className="text-sm text-gray-700">📨 Надіслати ціни клієнту в чат</span>
          </label>
        )}

        <p className="text-sm text-gray-600">{paymentHint(role)}</p>

        <div>
          <label className="block text-xs text-gray-500 mb-1">Коментар</label>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2}
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300 resize-none" />
        </div>

        <div className="flex gap-3">
          <Button onClick={handleCreate} loading={saving} className="flex-1">✅ Створити замовлення</Button>
          <Button variant="secondary" onClick={onClose}>Скасувати</Button>
        </div>
      </fieldset>
    </Modal>
  )
}

// ───────────────────────── Main: OrdersPage ─────────────────────────



export default function OrdersPage() {
  const navigate = useNavigate()
  const viewNavigation = useViewNavigation('/orders')
  const location = useLocation()
  // Режим «Чат-боти» (маршрут /chats) — лише чати; режим замовлень (/orders) — лише замовлення.
  const chatMode = location.pathname.startsWith('/chats')
  const offlineMode = useAuthStore((state) => state.offlineMode)
  const [searchParams, setSearchParams] = useSearchParams()
  const urlChatId = searchParams.get('chat_id')

  // дані
  const [chats, setChats] = useState<Chat[]>([])
  const [orders, setOrders] = useState<CustomerOrder[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [loadingChats, setLoadingChats] = useState(chatMode && !offlineMode)
  const [loadingOrders, setLoadingOrders] = useState(true)
  const [verifiedSearch,setVerifiedSearch] = useState('')
  const canSeePurchase = useStaffRights().purchase_prices

  const [hasMoreOrders, setHasMoreOrders] = useState(false)
  // ui
  const [view, setView] = useListViewState<{ tab: Tab; offset: number; search: string; sort?: OrderListSort; day?: string; beforeSearchOffset?: number }>(chatMode ? 'chats:list' : 'orders:list',
    () => ({ tab: chatMode ? 'bots' : 'all', offset: 0, search: '', sort: 'created_desc', day: '' }))
  const { offset, search } = view
  // 12.12.2026 (власник: «раздели заказы по дням, добавь сортировку, поиск заказов по дням») — orderListDays.ts.
  const listSort = orderListSortOf(view.sort)
  const listDay = orderDayRange(view.day ?? '') ? view.day ?? '' : ''
  const setListSort = (sort: OrderListSort) => setView(previous => ({ ...previous, sort, offset: 0 }))
  const setListDay = (day: string) => setView(previous => ({ ...previous, day, offset: 0 }))
  const jumpReturnOffset = useRef<number | null>(null)
  const jumpToPage = (page: number) => { jumpReturnOffset.current = offset; setOffset((page - 1) * 50) }
  const tab = chatMode ? 'bots' : view.tab
  const setOffset = (offset: number) => setView(previous => ({ ...previous, offset }))
  const setSearch = (search: string) => {
    jumpReturnOffset.current = null
    setView(previous => chatMode ? { ...previous, search, offset: 0 } : changeOrderSearch(previous,search))
    if (!chatMode) setSearchParams(previous => { const next = new URLSearchParams(previous); next.set('search', search); return next }, { replace: true })
  }
  const setTab = (nextTab: Tab) => {
    const resetSearch = (tab === 'drafts') !== (nextTab === 'drafts')
    jumpReturnOffset.current = null
    setView(previous => ({ ...previous, tab: nextTab, search: resetSearch ? '' : previous.search, offset: 0, beforeSearchOffset: undefined }))
    if (!chatMode) setSearchParams(previous => {
      const next = new URLSearchParams(previous)
      next.set('tab', nextTab)
      if (resetSearch) next.delete('search')
      return next
    }, { replace: true })
  }

  useEffect(() => {
    if (chatMode) return   // у режимі чатів вкладка завжди «чати»
    // Без параметра відкриваємо загальний список. Сторінка й пошук запам'ятовуються.
    // «bots» свідомо НЕ дозволений у блоці /orders — чати живуть лише на /chats (меню «Чат-боти»).
    const urlTab: Tab = orderTabFromUrl(searchParams.get('tab'))
    if (urlTab === 'drafts' && searchParams.get('newDraft') === '1') {
      jumpReturnOffset.current = null
      setView(previous => ({ ...previous, tab: 'drafts', offset: 0, beforeSearchOffset: undefined, search: '' }))
      const next = new URLSearchParams(searchParams)
      next.delete('newDraft')
      next.set('search', '')
      setSearchParams(next, { replace: true })
      return
    }
    const urlSearch = searchParams.get('search')
    setView(previous => {
      if (urlTab==='drafts' && location.state?.quickDraftSaved && !previous.search)
        return {...previous,tab:urlTab,search:'',day:'',sort:'updated_desc',offset:0,beforeSearchOffset:undefined}
      if (previous.tab !== urlTab) return { ...previous, tab: urlTab, search: urlSearch ?? (previous.tab === 'drafts' || urlTab === 'drafts' ? '' : previous.search), offset: 0, beforeSearchOffset: undefined }
      return urlSearch === null || previous.search === urlSearch ? previous : changeOrderSearch(previous,urlSearch)
    })
  }, [searchParams, chatMode, setView, location.state])
  const [selection, setSelection] = useState<Selection>(null)
  const [serverSearch, setServerSearch] = useState(search.trim())
  const searching = !chatMode && !!search.trim()
  const searchPending = searching && serverSearch !== search.trim()
  const query = searching ? serverSearch : ''
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setServerSearch(search.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [showCustPanelMobile, setShowCustPanelMobile] = useState(false)

  useEffect(() => {
    setShowCustPanelMobile(false)
  }, [selection])

  // композер
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLInputElement>(null)

  // модалки
  const statusChangeLock = useRef(false)
  const [statusChangeBusy, setStatusChangeBusy] = useState(false)
  const [callbackModal, setCallbackModal] = useState<{ orderId: string; status: string } | null>(null)
  const [callbackDate, setCallbackDate] = useState('')
  const [callbackTime, setCallbackTime] = useState('')
  const [cancelModal, setCancelModal] = useState<CustomerOrder | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const session = useAuthStore((s) => s.session)
  const role = (session?.user?.app_metadata?.role as string) ?? 'cashier'
  const vehiclePhotoBusyRef = useRef(false)
  const [vehiclePhotoLoading, setVehiclePhotoLoading] = useState(false)
  const vehiclePhotoRevision = useRef(0)
  const photoAccountKey = JSON.stringify([session?.user.id, session?.user.app_metadata?.tenant_id, role])
  const photoContextKey = JSON.stringify([location.key, photoAccountKey])
  const currentPhotoContext = useRef(photoContextKey)
  useLayoutEffect(() => {
    currentPhotoContext.current = photoContextKey
    vehiclePhotoRevision.current++
    vehiclePhotoBusyRef.current = false
    setVehiclePhotoLoading(false)
    return () => { vehiclePhotoRevision.current++; vehiclePhotoBusyRef.current = false }
  }, [photoContextKey])

  const openOrderFromVehiclePhoto = useCallback(async (file: File) => {
    if (vehiclePhotoBusyRef.current) return
    vehiclePhotoBusyRef.current = true
    const revision = ++vehiclePhotoRevision.current
    const isCurrent = () => {
      const current = useAuthStore.getState().session
      const accountKey = JSON.stringify([current?.user.id, current?.user.app_metadata?.tenant_id, current?.user.app_metadata?.role ?? 'cashier'])
      return revision === vehiclePhotoRevision.current && currentPhotoContext.current === photoContextKey && accountKey === photoAccountKey
    }
    setVehiclePhotoLoading(true)
    try {
      const vehicle = await recognizeVehicleImage(file)
      if (!isCurrent()) return
      const params = new URLSearchParams()
      if (vehicle.vin) params.set('vin', vehicle.vin)
      if (vehicle.make) params.set('make', vehicle.make)
      if (vehicle.model) params.set('model', vehicle.model)
      if (vehicle.year) params.set('year', String(vehicle.year))
      navigate(`/orders/new?${params.toString()}`)
      const vehicleLabel = [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ')
      toast.success(vehicle.vin
        ? `VIN розпізнано: ${vehicle.vin}`
        : `Автомобіль розпізнано: ${vehicleLabel}`)
    } catch (error) {
      if (isCurrent()) toast.error(getErrorMessage(error, 'Не вдалося розпізнати фото'))
    } finally {
      if (isCurrent()) { vehiclePhotoBusyRef.current = false; setVehiclePhotoLoading(false) }
    }
  }, [navigate, photoAccountKey, photoContextKey])

  useEffect(() => {
    if (chatMode) return
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      const image = Array.from(event.clipboardData?.items ?? [])
        .find((item) => item.type.startsWith('image/'))
        ?.getAsFile()
      if (!image) return
      event.preventDefault()
      void openOrderFromVehiclePhoto(image)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [chatMode, openOrderFromVehiclePhoto])

  // bulk arrival
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkSupplier, setBulkSupplier] = useState('')
  const [bulkItems, setBulkItems] = useState<any[]>([])
  const [bulkSelected, setBulkSelected] = useState<Set<string>>(new Set())
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([])
  const orderCacheRef = useRef(new BoundedCache<string, { rows: CustomerOrder[]; hasMore: boolean }>(12))
  const orderLoadRequestRef = useRef(0)
  const chatLoadRequestRef = useRef(0)
  const refreshOrdersRef = useRef(() => {})

  // ── завантаження чатів ──
  const loadChats = useCallback(async () => {
    if (!chatMode || offlineMode) { setChats([]); setLoadingChats(false); return }
    const request = ++chatLoadRequestRef.current
    try {
      const r = await api.get<{ data: Chat[] }>('/api/v1/chats', { silent: true, timeoutMs: ORDERS_READ_TIMEOUT_MS })
      if (request === chatLoadRequestRef.current) setChats((r.data ?? []).filter((chat) => chat.channel.platform === 'telegram'))
    } catch { /* background read; preserve the current list */ }
    finally { if (request === chatLoadRequestRef.current) setLoadingChats(false) }
  }, [chatMode, offlineMode])
  useEffect(() => {
    if (!chatMode || offlineMode) {
      setChats([])
      setLoadingChats(false)
      return
    }
    setLoadingChats(true)
    const poller = createReadPoller({ read: loadChats, intervalMs: 5000,
      canRead: () => !isDesktopAccessLocked() && document.visibilityState !== 'hidden' })
    poller.wake()
    document.addEventListener('visibilitychange', poller.wake)
    return () => { chatLoadRequestRef.current++; poller.stop(); document.removeEventListener('visibilitychange', poller.wake) }
  }, [chatMode, offlineMode, loadChats])

  // ── завантаження замовлень за вкладкою ──
  const loadOrders = useCallback(async (showLoading = true) => {
    const requestId = ++orderLoadRequestRef.current
    if (searchPending) return
    const scope = orderListScope(tab, chatMode, query, listSort, listDay)
    const cacheKey = JSON.stringify([offset, scope])
    const cached = orderCacheRef.current.get(cacheKey)
    if (cached || showLoading) {
      setOrders(cached?.rows ?? [])
      setHasMoreOrders(cached?.hasMore ?? false)
    }
    setLoadingOrders(showLoading || !cached)
    try {
      const response = await orderApi.list(offset, { silent: true, timeoutMs: ORDERS_READ_TIMEOUT_MS }, 50, scope)
      if (requestId !== orderLoadRequestRef.current) return
      const next = response.data ?? []
      if (next.length === 0 && offset > 0) {
        const fallback = jumpReturnOffset.current ?? Math.max(0, offset - 50)
        jumpReturnOffset.current = null
        setView(previous => ({ ...previous, offset: Math.min(fallback, Math.max(0, offset - 50)) }))
        return
      }
      jumpReturnOffset.current = null
      orderCacheRef.current.set(cacheKey, {rows: next, hasMore: response.meta?.has_more ?? false})
      setHasMoreOrders(response.meta?.has_more ?? false)
      setVerifiedSearch(query)
      setOrders(next)
    } catch (error) {
      if (requestId === orderLoadRequestRef.current && showLoading) {
        setVerifiedSearch('')
        toast.error(getErrorMessage(error, 'Помилка завантаження замовлень'))
      }
    } finally {
      if (requestId === orderLoadRequestRef.current) setLoadingOrders(false)
    }
  }, [tab, offset, searchPending, query, chatMode, setView, listSort, listDay])
  // 23.11.2026 (план C1): каса надіслала нові дані — перша сторінка замовлень оновлюється тихо, без «завантаження».
  const dataRevision = useWebDataRevision()
  const ordersLoadRef = useRef(loadOrders)
  useEffect(() => { ordersLoadRef.current = loadOrders }, [loadOrders])
  const ordersOffsetRef = useRef(offset)
  useEffect(() => { ordersOffsetRef.current = offset }, [offset])
  useEffect(() => { if (dataRevision > 0 && ordersOffsetRef.current === 0) void ordersLoadRef.current(false) }, [dataRevision])
  useEffect(() => {
    let initial = true
    const poller = createReadPoller({ read: async () => { const first = initial; initial = false; await loadOrders(first) }, intervalMs: 15_000,
      canRead: () => !isDesktopAccessLocked() && document.visibilityState !== 'hidden' })
    refreshOrdersRef.current = poller.wake
    poller.wake()
    document.addEventListener('visibilitychange', poller.wake)
    window.addEventListener('forsage:desktop-access-changed', poller.wake)
    return () => {
      orderLoadRequestRef.current += 1
      poller.stop()
      document.removeEventListener('visibilitychange', poller.wake)
      window.removeEventListener('forsage:desktop-access-changed', poller.wake)
    }
  }, [loadOrders])
  useEffect(() => {
    const refreshFromLocalPull = () => {
      orderCacheRef.current.clear()
      refreshOrdersRef.current()
    }
    window.addEventListener('forsage:desktop-sync-completed', refreshFromLocalPull)
    return () => window.removeEventListener('forsage:desktop-sync-completed', refreshFromLocalPull)
  }, [loadOrders])

  // ── постачальники (для масового приймання) ──
  useEffect(() => {
    supplierApi.list({ per_page: 200 })
      .then((r) => setSuppliers(uniqueNamed(r.data ?? [])))
      .catch(() => {})
  }, [])

  // ── автовибір чату з URL ?chat_id= ──
  useEffect(() => {
    if (!urlChatId) return
    const found = chats.find((c) => c.id === urlChatId)
    if (found && (selection?.kind !== 'chat' || selection.id !== found.id)) {
      setSelection({ kind: 'chat', id: found.id })
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete('chat_id')
        return next
      }, { replace: true })
    }
  }, [urlChatId, chats, selection, setSearchParams])

  // ── повідомлення для активного чату ──
  const activeChatId = selection?.kind === 'chat' ? selection.id : null
  useEffect(() => {
    if (!chatMode || offlineMode || !activeChatId) { setMessages([]); return }
    const poller = createReadPoller({
      read: () => api.get<{ data: Message[] }>(`/api/v1/chats/${activeChatId}/messages`, { silent: true, timeoutMs: ORDERS_READ_TIMEOUT_MS }),
      onData: r => setMessages(r.data ?? []), intervalMs: 2000,
      canRead: () => !isDesktopAccessLocked() && document.visibilityState !== 'hidden',
    })
    poller.wake()
    document.addEventListener('visibilitychange', poller.wake)
    return () => {
      poller.stop()
      document.removeEventListener('visibilitychange', poller.wake)
    }
  }, [activeChatId, chatMode, offlineMode])

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  // ── фільтрація ──
  const chatsShown = chatMode

  const filteredOrders = useMemo(() => {
    // У режимі «Чат-боти» показуємо неоформлені запити (чернетки) поряд із самими чатами
    if (chatMode) return orders.filter(isDraft)
    if (searchPending) return []
    if (searching) {
      const statuses = new Set(SEARCHABLE_ORDER_STATUSES.split(','))
      return orders.filter(o => statuses.has(o.status))
    }
    return orders.filter((o) => {
      if (tab === 'bots')      return false
      if (tab === 'all')       return true
      if (tab === 'open')      return !isTerminalOrderStatus(o.status)
      if (tab === 'drafts')    return isDraft(o)
      if (tab === 'active')    return isWorkOrderStatus(o.status)
      if (tab === 'ready')     return isReadyOrderStatus(o.status)
      if (tab === 'completed') return isCompletedOrderStatus(o.status)
      if (tab === 'canceled')  return o.status === 'canceled'
      return true
    })
  }, [orders, tab, chatMode, searching, searchPending])

  const sq = search.toLowerCase().trim()

  const displayChats = useMemo(() => {
    if (!chatsShown) return [] as Chat[]
    const list = !sq ? chats : chats.filter((c) =>
      chatLabel(c).toLowerCase().includes(sq) ||
      (c.customer?.phone?.includes(sq) ?? false),
    )
    return [...list].sort((a, b) => (b.unread_count - a.unread_count) ||
      (new Date(b.last_message_at ?? 0).getTime() - new Date(a.last_message_at ?? 0).getTime()))
  }, [chats, chatsShown, sq])

  const displayOrders = useMemo(() => {
    // The main PC already matched the entire order before pagination. Only
    // chat mode needs a local text filter for the loaded draft requests.
    if (!sq || searching) return filteredOrders
    return filteredOrders.filter(o => orderMatchesListSearch(o, sq))
  }, [filteredOrders, sq, searching])

  // ── похідні: вибраний чат/замовлення ──
  const selectedChat = selection?.kind === 'chat' ? chats.find((c) => c.id === selection.id) ?? null : null
  const selectedOrder = selection?.kind === 'order' ? orders.find((o) => o.id === selection.id) ?? null : null
  // ── статистика ──
  const stats = useMemo(() => ({
    drafts:    orders.filter(isDraft).length,
    active:    orders.filter((o) => isWorkOrderStatus(o.status)).length,
    ready:     orders.filter((o) => isReadyOrderStatus(o.status)).length,
    completed: orders.filter((o) => isCompletedOrderStatus(o.status)).length,
  }), [orders, chats])

  const TABS: Array<{ id: Tab; label: string; count: number; accent?: boolean }> = chatMode
    ? [
        { id: 'bots', label: 'Усі чати', count: chats.length },
      ]
    : [
        { id: 'all',       label: 'Усі',       count: filteredOrders.length },
        { id: 'drafts',    label: 'Чернетки',  count: stats.drafts },
        { id: 'active',    label: 'В роботі',  count: stats.active },
        { id: 'ready',     label: 'До видачі', count: stats.ready, accent: true },
        { id: 'completed', label: 'Завершені', count: stats.completed },
      ]

  // ── дії ──
  async function doSend() {
    if (!selectedChat || !input.trim()) return
    const text = input.trim()
    setSending(true); setInput('')
    try {
      await api.post(`/api/v1/chats/${selectedChat.id}/send`, { text }, undefined, { silent: true, timeoutMs: ORDERS_WRITE_TIMEOUT_MS })
      setMessages((p) => [...p, {
        id: Date.now().toString(), chat_id: selectedChat.id,
        sender_type: 'manager', text, created_at: new Date().toISOString(),
      }])
    } catch (error) { toast.error(getErrorMessage(error, 'Помилка відправлення')) }
    finally { setSending(false); composerRef.current?.focus() }
  }

  async function resolveChat(chat: Chat) {
    if (!confirm('Закрити чат? Нові повідомлення створять новий чат.')) return
    try {
      await api.patch(`/api/v1/chats/${chat.id}/resolve`, {}, { silent: true, timeoutMs: ORDERS_WRITE_TIMEOUT_MS })
      toast.success('Чат закрито')
      setSelection(null)
      loadChats()
    } catch (error) { toast.error(getErrorMessage(error, 'Помилка закриття чату')) }
  }

  function handleCustomerLinked(_customerId: string) {
    loadChats(); loadOrders()
  }

  async function changeOrderStatus(orderId: string, status: string, callbackAt?: string | null) {
    if (statusChangeLock.current) return
    statusChangeLock.current = true
    setStatusChangeBusy(true)
    orderCacheRef.current.clear()
    try {
      const response = await orderApi.updateStatus(orderId, status as any, callbackAt, { silent: true, expected_updated_at: orders.find(row=>row.id===orderId)?.updated_at })
      if ((status === 'called' || status === 'no_answer') && (response.data?.id !== orderId || response.data.status !== status)) {
        throw new Error('Не отримано підтвердження дзвінка. Перевірте стан замовлення.')
      }
      orderCacheRef.current.clear()
      setOrders((current) => current.map((order) => order.id === orderId ? { ...order, ...response.data } : order))
      toast.success(status === 'called' || status === 'no_answer' ? contactOutcomeLabel(status) : 'Статус змінено')
      setCallbackModal(null)
      await ordersLoadRef.current(false)
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не вдалося змінити статус'))
      await ordersLoadRef.current(false)
    } finally { statusChangeLock.current = false; setStatusChangeBusy(false) }
  }

  function handleConfirmCallback() {
    if (!callbackModal) return
    const dt = new Date(`${callbackDate}T${callbackTime}`)
    if (isNaN(dt.getTime())) {
      toast.error('Вкажіть коректну дату та час')
      return
    }
    changeOrderStatus(callbackModal.orderId, callbackModal.status, dt.toISOString())
  }

  async function updateItemStatus(orderId: string, itemId: string, status: string) {
    try {
      await orderApi.updateItemStatus(orderId, itemId, status as any, { silent: true })
      toast.success('Статус змінено')
      loadOrders()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося змінити статус позиції')) }
  }

  function openOrderPaymentInPos(order: CustomerOrder) {
    const searchValue = order.order_number ? String(order.order_number) : order.id
    navigate(`/pos?order=${encodeURIComponent(searchValue)}`)
  }

  const [cancelingOrder, setCancelingOrder] = useState(false)
  async function handleCancel(order: CustomerOrder) {
    if (cancelingOrder) return
    setCancelingOrder(true)
    try {
      await orderApi.cancel(order.id, false, null, true, { silent: true })
      toast.success(orderPaidAmount(order) > 0
        ? 'Замовлення скасовано. Перевірте кошти й бонуси в картці клієнта.'
        : 'Замовлення скасовано')
      setCancelModal(null)
      loadOrders()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося скасувати замовлення')) }
    finally { setCancelingOrder(false) }
  }

  // Register the customer's order; supply progress is tracked separately per item.
  async function handleQuickOrder(order: CustomerOrder) {
    if (quickDraftList(order)!==null) {viewNavigation.open('/orders/'+order.id+'/edit');return}
    if (isQuickDraft(order)) return viewNavigation.open('/orders/new?draftId=' + order.id)
    try {
      // 11.12.2026: те саме правило, що й у бланку, — без закупки не оформлюємо (orderQuickRegister.ts).
      const refusal = await quickRegisterOrder(order, canSeePurchase, id => orderApi.updateStatus(id, 'new', undefined, { silent: true }))
      if (refusal) { toast.error(refusal); return }
      toast.success(`${formatOrderNo(order)} — оформлено`)
      loadOrders()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося оформити в замовлення')) }
  }

  async function handleDeleteOrder(order: CustomerOrder) {
    const label = formatOrderNo(order)
    const client = order.customer?.full_name ?? order.customer?.phone ?? 'без клієнта'
    if (!confirm(`Видалити ${label} (${client}) зі списку?\n\nДія буде записана в журнал. Фінансові документи та історія залишаться збереженими.`)) return
    try {
      await orderApi.delete(order.id, { silent: true })
      if (selection?.kind === 'order' && selection.id === order.id) setSelection(null)
      toast.success(`${label} видалено зі списку`)
      await loadOrders()
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не вдалося видалити замовлення'))
    }
  }

  async function loadBulkItems() {
    if (!bulkSupplier) return
    try {
      const { data } = await orderApi.pendingItems(bulkSupplier, { silent: true })
      setBulkItems(data)
      setBulkSelected(new Set(data.map((i: any) => i.id)))
    } catch (error) { toast.error(getErrorMessage(error, 'Помилка завантаження')) }
  }

  async function handleBulkArrival() {
    if (bulkSelected.size === 0) { toast.error('Виберіть позиції'); return }
    try {
      await orderApi.bulkArrival([...bulkSelected], { silent: true })
      toast.success(`Прийнято ${bulkSelected.size} позицій`)
      setBulkOpen(false); setBulkItems([]); setBulkSupplier('')
      loadOrders()
    } catch (error) { toast.error(getErrorMessage(error, 'Не вдалося прийняти позиції')) }
  }

  // ── рендер ──
  return (
    <div className="app-shell flex bg-gray-100 overflow-hidden">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* Mobile backdrop for sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-20 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <OrderLanNotice />
        {/* шапка */}
        <header className="bg-white border-b border-gray-100 px-3 md:px-6 py-2 md:py-3.5 min-h-[58px] flex flex-wrap items-center justify-between shrink-0 gap-1 md:gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button className="md:hidden shrink-0 size-11 inline-flex items-center justify-center -ml-2 rounded-lg text-gray-500 hover:bg-gray-100 transition-colors"
              onClick={() => setSidebarOpen(true)} aria-label="Меню">
              <Menu size={20} />
            </button>
            {selection ? (
              <button onClick={() => setSelection(null)}
                className="md:hidden shrink-0 text-gray-400 hover:text-gray-600 transition-colors text-xl leading-none"
                aria-label="Повернутися до списку"
                title="Повернутися до списку">
                ←
              </button>
            ) : null}
            <h1 className="font-semibold text-gray-900 text-base md:text-lg leading-tight truncate">{chatMode ? 'Чат-боти' : 'Замовлення'}</h1>
          </div>
          {!chatMode && (
          <div className="ml-auto flex flex-wrap items-center gap-1 md:gap-2">
            <OrderVinPhotoButton loading={vehiclePhotoLoading} onPhoto={openOrderFromVehiclePhoto} />
            <button type="button" title="Створити чернетку" data-order-new-draft data-quick-draft-new
              className="h-11 md:h-9 rounded-lg border border-slate-200 bg-white px-2 md:px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              onClick={() => viewNavigation.open('/quotes/new')}>Чернетка</button>
            <OrderNewButton onOpen={() => viewNavigation.open('/orders/new')} />
          </div>
          )}
        </header>

        {/* робоча площина */}
        <div className="flex-1 flex min-h-0 min-w-0">
          {tab === 'bots' ? (
            <>

          {/* ── Ліва панель — на мобільному на всю ширину ── */}
          <aside className={`w-full md:w-80 shrink-0 border-r border-gray-200 bg-white flex flex-col ${selection ? 'hidden md:flex' : 'flex'}`}>
            <div className="px-3 pt-3 pb-2 border-b border-gray-100 space-y-2">
              {/* 05.12.2026 (власник: «вибір — випадаючим меню»): ряд кнопок, що прокручувався вбік, — один список. */}
              <OptionSelect value={tab} options={TABS} onChange={setTab} label="Які замовлення показати" className="w-full" data-orders-list-tabs />
              <div className="relative flex items-center gap-1">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)}
                  placeholder="Пошук..."
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg pl-7 pr-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-300" />
              </div>
            </div>

            {/* список */}
            <div className="flex-1 overflow-y-auto">
              {chatsShown && displayChats.length > 0 && (
                <>
                  <p className="px-3 pt-3 pb-1 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                    Чати ({displayChats.length})
                  </p>
                  {displayChats.map((c) => (
                    <ChatRow key={c.id} chat={c}
                      active={selection?.kind === 'chat' && selection.id === c.id}
                      onClick={() => setSelection({ kind: 'chat', id: c.id })} />
                  ))}
                </>
              )}
              {displayOrders.length > 0 && (
                <>
                  {chatsShown && displayChats.length > 0 && (
                    <p className="px-3 pt-3 pb-1 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                      Ліди — запити ({displayOrders.length})
                    </p>
                  )}
                  {displayOrders.map((o) => (
                    <OrderRow key={o.id} order={o}
                      active={selection?.kind === 'order' && selection.id === o.id}
                      onClick={() => setSelection({ kind: 'order', id: o.id })} />
                  ))}
                </>
              )}
              {loadingChats && loadingOrders ? (
                <p className="p-6 text-center text-sm text-gray-400">Завантаження...</p>
              ) : displayChats.length === 0 && displayOrders.length === 0 && (
                <div className="flex flex-col items-center justify-center h-48 text-center px-4">
                  <ClipboardList size={28} className="text-gray-200 mb-2" />
                  <p className="text-gray-400 text-xs">Немає записів у цьому розділі</p>
                </div>
              )}
            </div>
          </aside>

          {/* ── Середня панель — на мобільному тільки коли вибрано ── */}
          <div className={`flex-1 flex flex-col min-w-0 bg-white ${!selection ? 'hidden md:flex' : 'flex'}`}>
            {selectedChat ? (
              <>
                {/* шапка чату */}
                <div className="px-3 md:px-5 py-3 border-b border-gray-200 flex items-center gap-3 shrink-0">
                  <button onClick={() => setSelection(null)}
                    className="md:hidden shrink-0 text-gray-400 hover:text-gray-600 w-8 h-8 flex items-center justify-center rounded-lg hover:bg-gray-100 -ml-1"
                    title="Назад">
                    ←
                  </button>
                  <div className="relative shrink-0">
                    <div className="w-10 h-10 rounded-full bg-gradient-to-br from-gray-200 to-gray-300 flex items-center justify-center text-base font-bold text-gray-600">
                      {avatarLetter(selectedChat)}
                    </div>
                    <span className={`absolute -bottom-0.5 -right-0.5 ${PLATFORM_COLORS[selectedChat.channel.platform] ?? 'bg-gray-400'} text-white text-[9px] font-bold px-1 py-0.5 rounded`}>
                      {PLATFORM_LABELS[selectedChat.channel.platform] ?? 'MSG'}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-gray-900 text-base leading-tight truncate">{chatLabel(selectedChat)}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {selectedChat.customer?.phone ?? `ID: ${selectedChat.platform_chat_id}`}
                      {!selectedChat.customer && <span className="text-orange-400 ml-2">● Клієнта не прив'язано</span>}
                    </p>
                  </div>
                    <button onClick={() => setShowCustPanelMobile(true)}
                      className="lg:hidden text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
                      title="Картка клієнта">
                      <User size={18} />
                    </button>
                    <button onClick={() => resolveChat(selectedChat)}
                      className="text-gray-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-red-50 transition-colors" title="Закрити чат">
                      🔒
                    </button>
                </div>

                {/* повідомлення */}
                <div className="flex-1 overflow-y-auto px-3 md:px-5 py-3 md:py-5 space-y-2"
                  style={{ background: 'linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%)' }}>
                  {messages.length === 0 ? (
                    <div className="flex items-center justify-center h-full">
                      <p className="text-gray-400 text-sm">Немає повідомлень</p>
                    </div>
                  ) : messages.map((msg, idx) => {
                    const isCustomer = msg.sender_type === 'customer'
                    const isBot = msg.sender_type === 'bot'
                    const prev = idx > 0 ? messages[idx - 1] : null
                    const showTime = !prev || new Date(msg.created_at).getTime() - new Date(prev.created_at).getTime() > 5 * 60_000
                    return (
                      <div key={msg.id}>
                        {showTime && (
                          <div className="flex justify-center my-3">
                            <span className="text-[11px] text-gray-400 bg-white px-3 py-1 rounded-full shadow-sm border border-gray-100">
                              {formatDateTime(msg.created_at)}
                            </span>
                          </div>
                        )}
                        <div className={`flex ${isCustomer ? 'justify-start' : 'justify-end'}`}>
                          <div className={`max-w-[85%] md:max-w-[72%] px-3 md:px-4 py-2.5 text-[15px] leading-relaxed shadow-sm break-all ${
                            isCustomer
                              ? 'bg-white text-gray-800 rounded-2xl rounded-tl-sm border border-gray-100'
                              : isBot
                                ? 'bg-yellow-50 text-gray-700 italic border border-yellow-200 rounded-2xl'
                                : 'bg-yellow-400 text-gray-900 rounded-2xl rounded-tr-sm'
                          }`}>
                            <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                  <div ref={messagesEndRef} />
                </div>

                {/* композер */}
                <form onSubmit={(e) => { e.preventDefault(); doSend() }}
                  className="px-3 md:px-5 py-3 md:py-4 border-t border-gray-200 bg-white flex gap-3 items-end shrink-0 pb-safe">
                  <input ref={composerRef} value={input} onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend() } }}
                    placeholder="Написати повідомлення..."
                    className="flex-1 min-w-0 bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 text-[15px] focus:outline-none focus:ring-2 focus:ring-yellow-400" />
                  <button type="submit" disabled={sending || !input.trim()}
                    className="bg-yellow-400 hover:bg-yellow-300 disabled:opacity-40 text-gray-900 font-bold rounded-2xl w-12 h-12 flex items-center justify-center shrink-0 transition-colors shadow-sm">
                    <Send size={18} />
                  </button>
                </form>
              </>
            ) : selectedOrder ? (
              <OrderInlineView order={selectedOrder} now={now}
                onOpenFull={() => viewNavigation.open('/orders/' + selectedOrder.id)}
                onEditDraft={() => viewNavigation.open(orderEditPath(selectedOrder))}
                onOpenChat={(chatId) => navigate('/chats?chat_id=' + encodeURIComponent(chatId))}
                onChangeStatus={(s) => changeOrderStatus(selectedOrder.id, s)}
                contactDisabled={statusChangeBusy}
                onItemStatus={(itemId, s) => updateItemStatus(selectedOrder.id, itemId, s)}
                onPay={() => openOrderPaymentInPos(selectedOrder)}
                onHandedOver={() => { orderCacheRef.current.clear(); void loadOrders(false) }}
                onCancel={() => setCancelModal(selectedOrder)}
                onRepeat={() => startRepeatOrder(selectedOrder, viewNavigation.open)}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <MessageSquare size={48} className="text-gray-200 mx-auto mb-4" />
                  <p className="text-gray-500 text-base font-medium">Виберіть запис зі списку</p>
                  <p className="text-gray-400 text-sm mt-1">Чат або замовлення відкриється тут</p>
                </div>
              </div>
            )}
          </div>

          {/* ── Права панель (тільки для чату) — відображається тільки на великих екранах ── */}
          {selectedChat && (
            <div className="hidden lg:block">
              <CustomerPanel chat={selectedChat} messages={messages} onCustomerLinked={handleCustomerLinked} />
            </div>
          )}
            </>
          ) : tab === 'drafts' ? (
            <DraftsGrid
              statusTab={tab}
              onStatusTab={setTab}
              search={search}
              setSearch={setSearch}
              orders={searchPending ? [] : orders}
              loading={loadingOrders || searchPending}
              onLoad={loadOrders}
              writeTimeoutMs={ORDERS_WRITE_TIMEOUT_MS}
              offset={offset}
              onPrevPage={() => setOffset(Math.max(0, offset - 50))}
              onNextPage={() => setOffset(offset + 50)}
              onPage={jumpToPage}
              hasMore={hasMoreOrders && !searchPending}
            />
          ) : (
            <OrdersTable 
              orders={displayOrders} 
              loading={loadingOrders || searchPending}
              verifiedSearch={verifiedSearch}
              search={search}
              setSearch={setSearch} 
              offset={offset}
              onPrevPage={() => setOffset(Math.max(0, offset - 50))}
              onNextPage={() => setOffset(offset + 50)}
              onPage={jumpToPage}
              hasMore={hasMoreOrders && !searchPending}
              onQuickView={(o) => viewNavigation.open(isQuickDraft(o) ? '/quotes/'+o.id : '/orders/' + o.id + (quickDraftList(o)!==null && !o.lan_sync ? '/edit' : ''))}
              onQuickOrder={handleQuickOrder}
              onDelete={handleDeleteOrder}
              canDelete={role === 'owner' || role === 'admin'}
              statusTab={tab}
              onStatusTab={setTab}
              onReload={() => loadOrders(false)}
              onContactStatus={changeOrderStatus}
              sort={listSort} day={listDay} onSort={setListSort} onDay={setListDay}
            />
          )}
        </div>
      </div>

      {/* ── Модал скасування ── */}
      <Modal open={!!cancelModal} onClose={() => { if (!cancelingOrder) setCancelModal(null) }} title="Скасувати замовлення" size="sm">
        {cancelModal && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              {cancellationText(cancelModal)}
            </p>
            <div className="flex gap-3">
              <Button loading={cancelingOrder} onClick={() => handleCancel(cancelModal)} className="flex-1 bg-red-600 hover:bg-red-700 text-white">Скасувати замовлення</Button>
              <Button variant="secondary" disabled={cancelingOrder} onClick={() => setCancelModal(null)}>Назад</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Модал масового приймання ── */}
      <Modal open={bulkOpen} onClose={() => setBulkOpen(false)} title="📥 Масове приймання" size="lg">
        <div className="space-y-4">
          <div className="flex gap-2">
            <select value={bulkSupplier} onChange={(e) => setBulkSupplier(e.target.value)}
              className="flex-1 border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent">
              <option value="">— Виберіть постачальника —</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <Button size="sm" onClick={loadBulkItems}>Показати</Button>
          </div>
          {bulkItems.length > 0 && (
            <>
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-600">Знайдено {bulkItems.length} позицій</span>
                <button onClick={() => {
                  if (bulkSelected.size === bulkItems.length) setBulkSelected(new Set())
                  else setBulkSelected(new Set(bulkItems.map((i: any) => i.id)))
                }} className="text-blue-600 hover:text-blue-800 text-xs font-medium">
                  {bulkSelected.size === bulkItems.length ? 'Скасувати вибір' : 'Вибрати всі'}
                </button>
              </div>
              <div className="max-h-60 overflow-y-auto space-y-1 border border-gray-200 rounded-lg p-2">
                {bulkItems.map((item: any) => (
                  <label key={item.id}
                    className="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-50 rounded-lg cursor-pointer text-sm">
                    <input type="checkbox" checked={bulkSelected.has(item.id)}
                      onChange={() => {
                        const next = new Set(bulkSelected)
                        if (next.has(item.id)) next.delete(item.id); else next.add(item.id)
                        setBulkSelected(next)
                      }}
                      className="w-4 h-4 accent-yellow-400" />
                    <div className="flex-1 min-w-0">
                      <span className="font-medium">{item.name}</span>
                      {item.sku && <span className="text-gray-400 text-xs ml-1">{item.sku}</span>}
                    </div>
                    <span className="text-xs text-gray-500">{item.order?.customer?.full_name ?? ''}</span>
                  </label>
                ))}
              </div>
              <Button onClick={handleBulkArrival} className="w-full">
                ✅ Прийняти {bulkSelected.size} позицій
              </Button>
            </>
          )}
        </div>
      </Modal>

      {/* Мобільний Drawer для картки клієнта */}
      {selectedChat && showCustPanelMobile && (
        <div className="fixed inset-0 z-40 lg:hidden">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowCustPanelMobile(false)} />
          {/* Content */}
          <div className="absolute right-0 top-0 bottom-0 w-80 max-w-[90%] bg-gray-50 shadow-xl flex flex-col animate-in slide-in-from-right duration-200 z-50">
            <div className="flex items-center justify-between p-4 border-b bg-white">
              <span className="font-bold text-gray-900">Картка клієнта</span>
              <button
                onClick={() => setShowCustPanelMobile(false)}
                className="text-gray-400 hover:text-gray-600 p-1"
                aria-label="Закрити картку клієнта"
                title="Закрити"
              >
                <X size={20} />
              </button>
            </div>
            <div className="flex-grow overflow-y-auto min-h-0">
              <CustomerPanel chat={selectedChat} messages={messages} onCustomerLinked={handleCustomerLinked} />
            </div>
          </div>
        </div>
      )}

      {/* Модал планування передзвону (P2 Fix 14) */}
      <Modal
        open={callbackModal !== null}
        onClose={() => setCallbackModal(null)}
        title="Запланувати передзвон"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            Ви переводите замовлення в статус "${callbackModal?.status === 'called' ? 'Повідомлено' : 'Не відповів'}". 
            Вкажіть дату та час для повторного контакту.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Дата"
              type="date"
              value={callbackDate}
              onChange={(e) => setCallbackDate(e.target.value)}
            />
            <Input
              label="Час"
              type="time"
              value={callbackTime}
              onChange={(e) => setCallbackTime(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button onClick={handleConfirmCallback} className="flex-1">
              📅 Запланувати
            </Button>
            <Button
              variant="secondary"
              onClick={() => changeOrderStatus(callbackModal!.orderId, callbackModal!.status, null)}
              className="flex-1"
            >
              Пропустити
            </Button>
          </div>
        </div>
      </Modal>

    </div>
  )
}
