import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { X } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { toast } from '@/components/ui/Toast'
import { customerApi } from '@/features/customers/customerApi'
import { customerPhoneFromSearch } from '@/features/customers/customerCreateModel'
import { useQuickCustomerSearch } from '@/features/customers/useQuickCustomerSearch'
import { customerName } from '@/features/orders/customerLabel'
import { isQuickDraft } from '@/features/orders/draftAge'
import { orderApi, type CustomerOrder } from '@/features/orders/orderApi'
import { ACTION_ROUTES, isDraftOrder } from '@/features/orders/orderQueues'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { useAuthStore } from '@/stores/authStore'
import { draftFields, quickDraftPayload, type QuickDraftFields } from './quickDraft'

const input = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base font-normal text-slate-900 placeholder:text-sm focus:border-slate-400 focus-visible:outline-slate-500! read-only:bg-slate-50'
const button = 'inline-flex min-h-11 items-center justify-center rounded-lg text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 md:min-h-9'

export default function QuickDraftPage() {
  const { id } = useParams()
  const [search] = useSearchParams()
  const vin = id ? '' : search.get('vin') ?? ''
  const user = useAuthStore(state => state.session?.user)
  const scope = JSON.stringify([user?.app_metadata?.tenant_id, user?.id, user?.app_metadata?.role, id, vin])
  return <QuickDraftForm key={scope} scope={scope} id={id} initialVin={vin} />
}

