import { useEffect, useState, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { Trash2, Plus, Copy, ClipboardList } from 'lucide-react'
import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'
import { useAuthStore } from '@/stores/authStore'
import { customerApi } from './customerApi'
import type { CustomerOrder } from '@/features/orders/orderApi'
import { readOrderHistoryPage } from '@/features/orders/orderHistoryPage'
import { customerVehiclesApi } from './customerVehiclesApi'
import CustomerNotes from './CustomerNotes'
import CustomerPreferences from './CustomerPreferences'
import { startRepeatOrder, formatOrderNo } from '@/features/orders/orderActions'
import { canUseOrderCash } from '@/features/orders/orderUx'
import { posCustomerMoneyApi } from '@/features/pos/posCustomerMoneyApi'
import { CustomerBalances } from './CustomerBalances'
import { DebtEditor } from './DebtEditor'
import { useDebtAccess } from './useDebtAccess'
import { customerCashPath } from './customerUi'
import { CustomerHistory, type ShowCustomerHistory } from './CustomerHistory'
import { CustomerMergeButton } from './CustomerMergeButton'
import { CustomerActiveOrders, activePreview, customerOrderStatus } from './CustomerActiveOrders'
import { ACTIVE_ORDER_STATUSES } from '@/features/orders/orderStatus'
import { orderPaidAmount, orderPayable } from '@/features/orders/orderMoney'
import type { Customer, CustomerVehicle } from '@/types/customer'
import { CustomerEditor } from './QuickCustomerEditModal'
import { canEditCustomerCard } from './customerEditPermissions'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { Layout } from '@/components/Layout'
import { Button, Badge, Card, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatMoney } from '@/lib/utils'


export default function CustomerDetailPage() {
  const navigation = useViewNavigation('/customers')
  const { id } = useParams<{ id: string }>()
  const role = useAuthStore((s) => s.session?.user?.app_metadata?.role as string | undefined)
  const local = Boolean(desktopBridge())
  const canEdit = local && canEditCustomerCard(role)
  const offlineMode = useAuthStore((s) => s.offlineMode)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [cars, setCars] = useState<CustomerVehicle[]>([])
  const [customerOrders, setCustomerOrders] = useState<CustomerOrder[]>([])
  const [activeOrders, setActiveOrders] = useState<CustomerOrder[]>([])
  const showHistory = useRef<ShowCustomerHistory>(null)
  const [deposit, setDeposit] = useState<{ balance: number; transactions: any[] } | null>(null)
  const [depositError, setDepositError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [revision, setRevision] = useState(0)
  const [draftState, setDraftState] = useState({ dirty: false, busy: false })
  const [historyRevision, setHistoryRevision] = useState(0)
  const debtAccess = useDebtAccess()
  const [debtAction,setDebtAction] = useState<'pay' | 'add' | null>(null)
  useEffect(() => { setDebtAction(null) }, [id, role])
  const [deleteModal, setDeleteModal] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const request = useRef(0)
  const orderBusy = useRef(false)
  const orderOffset = useRef(0)
  const leave = useUnsavedChanges(draftState.dirty, draftState.busy || deleting)

  useEffect(() => {
    if (!id) return
    const token = ++request.current
    const active = () => request.current === token
    const failed = (section: string) => (error: unknown) => {
      if (active()) setErrors((old) => ({ ...old, [section]: error instanceof Error ? error.message : 'Не вдалося завантажити' }))
    }
    setErrors({}); setLoading(true); setCustomer(null); setCars([]); setCustomerOrders([]); setActiveOrders([])
    setDeposit(null); setDepositError(''); setHasMore(false); orderOffset.current = 0
    customerApi.get(id).then(({ data }) => { if (active()) setCustomer(data) }).catch(failed('Картка'))
      .finally(() => { if (active()) setLoading(false) })
    if (!canEdit) customerVehiclesApi.list(id).then(({ data }) => { if (active()) setCars(data) }).catch(failed('Автомобілі'))
    posCustomerMoneyApi.getDeposit(id).then(({ data }) => { if (active()) setDeposit(data as typeof deposit) })
      .catch((e) => { if (active()) setDepositError(e instanceof Error ? e.message : 'Не вдалося завантажити кошти клієнта') })
    orderBusy.current = true; setOrdersLoading(true)
    readOrderHistoryPage({ customer_id: id }).then(({ data, hasMore, nextOffset, incomplete }) => {
      if (active()) {
        setCustomerOrders(data); setHasMore(hasMore); orderOffset.current = nextOffset
        const preview = activePreview(data)
        setActiveOrders(preview)
        if (!incomplete && hasMore && preview.length < 3) {
          void readOrderHistoryPage({ customer_id: id, status: ACTIVE_ORDER_STATUSES }, 0, 3).then(page => {
            if (!active()) return
            if (page.incomplete) throw Error('Не вдалося перевірити активні замовлення на головному ПК.')
            setActiveOrders(activePreview(page.data))
          }).catch(failed('Активні замовлення'))
        }
        if (incomplete) setErrors(old => ({ ...old, Замовлення: 'Зв’язку з головним ПК немає. Показано збережені замовлення; повнота історії не підтверджена.' }))
      }
    }).catch(failed('Замовлення')).finally(() => { if (active()) { orderBusy.current = false; setOrdersLoading(false) } })
    return () => { request.current++ }
  }, [id, revision, canEdit])

  async function moreOrders() {
    if (!id || orderBusy.current || !hasMore) return
    const token = request.current
    orderBusy.current = true; setOrdersLoading(true)
    try {
      const { data, hasMore, nextOffset, incomplete } = await readOrderHistoryPage({ customer_id: id }, orderOffset.current)
      if (token !== request.current) return
      setCustomerOrders((old) => Array.from(new Map([...old, ...data].map((o) => [o.id, o])).values()))
      setHasMore(hasMore); orderOffset.current = nextOffset
      setErrors(old => {
        const updated = { ...old }; delete updated.Замовлення
        if (incomplete) updated.Замовлення = 'Зв’язку з головним ПК немає. Показано збережені замовлення; повнота історії не підтверджена.'
        return updated
      })
    } catch (e) { if (token === request.current) setErrors(old => ({ ...old, Замовлення: 'Історію завантажено не повністю. ' + (e instanceof Error ? e.message : 'Не вдалося завантажити замовлення') })) }
    finally { if (token === request.current) { orderBusy.current = false; setOrdersLoading(false) } }
  }
  async function handleDelete() {
    if (!customer || deleting || draftState.busy) return
    setDeleting(true)
    try { await customerApi.delete(customer.id); toast.success('Клієнта видалено'); leave.allowLeave(); navigation.back() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Не вдалося видалити') }
    finally { setDeleting(false) }
  }
  if (loading) return <Layout title="Клієнт"><p className="p-6 text-gray-500">Завантаження картки...</p></Layout>
  if (!customer) return <Layout title="Клієнт"><p role="alert">{errors['Картка'] || 'Клієнта не знайдено'}</p><Button onClick={() => setRevision((n) => n + 1)}>Повторити</Button></Layout>

  const cardBusy = draftState.busy || draftState.dirty || deleting
  const refreshPayment = async (orderId: string) => {
    const token = request.current
    try {
      const pc = desktopBridge()
      if (!pc?.orders?.get) throw Error()
      const [row, refreshed] = await Promise.all([pc.orders.get(orderId),customerApi.get(customer.id)])
      if (token !== request.current) return
      if (!row || row.id !== orderId || row.customer_id !== customer.id || refreshed.data.id !== customer.id) throw Error()
      if (!activePreview([row]).length) {
        // A completed split may have created a new remainder order.
        setRevision(n=>n+1)
        return
      }
      // Keep the payment dialog and its recovery message mounted after a failed issue.
      setCustomer(refreshed.data)
      setHistoryRevision(n=>n+1)
      setActiveOrders(prev=>prev.map(o=>o.id===orderId?row:o))
      setCustomerOrders(prev=>prev.map(o=>o.id===orderId?row:o))
    } catch {
      if (token === request.current) setErrors(old=>({...old,Замовлення:'Звірте результат розрахунку з касою перед повтором.'}))
    }
  }
  const topIds = new Set(activeOrders.map(order => order.id))
  const otherOrders = customerOrders.filter(order => !topIds.has(order.id))
  return (
    <Layout
      onBack={navigation.back}
      title={customer.full_name?.trim() || customer.phone}
      actions={local ? <Button size="sm" disabled={draftState.busy || deleting} icon={<Plus size={15}/>}
        onClick={() => navigation.open(`/orders/new?customer_id=${customer.id}`)}>Замовлення</Button> : undefined}
    >
      <div data-customer-detail className="mx-auto w-full min-w-0 max-w-6xl space-y-3">
        {Object.keys(errors).length > 0 && <div role="alert" className="rounded-lg border border-red-200 p-3 text-sm text-red-700">
          {Object.entries(errors).map(([key, message]) => <p key={key}>{key}: {message}</p>)}
          <Button size="sm" variant="secondary" disabled={draftState.busy} onClick={() => { if (!draftState.dirty || confirm('Завантажити свіжі дані? Незбережені зміни цієї картки буде втрачено.')) setRevision((n) => n + 1) }}>Повторити завантаження</Button>
        </div>}

        <Card padding="none" className="px-3 py-3 sm:px-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <CustomerBalances customer={customer} deposit={depositError ? null : deposit?.balance}
              onDebt={desktopBridge()?.pos?.customerHistory ? () => showHistory.current?.('debt') : undefined}
              onDeposit={() => showHistory.current?.('deposit')}
              onBonus={desktopBridge()?.pos?.customerHistory ? () => showHistory.current?.('bonus') : undefined}/>
            {debtAccess.adjust && <button type="button" className="min-h-11 whitespace-nowrap px-2 text-sm font-medium text-gray-700 hover:underline disabled:opacity-50 md:min-h-9" disabled={cardBusy}
              onClick={()=>setDebtAction('add')}>Додати борг</button>}
            {customer.debt_balance > 0 && debtAccess.pay && <Button variant="secondary" className="min-h-11 md:min-h-9 !py-1.5" disabled={cardBusy} onClick={()=>setDebtAction('pay')}>Погасити борг</Button>}
            {isDesktopRuntime() && canUseOrderCash(role) && <Button size="sm" variant="secondary" disabled={draftState.busy || deleting} onClick={() => navigation.open(customerCashPath(customer.id))}>Розрахунки в касі</Button>}
          </div>
          {debtAction && <DebtEditor key={customer.id} action={debtAction} customer={customer} onClose={()=>setDebtAction(null)}
            onSaved={()=>{setDebtAction(null);setRevision(n=>n+1);showHistory.current?.('debt')}}/>}
          {depositError && <p role="alert" className="mt-2 text-sm text-red-700">{depositError}</p>}
          <CustomerActiveOrders orders={activeOrders} open={navigation.open}
            payment={desktopBridge()?.orders?.addPayment ? {customerId:customer.id,refresh:refreshPayment}:undefined}
            repeat={local ? order => startRepeatOrder(order, navigation.open) : undefined}
            busy={cardBusy} />
        </Card>

        {canEdit ? <CustomerEditor
          key={customer.id + ':' + revision}
          customer={customer}
          open
          inline
          onClose={navigation.back}
          onDraftStateChange={setDraftState}
          onRefresh={() => setRevision(n => n + 1)}
          onSaved={(updated) => { setCustomer(updated); setHistoryRevision((value) => value + 1) }}
        /> : <Card padding="sm">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2 lg:col-span-1">
              <p className="text-xs text-gray-400 mb-0.5">Телефон</p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`tel:${customer.phone}`}
                  className="font-mono text-lg font-extrabold text-blue-600 hover:underline sm:text-xl"
                  title="Подзвонити"
                >
                  {customer.phone}
                </a>
                <button
                  type="button"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 text-xs font-semibold text-gray-600 hover:border-yellow-300 hover:bg-yellow-50"
                  title="Копіювати телефон"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(customer.phone)
                      toast.success('Телефон скопійовано')
                    } catch {
                      toast.error('Не вдалося скопіювати телефон')
                    }
                  }}
                >
                  <Copy size={14} /> Копіювати
                </button>
              </div>
            </div>
            {customer.email && <div>
              <p className="text-sm text-gray-600 mb-0.5">Email</p>
              <p className="break-all text-sm text-gray-800">{customer.email}</p>
            </div>}
            {customer.birth_date && <div>
              <p className="text-sm text-gray-600 mb-0.5">Дата народження</p>
              <p className="text-sm font-medium text-gray-800">
                {customer.birth_date.slice(0, 10).split('-').reverse().join('.')}
              </p>
            </div>}
          </div>

          <div className="grid grid-cols-2 gap-4 mt-3 pt-3 border-t border-gray-100">
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Статус клієнта</p>
              <p className="text-sm font-semibold text-gray-900">
                {customer.client_status === 'sto' ? 'СТО' : 'Звичайний клієнт'}
              </p>
            </div>
          </div>
          {customer.primary_vin && <p className="mt-2 break-all font-mono text-sm">VIN · {customer.primary_vin}</p>}

          {customer.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {customer.tags.map((t) => <Badge key={t} color="blue">{t}</Badge>)}
            </div>
          )}
          {customer.notes && (
            <div className="mt-3 pt-3 border-t border-gray-100">
              <p className="text-xs text-gray-400 mb-0.5">Примітки</p>
              <p className="break-words whitespace-pre-line text-sm text-gray-700">{customer.notes}</p>
            </div>
          )}
        </Card>}

        {!canEdit && <Card>
          <div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">Автомобілі ({cars.length})</h3></div>
          {errors['Автомобілі'] ? <p role="alert" className="text-red-700">{errors['Автомобілі']}</p> : cars.length === 0 ? <p className="text-sm text-gray-500">Автомобілі ще не додані</p> : <div className="grid gap-3 md:grid-cols-2">{cars.map((car) => <div key={car.id} className="rounded-lg border p-3">
            <p className="font-semibold">{car.brand} {car.model} {car.year || ''}</p>
            <p className="break-all font-mono text-sm">{car.vin || 'VIN не вказано'}</p>
            {car.notes && <p className="mt-1 text-sm text-gray-500">{car.notes}</p>}
          </div>)}</div>}
        </Card>}

        {/* Замовлення клієнта */}
        {(otherOrders.length > 0 || (!activeOrders.length && (ordersLoading || errors.Замовлення))) && <Card padding="none">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ClipboardList size={16} className="text-gray-400" />
              <h3 className="font-semibold text-gray-800 text-sm">{hasMore || errors.Замовлення ? 'Завантажено замовлень' : 'Замовлення'} ({customerOrders.length})</h3>
            </div>
          </div>
          {ordersLoading && customerOrders.length === 0 ? (
            <p className="px-6 py-6 text-center text-gray-400 text-sm">Завантаження замовлень…</p>
          ) : customerOrders.length === 0 ? (
            <p className="px-6 py-6 text-center text-gray-400 text-sm">{errors['Замовлення'] ? 'Замовлення не завантажені' : 'Замовлень ще немає'}</p>
          ) : (
            <div className="divide-y divide-gray-50">
              {otherOrders.map(o => {
                const isDraft = o.items?.some((item: { is_draft_note?: boolean }) => item.is_draft_note)
                const statusColor: Record<string, string> = {
                  lead: 'bg-blue-100 text-blue-700', new: 'bg-gray-100 text-gray-600',
                  in_progress: 'bg-yellow-100 text-yellow-700', ready: 'bg-green-100 text-green-700',
                  completed: 'bg-green-100 text-green-700', canceled: 'bg-red-100 text-red-700',
                }
                return (
                  <div
                    key={o.id}
                    className="flex w-full flex-col gap-2 px-4 py-3 text-sm transition-colors hover:bg-gray-50 md:flex-row md:items-center md:justify-between"
                  >
                    <button
                      onClick={() => navigation.open(`/orders/${o.id}`)}
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left"
                    >
                      <span className={`text-sm px-2 py-0.5 rounded-full font-medium shrink-0 ${statusColor[o.status] ?? 'bg-gray-100 text-gray-500'}`}>
                        {isDraft ? 'Чернетка' : customerOrderStatus(o)}
                      </span>
                      <span className="break-all font-mono text-xs text-gray-500">
                        {formatOrderNo(o)}
                      </span>
                      {o.vehicle_info?.make && (
                        <span className="min-w-0 break-words text-xs text-gray-500">
                          {o.vehicle_info.make} {o.vehicle_info.model}
                        </span>
                      )}
                    </button>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                      {o.total_amount > 0 && (
                        <span className="font-semibold text-gray-900">{formatMoney(orderPayable(o))}</span>
                      )}
                      <span className="text-sm text-emerald-700">Сплачено: {formatMoney(orderPaidAmount(o))}</span>
                      <span className="text-gray-500 text-xs">{new Date(o.created_at).toLocaleDateString('uk-UA')}</span>
                      {local && !isDraft && o.items?.length > 0 && (
                        <button
                          disabled={draftState.busy || draftState.dirty || deleting}
                          onClick={() => startRepeatOrder(o, navigation.open)}
                          className="text-gray-400 hover:text-yellow-600 p-1 rounded hover:bg-yellow-50 transition-colors"
                          title="Повторити замовлення"
                        >
                          <Copy size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Card>}

        {/* Історія покупок */}
        {hasMore && <Button variant="secondary" size="sm" onClick={moreOrders} loading={ordersLoading}>Ще замовлення</Button>}
        <CustomerHistory customerId={customer.id} revision={revision + historyRevision} showRef={showHistory} />

        {/* Нотатки й уподобання живуть лише на сервері — у вебі вони є й тоді, коли веб працює через головний ПК. */}
        {!isDesktopRuntime() && !offlineMode && (
          <>
            <Card><CustomerNotes customerId={customer.id} /></Card>
            <Card><CustomerPreferences customerId={customer.id} /></Card>
          </>
        )}
        {local && ['owner', 'admin'].includes(role ?? '') && <div className="flex flex-wrap justify-end gap-2 pt-3">
          <CustomerMergeButton customer={customer} disabled={draftState.busy || deleting}
            onMerged={() => { setRevision(n => n + 1); setHistoryRevision(n => n + 1) }}/>
          <Button variant="danger-outline" size="sm" disabled={draftState.busy || deleting} icon={<Trash2 size={14}/>} onClick={() => setDeleteModal(true)}>Видалити клієнта</Button>
        </div>}
      </div>

      <Modal open={deleteModal} onClose={() => setDeleteModal(false)} title="Видалити клієнта?" size="sm">
        <p className="text-sm text-gray-600 mb-6">
          Клієнта <span className="font-medium">"{customer?.full_name ?? customer?.phone}"</span> буде видалено.
          Видалення неможливе за наявності боргу, коштів, бонусів або активних замовлень. Історія операцій зберігається.
        </p>
        <div className="flex gap-3">
          <Button variant="danger" loading={deleting} onClick={handleDelete} className="flex-1">
            Видалити
          </Button>
          <Button variant="secondary" onClick={() => setDeleteModal(false)}>Скасувати</Button>
        </div>
      </Modal>
    </Layout>
  )
}
