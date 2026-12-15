import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Layout } from '@/components/Layout'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { useStaffRights } from '@/lib/staffRights'
import { durableLocalRequest } from '@/lib/durableLocalRequest'
import { useAuthStore } from '@/stores/authStore'
import { cleanCustomerVin } from '../customers/customerEntry'
import { useQuickCustomerSearch } from '../customers/useQuickCustomerSearch'
import { orderApi, type CreateOrderPayload, type CustomerOrder } from '../orders/orderApi'
import { ACTION_ROUTES, isDraftOrder } from '../orders/orderQueues'
import {
  QUICK_DRAFT_MAX_LENGTH, QUICK_DRAFT_MAX_LINES, quickDraftChecked, quickDraftList, quickDraftVehicle, orderContact, unlinkedContact,
} from '../orders/quickDraft'

type Contact = NonNullable<CustomerOrder['customer']>
type Initial = { order: CustomerOrder; lines: string[] }
const field = 'block w-full rounded-lg border border-gray-200 px-3 py-2.5 text-base font-normal text-gray-900 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100'
const label = 'block text-sm font-medium text-gray-700'
const link = 'min-h-10 text-sm font-semibold text-blue-700 hover:underline'
function actorScope(id?: string) {
  const user = useAuthStore.getState().session?.user
  return JSON.stringify([user?.app_metadata?.tenant_id, user?.id, id ?? null])
}
const problem = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback

/** У старій чернетці назви були нульовими рядками. Робочі позиції може редагувати лише повний бланк. */
export function editableDraftLines(order: CustomerOrder): string[] | null {
  if (!isDraftOrder(order) || !Array.isArray(order.items) || order.sale_id || order.exchange_source_order_id ||
      [order.prepayment, order.total_amount, order.total_paid, order.discount_amount].some(n => Number(n ?? 0) !== 0)) return null
  const info = order.vehicle_info
  if (info && Object.entries(info).some(([k, v]) => !['vin','draft_note','draft_list','draft_checked','draft_contact'].includes(k) && v != null && v !== '')) return null
  if (!order.items.length) return quickDraftList(order)
  if (info?.draft_list != null || info?.draft_checked != null) return null
  const notes = order.items.every(row => row.is_draft_note === true && typeof row.name === 'string' &&
    !row.product_id && !row.sku && !row.supplier_id && !row.expected_date && row.item_type !== 'service' &&
    row.source_type !== 'warehouse' && !('photo_data_url' in row && row.photo_data_url) &&
    (!row.item_status || row.item_status === 'pending') && Number(row.qty) === 1 &&
    [row.sell_price, row.buy_price, row.core_deposit_amount, row.returned_qty, row.refunded_amount].every(n => Number(n ?? 0) === 0) &&
    (!('variants' in row) || row.variants == null || (Array.isArray(row.variants) && !row.variants.length)))
  return notes ? order.items.map(row => row.name) : null
}

export function noteVehicle(vin: string, text: string, initial?: Initial) {
  const code = cleanCustomerVin(vin)
  if (code.length > 17) throw Error('VIN довший за 17 символів. Перевірте номер.')
  const vehicle = quickDraftVehicle(code, text.split(/\r\n?|\n/))
  const lines = vehicle.draft_list
  if (lines.length > QUICK_DRAFT_MAX_LINES) throw Error(`Максимум ${QUICK_DRAFT_MAX_LINES} рядків у чернетці.`)
  const long = lines.findIndex(line => line.length > QUICK_DRAFT_MAX_LENGTH)
  if (long >= 0) throw Error(`У рядку ${long + 1} понад ${QUICK_DRAFT_MAX_LENGTH} символів. Розділіть його.`)
  if (!initial) return vehicle
  // Якщо рядки пересунули, позначка належить назві та її повтору, а не сусідній деталі.
  const checked = new Set(quickDraftChecked(initial.order))
  if (!checked.size) return vehicle
  const old = initial.lines.map(line => line.trim())
  const draft_checked = lines.flatMap((line, i) => {
    const matches = old.flatMap((value, index) => value === line ? [index] : [])
    if (matches.length !== lines.filter(value => value === line).length) return []
    const occurrence = lines.slice(0, i).filter(value => value === line).length
    return checked.has(matches[occurrence]) ? [i] : []
  })
  return draft_checked.length ? { ...vehicle, draft_checked } : vehicle
}

