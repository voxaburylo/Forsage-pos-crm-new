import { useState, useEffect, useRef } from 'react'
import { customerApi } from './customerApi'
import type { Customer } from '@/types/customer'
import { Modal, Button, Input } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatMoney } from '@/lib/utils'
import { useQuickCustomerSearch } from './useQuickCustomerSearch'
import { useAuthStore } from '@/stores/authStore'
import { pricingApi } from '@/features/admin/pricingApi'
import type { PriceTier } from '@/features/admin/pricingApi'
import { CustomerContacts, CustomerColumns, CustomerCarInputs, CustomerExtras } from './CustomerFields'
import { customerDiscountText } from './customerUi'
import { customerVehicleProblem } from './customerEntry'
import { CustomerPhoneNotice } from './CustomerPhoneNotice'
import { desktopBridge } from '@/lib/desktopBridge'
import { canEditCustomerCard, canManageCustomerStatus } from './customerEditPermissions'
import { CustomerCardBarcodeField } from './CustomerCardBarcodeField'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { CustomerCreationLoyaltyFields } from './CustomerCreationLoyaltyFields'
import { customerCreationLoyaltyPayload, customerPhoneFromSearch, type CustomerLoyaltyMode } from './customerCreateModel'

interface Props {
  open: boolean
  offline?: boolean
  onClose: () => void
  onCreated: (customer: Customer) => void
  onEdit?: (customer: Customer) => void
  onPayDebt?: (customer: Customer) => void
  resumeSearch?: boolean
}

type Mode = 'search' | 'create'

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