function QuickDraftForm({ scope, id, initialVin }: { scope: string; id?: string; initialVin: string }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { back } = useViewNavigation(ACTION_ROUTES.drafts)
  const [loaded, setLoaded] = useState<CustomerOrder>()
  const [initial, setInitial] = useState(() => draftFields(undefined, initialVin))
  const [fields, setFields] = useState(initial)
  const requests = useLatestRequest(scope)
  const action = useScopedAction(scope)
  const { allowLeave } = useUnsavedChanges(JSON.stringify(fields) !== JSON.stringify(initial), action.busy)
  const linked = Boolean(fields.customerId)
  const { query, setQuery, results, searchError, searching, retry } = useQuickCustomerSearch(!linked, scope, false)

  useEffect(() => {
    if (!id) return
    const current = requests.begin()
    orderApi.get(id, { silent: true })
      .then(({ data }) => {
        if (!current()) return
        if (!isQuickDraft(data)) {
          navigate('/orders/' + id + (isDraftOrder(data) ? '/edit' : ''), { replace: true, state: location.state })
          return
        }
        const value = draftFields(data)
        setInitial(value)
        setFields(value)
        setLoaded(data)
      })
      .catch(error => {
        if (!current()) return
        toast.error(error instanceof Error ? error.message : 'Не вдалося відкрити чернетку')
        back()
      })
  }, [id, scope])

  function change(patch: Partial<QuickDraftFields>) {
    setFields(previous => ({ ...previous, ...patch }))
  }

  function pickCustomer(customer: CustomerOrder['customer']) {
    setQuery('')
    change({ customerId: customer?.id ?? null, name: customerName(customer, ''), phone: customer?.phone ?? '' })
  }

  const newPhone = !linked && query === fields.phone && !searching && !searchError && !results.length
    ? customerPhoneFromSearch(query) : ''

  async function createCustomer() {
    if (!newPhone) return
    const attempt = action.begin()
    if (!attempt) return
    try {
      const result = await customerApi.quickCreate(newPhone, fields.name.trim() || 'Без імені')
      if (!attempt.isCurrent()) return
      if (result.meta?.reused) {
        retry()
        toast.error('Картка вже існує. Виберіть її зі списку.')
      } else {
        pickCustomer(result.data)
        toast.success('Картку клієнта створено')
      }
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося створити картку')
    } finally { attempt.finish() }
  }

  async function save() {
    if (id && !loaded) return
    const attempt = action.begin()
    if (!attempt) return
    try {
      const payload = quickDraftPayload(fields, loaded?.items)
      if (!Object.values(fields).some(value => value?.trim()) && !window.confirm('Зберегти порожню чернетку?')) return
      const { data: saved } = id
        ? await orderApi.update(id, { ...payload, expected_updated_at: loaded?.updated_at }, { silent: true })
        : await orderApi.create({ ...payload, source: 'mobile_draft', prepayment: 0 }, { silent: true })
      if (!attempt.isCurrent()) return
      allowLeave()
      if (saved.lan_sync && saved.lan_sync.state !== 'cached') toast.warning(saved.lan_sync.message)
      else toast.success(id ? 'Чернетку оновлено' : 'Чернетку збережено')
      if (id) back()
      else navigate(ACTION_ROUTES.drafts + '&newDraft=1', { replace: true })
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти чернетку')
    } finally { attempt.finish() }
  }

  if (id && !loaded) {
    return <Layout title="Чернетка" onBack={back}><p role="status" className="py-8 text-center text-sm text-slate-600">Завантаження…</p></Layout>
  }

  return (
    <Layout title="Чернетка" onBack={back} contentClassName="bg-white" actions={
      <button type="button" disabled={action.busy} className={button + ' border border-slate-300 bg-slate-50 px-3 hover:bg-slate-100'}
        onClick={() => void save()}>Зберегти</button>
    }>
      <fieldset disabled={action.busy} className="mx-auto min-w-0 max-w-2xl space-y-4 text-sm font-medium text-slate-700"
        onKeyDown={event => { if (event.key === 'Escape') setQuery('') }}>
        <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3">
          <label className="min-w-0 min-[360px]:col-span-2 sm:col-span-1">VIN
            <input value={fields.vin} autoComplete="off" spellCheck={false} maxLength={17} placeholder="17 символів"
              className={input + ' h-11 font-mono'} onFocus={() => setQuery('')}
              onChange={event => change({ vin: event.target.value.toUpperCase() })} />
          </label>
          <label className="min-w-0">Ім’я
            <input value={fields.name} readOnly={linked} maxLength={300} autoComplete="off" className={input + ' h-11'}
              onFocus={() => { if (!linked) setQuery(fields.name) }}
              onChange={event => { change({ name: event.target.value }); setQuery(event.target.value) }} />
          </label>
          <label className="min-w-0">Телефон
            <input value={fields.phone} type="tel" readOnly={linked} maxLength={64} autoComplete="off" className={input + ' h-11 tabular-nums'}
              onFocus={() => { if (!linked) setQuery(fields.phone) }}
              onChange={event => { change({ phone: event.target.value }); setQuery(event.target.value) }} />
          </label>
        </div>
        {linked ? (
          <button type="button" className={button + ' gap-1 px-2'} onClick={() => pickCustomer(null)}>
            <X size={16} /> Змінити клієнта
          </button>
        ) : query.trim().length >= 2 && (
          <div aria-live="polite" className="max-h-48 overflow-y-auto font-normal text-slate-600">
            {searching ? 'Шукаємо клієнта…' : searchError ? (
              <>Пошук недоступний. <button type="button" className={button + ' px-2 underline'} onClick={retry}>Повторити</button></>
            ) : results.length ? results.map(customer => (
              <button type="button" key={customer.id} onClick={() => pickCustomer(customer)}
                className="flex min-h-11 w-full flex-wrap items-center gap-x-2 border-b border-slate-100 px-2 py-1 text-left hover:bg-slate-50 md:min-h-9">
                <span className="text-base font-medium text-slate-900 [overflow-wrap:anywhere]">{customerName(customer)}</span>
                <span className="tabular-nums">{customer.phone}</span>
              </button>
            )) : newPhone ? (
              <button type="button" className={button + ' border border-slate-200 px-3'} onClick={() => void createCustomer()}>
                Створити картку клієнта
              </button>
            ) : 'Картку не знайдено. Контакт залишиться в чернетці.'}
          </div>
        )}
        <div>
          <label htmlFor="draft-parts">Запчастини</label>
          <textarea id="draft-parts" value={fields.parts} rows={5} placeholder="Кожна з нового рядка" className={input + ' resize-y leading-7'}
            onFocus={() => setQuery('')} onChange={event => change({ parts: event.target.value })} />
        </div>
        <details open={!!initial.comment}>
          <summary className="min-h-11 cursor-pointer py-2 text-slate-600 md:min-h-9">Примітка</summary>
          <textarea value={fields.comment} rows={2} aria-label="Примітка" maxLength={2000} className={input + ' resize-y'}
            onFocus={() => setQuery('')} onChange={event => change({ comment: event.target.value })} />
        </details>
      </fieldset>
    </Layout>
  )
}