export default function QuickDraftPage() {
  const { id } = useParams<{ id: string }>()
  const user = useAuthStore(s => s.session?.user)
  const rights = useStaffRights()
  const { back } = useViewNavigation(ACTION_ROUTES.drafts)
  if (!user?.id || !rights.orders) {
    return <Layout title="Чернетка" onBack={back}><p role="alert">Немає доступу до замовлень.</p></Layout>
  }
  const scope = JSON.stringify([user.app_metadata?.tenant_id, user.id, id ?? null])
  return id ? <LoadNote key={scope} id={id} scope={scope}/> : <NoteEditor key={scope} scope={scope}/>
}

function LoadNote({ id, scope }: { id: string; scope: string }) {
  const { back } = useViewNavigation(ACTION_ROUTES.drafts)
  const navigate = useNavigate()
  const { state } = useLocation()
  const [initial, setInitial] = useState<Initial>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let current = true
    setError('')
    void orderApi.get(id, {silent: true}).then(({data}) => {
      if (!current) return
      if (!data || data.id !== id) throw Error('Не вдалося звірити чернетку.')
      if (!isDraftOrder(data)) {
        navigate('/orders/' + id, {replace: true, state})
        return
      }
      const lines = editableDraftLines(data)
      if (lines === null) {
        navigate('/orders/' + id + '/edit', {replace: true, state})
        return
      }
      if (!data.updated_at?.trim()) throw Error('Не вдалося перевірити версію чернетки.')
      if (data.lan_sync?.state === 'blocked') throw Error(data.lan_sync.message)
      setInitial({ order: data, lines })
    }).catch(err => { if (current) setError(problem(err, 'Не вдалося відкрити чернетку.')) })
    return () => { current = false }
  }, [id, attempt, navigate, state])

  if (initial) return <NoteEditor scope={scope} initial={initial}/>
  return <Layout title="Чернетка" onBack={back}>
    {error ? <div role="alert" data-quick-draft-error>{error} <button type="button" className={link} onClick={() => retry(n => n + 1)}>Повторити</button></div>
      : <p role="status">Відкриваємо…</p>}
  </Layout>
}