export function QuickCustomerModal({ open, offline: networkOffline = false, onClose, onCreated, onEdit, onPayDebt, resumeSearch = false }: Props) {
  const offline = networkOffline && !desktopBridge()
  const scopeKey = useAuthStore((state) => state.session?.user?.id ?? '')
  const role = useAuthStore((state) => state.session?.user?.app_metadata?.role as string | undefined)
  const canEdit = canEditCustomerCard(role)
  const canManageStatus = canManageCustomerStatus(role)
  const [mode, setMode]             = useState<Mode>('search')
  const { query, setQuery, searching, results, searchError, retry } = useQuickCustomerSearch(open && mode === 'search', scopeKey, offline)

  const [phone, setPhone] = useState('')
  const [name, setName]   = useState('')
  const [email, setEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [cardBarcode, setCardBarcode] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [priceTierId, setPriceTierId] = useState('')
  const [discountPct, setDiscountPct] = useState('0')
  const [loyaltyMode, setLoyaltyMode] = useState<CustomerLoyaltyMode>('discount')
  const [clientStatus, setClientStatus] = useState('client')
  const [carBrand, setCarBrand] = useState('')
  const [carModel, setCarModel] = useState('')
  const [carYear, setCarYear] = useState('')
  const [carVin, setCarVin] = useState('')
  const [carNotes, setCarNotes] = useState('')
  const [tiers, setTiers] = useState<PriceTier[]>([])
  const action = useScopedAction(`${open}:${scopeKey}`)
  const saving = action.busy
  const [recentPhones, setRecentPhones] = useState<string[]>([])
  const previousScope = useRef(scopeKey)

  const draftKey = customerPhoneFromSearch(query) || query.trim()
  const [draftOrigin, setDraftOrigin] = useState({ key: '', prefill: '', name: '' })
  function resetDraft(key: string, prefill: string, name = '') {
    setDraftOrigin({ key, prefill, name })
    setPhone(prefill)
    setName(name)
    setEmail('')
    setNotes('')
    setCardBarcode('')
    setTags([])
    setPriceTierId('')
    setDiscountPct('0')
    setLoyaltyMode('discount')
    setClientStatus('client')
    setCarBrand('')
    setCarModel('')
    setCarYear('')
    setCarVin('')
    setCarNotes('')
  }

  useEffect(() => {
    if (!open) return
    setMode('search')
    if (resumeSearch && previousScope.current === scopeKey) return
    previousScope.current = scopeKey
    setQuery('')
    resetDraft('', '')
    setRecentPhones(getRecentItems('recent_phones'))
  }, [open, scopeKey, resumeSearch])
  useEffect(() => {
    if (!open || offline) return
    let active = true
    setTiers([])
    pricingApi.listTiers().then(res => { if (active) setTiers(res.data) }).catch(() => {})
    return () => { active = false }
  }, [open, offline, scopeKey])

  const createDirty = Boolean(phone !== draftOrigin.prefill || name !== draftOrigin.name || email || notes || cardBarcode || tags.length || priceTierId || discountPct !== '0' || loyaltyMode !== 'discount' || clientStatus !== 'client' || carBrand || carModel || carYear || carVin || carNotes)
  useUnsavedChanges(open && createDirty, open && saving)
  function requestClose() {
    if (action.isBusy()) return
    if (!createDirty || confirm('Закрити без збереження введених даних клієнта?')) onClose()
  }

  useEffect(() => {
    if (offline) setMode('search')
  }, [offline])

  function selectCustomer(c: Customer) {
    if (createDirty && !confirm('Вибрати клієнта з бази та відкинути незбережені дані нової картки?')) return
    saveRecentItem('recent_phones', c.phone)
    onCreated(c)
    onClose()
  }

  // П. 14: Enter вибирає єдиного знайденого; натиснутий до кінця пошуку — щойно прийде відповідь на цей самий запит.
  const enterFor = useRef('')
  const pickOnly = useRef(() => {})
  useEffect(() => { pickOnly.current = () => { if (results.length === 1) selectCustomer(results[0]) } })
  useEffect(() => {
    if (searching || !enterFor.current) return
    const wanted = enterFor.current
    enterFor.current = ''
    if (wanted === query.trim()) pickOnly.current()
  }, [searching, results, query])

  // П. 15: скан картки клієнта при відкритому вікні вибирає його й закриває вікно.
  const selectRef = useRef(selectCustomer)
  useEffect(() => { selectRef.current = selectCustomer })
  useEffect(() => {
    if (!open) return
    const handler = (event: Event) => {
      const customer = (event as CustomEvent<Customer>).detail
      if (!customer?.id) return
      event.preventDefault()
      selectRef.current(customer)
    }
    window.addEventListener('forsage:pos-customer-scanned', handler)
    return () => window.removeEventListener('forsage:pos-customer-scanned', handler)
  }, [open])

  function editCustomer(c: Customer) {
    onEdit?.(c)
  }

  function startCreate() {
    if (mode === 'create' || action.isBusy() || !canEdit || offline || searching || searchError) return
    // Returning to the same query preserves manual corrections. A different query starts a clean card.
    if (draftKey !== draftOrigin.key) {
      if (createDirty && !confirm('Є незбережені дані попереднього клієнта. Відкинути їх і почати нову картку? Скасування поверне до попереднього пошуку.')) {
        setQuery(draftOrigin.key)
        return
      }
      // П. 14: набране ім'я переходить у нову картку, як і набраний телефон.
      resetDraft(draftKey, customerPhoneFromSearch(query), /\p{L}/u.test(query) && !/\d/.test(query) ? query.trim() : '')
    }
    setMode('create')
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!open || mode !== 'create' || draftKey !== draftOrigin.key || action.isBusy() || !canEdit) return
    if (offline) {
      toast.error('Створення нового клієнта потребує інтернету')
      return
    }
    if (!phone.trim()) { toast.error("Телефон обов'язковий"); return }
    const problem = customerVehicleProblem({ brand: carBrand, model: carModel, year: carYear, vin: carVin, notes: carNotes })
    if (problem) { toast.error(problem); return }
    const attempt = action.begin()
    if (!attempt) return
    try {
      const hasVehicle = carVin.trim() || carBrand.trim() || carModel.trim()
      const result = await customerApi.create({
        phone: phone.trim(),
        full_name: name.trim(),
        email: email.trim() || undefined,
        notes: notes.trim() || undefined,
        tags,
        ...(canManageStatus ? { client_status: clientStatus } : {}),
        ...customerCreationLoyaltyPayload(role, { discount_pct: discountPct, loyalty_mode: loyaltyMode, price_tier_id: priceTierId }),
        card_barcode: cardBarcode.trim() || null,
        ...(hasVehicle ? {
          vehicle: {
            brand: carBrand.trim() || 'Авто',
            model: carModel.trim() || '—',
            year: carYear ? Number(carYear) : null,
            vin: carVin.trim().toUpperCase() || null,
            notes: carNotes.trim() || null,
          },
        } : {}),
      })
      const { data } = result
      if (!attempt.isCurrent()) return
      if (result.meta?.offline) toast.warning('Клієнта збережено на цьому ПК. Передавання відбудеться перед замовленням.')
      else toast.success(result.meta?.reused
        ? result.meta.card_attached
          ? result.meta.vehicle_added ? 'Клієнт уже є — картку й автомобіль додано' : 'Клієнт уже є — штрихкод картки збережено'
          : result.meta.vehicle_added ? 'Клієнт уже існував — автомобіль додано до його картки' : 'Клієнт уже є в базі — вибрано його картку'
        : result.meta?.vehicle_added ? 'Клієнта й автомобіль створено' : 'Клієнта створено')
      saveRecentItem('recent_phones', phone.trim())
      onCreated(data)
      onClose()
    } catch (err) {
      if (attempt.isCurrent()) toast.error(err instanceof Error ? err.message : 'Помилка')
    } finally {
      attempt.finish()
    }
  }

  return (
    <Modal open={open} onClose={requestClose} title="Клієнт у чеку" size={mode === 'create' ? 'xl' : 'sm'}>
      {/* Tabs */}
      <div className="flex gap-1 mb-4 border-b border-gray-200 -mt-1">
        {((offline || !canEdit ? ['search'] : ['search', 'create']) as Mode[]).map((m) => (
          <button
            key={m}
            disabled={saving || (m === 'create' && (searching || searchError))}
            onClick={() => { if (!action.isBusy()) { if (m === 'create') startCreate(); else setMode(m) } }}
            className={
              'min-h-11 px-3 py-2 text-sm font-medium border-b-2 transition-colors disabled:opacity-50 ' +
              (mode === m
                ? 'border-yellow-400 text-yellow-700'
                : 'border-transparent text-gray-500 hover:text-gray-700')
            }
          >
            {m === 'search' ? 'Знайти' : 'Новий клієнт'}
          </button>
        ))}
      </div>

      {mode === 'search' ? (
        <div className="space-y-3">
          {offline && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Офлайн: пошук серед клієнтів, збережених у браузері. Створення доступне після відновлення зв’язку.
            </div>
          )}
          <Input
            label="Ім'я або телефон"
            value={query}
            onChange={(e) => { enterFor.current = ''; setQuery(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || query.trim().length < 2) return
              e.preventDefault()
              if (searching) enterFor.current = query.trim()
              else pickOnly.current()
            }}
            placeholder="Пошук клієнта..."
            autoFocus
          />

          {recentPhones.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-1 items-center">
              <span className="text-sm font-medium text-gray-600">Нещодавні</span>
              {recentPhones.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setQuery(p)}
                  className="min-h-9 text-sm bg-gray-100 hover:bg-yellow-100 text-gray-700 px-2 rounded-lg transition font-mono border border-gray-200/50"
                >
                  {p}
                </button>
              ))}
            </div>
          )}

          {searching && <p role="status" className="py-2 text-center text-sm text-gray-600">Пошук…</p>}
          {searchError && (
            <div role="alert" className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
              <p>Не вдалося перевірити клієнтів. Перевірте зв’язок і повторіть пошук.</p>
              <Button variant="secondary" onClick={retry}>Повторити пошук</Button>
            </div>
          )}
          {!searchError && !searching && query.trim().length >= 2 && results.length === 0 && (
            <p role="status" className="py-2 text-center text-sm text-gray-700">
              Клієнта не знайдено.{canEdit && !offline && ' Виберіть «Новий клієнт».'}
            </p>
          )}

          {results.length > 0 && (
            <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200">
              {results.map((c) => (
                <div key={c.id} className="flex items-stretch transition-colors hover:bg-yellow-50">
                  <button
                    type="button"
                    onClick={() => selectCustomer(c)}
                    className="min-w-0 flex-1 px-4 py-3 text-left"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">
                          {c.full_name ?? '—'}
                        </p>
                        <p className="whitespace-nowrap font-mono text-sm text-gray-700">{c.phone}</p>
                      </div>
                      <div className="min-w-0 break-words">
                        {customerDiscountText(c) && (
                          <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full font-medium">
                            {customerDiscountText(c)}
                          </span>
                        )}
                        {c.debt_balance > 0 && (
                          <p className="text-xs text-red-500 mt-0.5">
                            Борг: {formatMoney(c.debt_balance)}
                          </p>
                        )}
                        {(c.deposit_balance ?? 0) > 0 && (
                          <p className="mt-0.5 text-xs text-emerald-600">
                            Рахунок: {formatMoney(c.deposit_balance ?? 0)}
                          </p>
                        )}
                      </div>
                    </div>
                  </button>
                  {((onEdit && !offline) || onPayDebt) && (
                    <div className="flex shrink-0 border-l border-gray-100">
                      {onPayDebt && (
                        <button
                          type="button"
                          onClick={() => onPayDebt(c)}
                          className="border-r border-gray-100 px-3 text-xs font-bold text-yellow-700 hover:bg-yellow-50"
                          title="Розрахунки клієнта: борг, замовлення (передоплата, видача), рахунок"
                        >
                          Розрахунки
                        </button>
                      )}
                      {onEdit && !offline && canEdit && (
                        <button
                          type="button"
                          onClick={() => editCustomer(c)}
                          className="px-3 text-xs font-bold text-blue-600 hover:bg-blue-50"
                          title="Редагувати картку клієнта"
                        >
                          Ред.
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleCreate} className="customer-sheet">
          <fieldset disabled={saving} className="space-y-3">
            <CustomerContacts autoFocus phone={phone} name={name} status={clientStatus}
              onPhone={setPhone} onName={setName} onStatus={canManageStatus ? setClientStatus : undefined}
              recent={recentPhones.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1.5 items-center">
                <span className="text-sm font-medium text-gray-600">Нещодавні</span>
                {recentPhones.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPhone(p)}
                    className="min-h-9 text-sm bg-gray-100 hover:bg-yellow-100 text-gray-700 px-2 rounded-lg transition font-mono border border-gray-200/50"
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}/>
            <CustomerPhoneNotice phone={phone} />
            <CustomerColumns garage={<>
              <CustomerCarInputs brand={carBrand} model={carModel} year={carYear} vin={carVin} notes={carNotes}
                onBrand={setCarBrand} onModel={setCarModel} onYear={setCarYear} onVin={setCarVin} onNotes={setCarNotes}/>
              <p className="mt-3 text-xs text-gray-500">Якщо телефон уже є в базі, нове авто додасться до наявної картки.</p>
            </>} pricing={<>
              <CustomerCardBarcodeField value={cardBarcode} onChange={setCardBarcode} disabled={saving} />
              <CustomerCreationLoyaltyFields role={role} mode={loyaltyMode} discount={discountPct} tierId={priceTierId} tiers={tiers}
                onModeChange={setLoyaltyMode} onDiscountChange={setDiscountPct} onTierChange={setPriceTierId} />
            </>}/>
            <CustomerExtras tags={tags} onTags={setTags} notes={notes} onNotes={setNotes} email={email} onEmail={setEmail}/>
          </fieldset>
          <div className="cc-footer cc-actions mt-3">
            <Button type="submit" loading={saving}>Створити й додати до чека</Button>
            <Button type="button" variant="secondary" disabled={saving} onClick={() => { if (!action.isBusy()) setMode('search') }}>Назад</Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