function NoteEditor({ scope, initial }: { scope: string; initial?: Initial }) {
  const navigate = useNavigate()
  const { back } = useViewNavigation(ACTION_ROUTES.drafts)
  const [params] = useSearchParams()
  const order = initial?.order
  const initialVin = order ? order.vehicle_info?.vin ?? '' : cleanCustomerVin(params.get('vin') ?? '')
  const initialText = initial?.lines.join('\n') ?? ''
  const [text, setText] = useState(initialText)
  const [vin, setVin] = useState(initialVin)
  const original = orderContact(order)
  const originalId = order?.customer_id ?? order?.customer?.id ?? null
  const [customerId, setCustomerId] = useState(originalId)
  const [name, setName] = useState(original.name)
  const [phone, setPhone] = useState(original.phone)
  const [error, setError] = useState('')
  const action = useScopedAction(scope)
  const search = useQuickCustomerSearch(!customerId && !action.busy, scope, false)
  const dirty = text !== initialText || vin !== initialVin || customerId !== originalId ||
    name !== original.name || phone !== original.phone
  const { allowLeave } = useUnsavedChanges(dirty, action.busy)

  function changeContact(key: 'name' | 'phone', value: string) {
    if (key === 'name') setName(value)
    else setPhone(value)
    setCustomerId(null)
    search.setQuery(value)
  }

  function pick(customer: Contact) {
    setCustomerId(customer.id)
    setName(customer.full_name ?? '')
    setPhone(customer.phone ?? '')
    search.setQuery('')
  }

  async function save() {
    const task = action.begin()
    if (!task) return
    setError('')
    try {
      const payload: CreateOrderPayload = {
        source: 'mobile_draft', items: [], customer_id: customerId,
        vehicle_info: {...noteVehicle(vin, text, initial), ...unlinkedContact(customerId, name, phone)},
        comment: order?.comment ?? null,
        ...(order ? { expected_updated_at: order.updated_at } : {}),
      }
      const saved = await durableLocalRequest('quick-note:' + scope, payload, async operation_id => {
        if (!task.isCurrent() || actorScope(order?.id) !== scope) throw Error('Працівник змінився. Перевірте чернетку.')
        const body = {...payload, operation_id}
        const {data} = order ? await orderApi.update(order.id, body, {silent: true}) : await orderApi.create(body, {silent: true})
        if (!data?.id?.trim() || (order && data.id !== order.id)) throw Error('Немає підтвердження збереження. Перевірте чернетки.')
        return data
      })
      if (!task.isCurrent() || actorScope(order?.id) !== scope) return
      if (saved.lan_sync && saved.lan_sync.state !== 'cached') toast.warning(saved.lan_sync.message)
      else toast.success('Чернетку збережено')
      allowLeave()
      navigate('/orders?tab=drafts&search=', {replace: true, state: {quickDraftSaved: true}})
    } catch (err) {
      if (task.isCurrent()) setError(problem(err, 'Не вдалося зберегти чернетку.'))
      task.finish()
    }
  }

  const matches = search.results.filter(c => c?.id && !c.deleted_at)
  return <Layout title="Чернетка" contentClassName="bg-white" onBack={back} actions={
    <Button type="button" variant="secondary" className="min-h-11 md:min-h-9 md:py-1.5" onClick={() => void save()} disabled={action.busy}
      title="Зберегти (Ctrl+Enter)" aria-keyshortcuts="Control+Enter Meta+Enter" data-quick-draft-save>Зберегти</Button>
  }>
    <fieldset disabled={action.busy} className="mx-auto min-w-0 max-w-2xl space-y-4"
      onChange={() => setError('')}
      onKeyDown={e => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.ctrlKey || e.metaKey)) return
        e.preventDefault()
        if (!e.repeat) void save()
      }}>
      {error && <p role="alert" data-quick-draft-error className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid grid-cols-2 gap-3 max-[359px]:grid-cols-1 sm:grid-cols-[1.3fr_2fr]">
        <label className={label + ' col-span-full min-w-0 sm:col-auto'}>VIN
          <input data-quick-draft-vin value={vin} onChange={e => setVin(cleanCustomerVin(e.target.value))}
            className={field + ' mt-1 font-mono'} autoCapitalize="characters" autoComplete="off" spellCheck={false}/>
        </label>
        <div className="relative col-span-full grid min-w-0 grid-cols-2 gap-3 max-[359px]:grid-cols-1 sm:col-auto"
          onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) search.setQuery('')
          }}
          onKeyDown={e => {
            if (e.key === 'Escape' && search.query) { e.stopPropagation(); search.setQuery('') }
          }}>
          <label className={label + ' min-w-0'}>Ім’я
            <input data-quick-draft-name value={name} onChange={e => changeContact('name', e.target.value)}
              onFocus={() => search.setQuery('')} maxLength={120} className={field + ' mt-1'} autoComplete="off"/>
          </label>
          <label className={label + ' min-w-0'}>Телефон
            <input data-quick-draft-phone type="tel" value={phone} onChange={e => changeContact('phone', e.target.value)}
              onFocus={() => search.setQuery('')} maxLength={32} className={field + ' mt-1 tabular-nums'} autoComplete="off"/>
          </label>
          {matches.length>0 && <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-48 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
            {matches.map(customer => <button key={customer.id} type="button" data-quick-draft-pick={customer.id}
              onMouseDown={e => e.preventDefault()} onClick={() => pick(customer)}
              className="flex min-h-11 w-full flex-wrap items-center justify-between gap-1 px-3 py-2 text-left hover:bg-slate-50">
              {customer.full_name && <span className="min-w-0 truncate font-medium">{customer.full_name}</span>}
              <span className="text-sm tabular-nums text-gray-600">{customer.phone}</span>
            </button>)}
          </div>}
        </div>
      </div>
      <label className={label}>Запчастини
        <textarea data-quick-draft-lines autoFocus rows={5} value={text} onChange={e => setText(e.target.value)}
          placeholder="Кожна з нового рядка" className={field + ' mt-1 resize-y leading-7'} />
      </label>
    </fieldset>
  </Layout>
}
