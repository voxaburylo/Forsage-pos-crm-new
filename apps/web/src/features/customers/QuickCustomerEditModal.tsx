import { useCallback, useEffect, useId, useLayoutEffect, useState } from 'react'
import { Plus, Save, Trash2 } from 'lucide-react'
import { Button, Input, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { type Customer, type CustomerVehicle } from '@/types/customer'
import { posCustomerMoneyApi } from '@/features/pos/posCustomerMoneyApi'
import { CustomerBalances } from './CustomerBalances'
import { pricingApi, type PriceTier } from '@/features/admin/pricingApi'
import { customerApi } from './customerApi'
import { CustomerCardBarcodeField } from './CustomerCardBarcodeField'
import { customerVehiclesApi } from './customerVehiclesApi'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useAuthStore } from '@/stores/authStore'
import { canEditCustomerCard, canManageCustomerDiscount, canManageCustomerFinancials, canManageCustomerStatus } from './customerEditPermissions'
import { customerEditorUpdate, customerEditorValues } from './customerEditorModel'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'

import { CustomerContacts, CustomerColumns, CustomerCarInputs, CustomerExtras } from './CustomerFields'
import { customerVehicleProblem } from './customerEntry'
import { customerDiscountPct } from './customerDiscount'

interface Props {
  customer: Customer | null
  open: boolean
  onClose: () => void
  onSaved: (customer: Customer) => void
  onRefresh?: () => void
  onVehiclesChanged?: (vehicles: CustomerVehicle[]) => void
  onDraftStateChange?: (state: { dirty: boolean; busy: boolean }) => void
}
type VehicleDraft = { id?: string; brand: string; model: string; year: string; vin: string; notes: string }
const EMPTY_CAR: VehicleDraft = { brand: '', model: '', year: '', vin: '', notes: '' }

export function QuickCustomerEditModal(props: Props) {
  const [draft, setDraft] = useState({ dirty: false, busy: false })
  useUnsavedChanges(props.open && draft.dirty, props.open && draft.busy)
  const onDraftStateChange = useCallback((state: typeof draft) => { setDraft(state); props.onDraftStateChange?.(state) }, [props.onDraftStateChange])
  return <CustomerEditor {...props} onDraftStateChange={onDraftStateChange} />
}

export function CustomerEditor({ customer, open, onClose, onSaved, onRefresh, onVehiclesChanged, onDraftStateChange, inline = false }: Props & { inline?: boolean }) {
  const role = useAuthStore((state) => state.session?.user?.app_metadata?.role as string | undefined)
  const userId = useAuthStore((state) => state.session?.user?.id ?? '')
  // Повна сторінка завантажує свіжу картку і керує повторним читанням. В інших місцях вхідні дані можуть бути зі списку.
  const pageOwnsLoad = inline && Boolean(onRefresh)
  const canEdit = canEditCustomerCard(role)
  const canManageFinancials = canManageCustomerFinancials(role)
  const canManageStatus = canManageCustomerStatus(role)
  const [current, setCurrent] = useState<Customer | null>(null)
  const [form, setForm] = useState(() => customerEditorValues({}))
  const canManageDiscount = canManageCustomerDiscount(role, current?.loyalty_mode ?? 'discount')
  const [tiers, setTiers] = useState<PriceTier[]>([])
  const [cars, setCars] = useState<CustomerVehicle[]>([])
  const [car, setCar] = useState<VehicleDraft>(EMPTY_CAR)
  const [addingCar, setAddingCar] = useState(false)
  const [carBaseline, setCarBaseline] = useState(() => JSON.stringify(EMPTY_CAR))
  const [deposit, setDeposit] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const action = useScopedAction(`${open}:${customer?.id ?? ''}:${userId}:${role ?? ''}`)
  const [actionKind, setActionKind] = useState<'customer' | 'car' | null>(null)
  const saving = action.busy && actionKind === 'customer'
  const savingCar = action.busy && actionKind === 'car'
  const [carsState, setCarsState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')
  const [revision, setRevision] = useState(0)
  const [initialForm, setInitialForm] = useState('')
  const carSaveId = useId()
  useLayoutEffect(() => {
    if (addingCar) document.getElementById(carSaveId)?.closest('form')?.querySelector<HTMLInputElement>('[data-customer-field="brand"]')?.focus()
  }, [addingCar, carSaveId])
  const carSequenceId = useId()
  const carDirty = JSON.stringify(car) !== carBaseline
  const dirty = Boolean(current && (JSON.stringify(form) !== initialForm || carDirty))
  useLayoutEffect(() => { onDraftStateChange?.({ dirty, busy: action.busy }) }, [dirty, action.busy, onDraftStateChange])
  useEffect(() => () => { onDraftStateChange?.({ dirty: false, busy: false }) }, [onDraftStateChange])

  function fill(c: Customer) {
    setCurrent(c)
    const nextForm = customerEditorValues(c)
    setInitialForm(JSON.stringify(nextForm))
    setForm(nextForm)
  }

  useEffect(() => {
    if (!open || !customer) return
    let cancelled = false
    setCurrent(null)
    setLoadError('')
    setDeposit(null)
    setCars([])
    setCarsState('loading')
    setActionKind(null)
    setTiers([])
    setAddingCar(false)
    setCar(EMPTY_CAR)
    setCarBaseline(JSON.stringify(EMPTY_CAR))
    setLoading(true)
    if (pageOwnsLoad) {
      fill(customer)
      setLoading(false)
    } else customerApi.get(customer.id).then(({ data }) => { if (!cancelled) fill(data) })
      .catch((error) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Не вдалося завантажити картку') })
      .finally(() => { if (!cancelled) setLoading(false) })
    customerVehiclesApi.list(customer.id).then(({ data }) => { if (!cancelled) { setCars(data); setCarsState('ready') } })
      .catch(() => { if (!cancelled) { setCarsState('error'); toast.error('Не вдалося завантажити автомобілі') } })
    if (canManageFinancials) pricingApi.listTiers().then(({ data }) => { if (!cancelled) setTiers(data) }).catch(() => {})
    if (!inline) posCustomerMoneyApi.getDeposit(customer.id).then(({ data }) => { if (!cancelled) setDeposit(data.balance) }).catch(() => {})
    return () => { cancelled = true }
  }, [canManageFinancials, customer?.id, userId, role, open, revision, inline, pageOwnsLoad])

  function requestClose() {
    if (action.isBusy()) return
    if (!dirty || confirm('Закрити картку без збереження введених змін?')) onClose()
  }

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((old) => ({ ...old, [key]: value }))
  }

  function clearCar() {
    setAddingCar(false)
    setCar(EMPTY_CAR)
    setCarBaseline(JSON.stringify(EMPTY_CAR))
  }

  function selectCar(item: CustomerVehicle) {
    if (action.isBusy() || car.id === item.id) return
    if (carDirty && !confirm('Перейти до іншого автомобіля без збереження введених змін автомобіля?')) return
    const selected = { id: item.id, brand: item.brand, model: item.model, year: item.year ? String(item.year) : '', vin: item.vin ?? '', notes: item.notes ?? '' }
    setCar(selected)
    setAddingCar(false)
    setCarBaseline(JSON.stringify(selected))
  }

  async function copyText(value: string, label: string) {
    const clean = value.trim()
    if (!clean) return
    try {
      await navigator.clipboard.writeText(clean)
      toast.success(`${label} скопійовано`)
    } catch {
      toast.error('Не вдалося скопіювати')
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (action.isBusy() || loading || !canEdit) return
    if (carDirty) {
      document.getElementById(carSaveId)?.focus()
      return
    }
    if (!dirty) {
      if (inline) toast.success('Усі зміни вже збережено')
      else onClose()
      return
    }
    if (!current || !form.phone.trim()) { toast.error("Телефон обов'язковий"); return }
    const attempt = action.begin()
    if (!attempt) return
    setActionKind('customer')
    try {
      const { data } = await customerApi.update(current.id, customerEditorUpdate(current, form, role))
      if (!attempt.isCurrent()) return
      fill(data)
      onSaved(data)
      toast.success('Картку клієнта збережено')
      if (!inline) onClose()
    } catch (error) { if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти клієнта') }
    finally { attempt.finish() }
  }

  async function saveCar() {
    if (!current || !canEdit || !carDirty) return
    if (action.isBusy() || loading || carsState !== 'ready') return
    if (!car.brand.trim() || !car.model.trim()) { toast.error('Вкажіть марку та модель'); return }
    const problem = customerVehicleProblem(car)
    if (problem) { toast.error(problem); return }
    const attempt = action.begin()
    if (!attempt) return
    setActionKind('car')
    try {
      const body = { brand:car.brand.trim(), model:car.model.trim(), year:car.year ? Number(car.year) : null, vin:car.vin.trim().toUpperCase() || null, notes:car.notes.trim() || null }
      const result = car.id
        ? await customerVehiclesApi.update(current.id, car.id, body)
        : await customerVehiclesApi.create(current.id, body)
      if (!attempt.isCurrent()) return
      const nextCars = car.id ? cars.map((item) => item.id === car.id ? result.data : item) : [result.data, ...cars]
      setCars(nextCars)
      onVehiclesChanged?.(nextCars)
      clearCar()
      toast.success(car.id ? 'Автомобіль оновлено' : 'Автомобіль додано')
    } catch (error) { if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти автомобіль') }
    finally { attempt.finish() }
  }

  async function deleteCar(item: CustomerVehicle) {
    if (!current || !canEdit || action.isBusy() || loading || carsState !== 'ready' || !confirm('Видалити ' + item.brand + ' ' + item.model + '?')) return
    const attempt = action.begin()
    if (!attempt) return
    setActionKind('car')
    try {
      await customerVehiclesApi.delete(current.id, item.id)
      if (!attempt.isCurrent()) return
      const nextCars = cars.filter((value) => value.id !== item.id)
      setCars(nextCars)
      onVehiclesChanged?.(nextCars)
      if (car.id === item.id) clearCar()
    } catch (error) { if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося видалити автомобіль') }
    finally { attempt.finish() }
  }

  const editingCar = addingCar || !!car.id || carDirty
  const saved = customerEditorValues(current ?? {})
  const cardDirty = (['discount_pct', 'price_tier_id', 'bonus_balance', 'card_barcode', 'loyalty_mode'] as const)
    .some(key => form[key] !== saved[key])
  const rate = current?.loyalty_mode === 'cashback' ? current.discount_pct ?? 0 : customerDiscountPct(current ?? {})
  const cardTitle = 'Картка' + (current?.card_barcode ? ' ' + current.card_barcode : '') +
    (current?.loyalty_mode === 'cashback' ? ' · бонуси ' : ' · знижка ') + String(rate).replace('.', ',') + '%'
  const content = !current ? <div className="py-12 text-center text-sm text-gray-500"><p>{loadError || 'Завантаження...'}</p>{loadError && <Button variant="secondary" onClick={() => setRevision((n) => n + 1)}>Повторити</Button>}</div> :
    <form onSubmit={submit} className="customer-sheet">
      {!inline && <div className="mb-3"><CustomerBalances customer={current} deposit={deposit}/></div>}
      <fieldset disabled={!canEdit || action.busy || loading} className="space-y-3">
        <CustomerContacts phone={form.phone} name={form.full_name} status={form.client_status} call={inline}
          copy={() => copyText(form.phone, 'Телефон')} onPhone={v => set('phone', v)} onName={v => set('full_name', v)}
          onStatus={canManageStatus ? v => set('client_status', v as 'client' | 'sto') : undefined}/>
        <CustomerColumns count={carsState === 'ready' ? cars.length : undefined} cardTitle={cardTitle} cardDirty={cardDirty}
          addCar={carsState === 'ready' && !editingCar ? () => setAddingCar(true) : undefined} garage={<>
          {current.primary_vin && !cars.some(item => item.vin === current.primary_vin) &&
            <p className="mb-3 break-all rounded-lg bg-slate-50 px-3 py-2 font-mono text-sm">VIN · {current.primary_vin}</p>}
          {carsState !== 'ready' && <p role="status" className="mb-3 text-sm text-gray-500">{carsState === 'loading' ? 'Завантажуємо автомобілі…' : 'Не вдалося завантажити автомобілі. Натисніть «Оновити дані» нижче.'}</p>}
          <fieldset disabled={carsState !== 'ready'}>
            {cars.length > 0 && <div className="mb-3 space-y-2">
              {cars.map((item, index) => <div key={item.id} className={'flex items-center gap-2 rounded-lg border px-3 py-2 ' +
                (car.id === item.id ? 'border-yellow-400 bg-yellow-50' : 'border-slate-200 bg-slate-50')}>
                <button type="button" aria-pressed={car.id === item.id} onClick={() => selectCar(item)} className="min-w-0 flex-1 text-left">
                  <span className="block break-words text-sm font-semibold">{item.brand} {item.model}{item.year ? ' · ' + item.year : ''}</span>
                  <span className="block break-all font-mono text-sm text-slate-600">{item.vin || 'VIN не вказано'}</span>
                  {item.notes && <span className="block break-words text-xs text-slate-500">{item.notes}</span>}
                </button>
                <button type="button" aria-label={'Видалити автомобіль №' + (index + 1)} title={'Видалити ' + item.brand + ' ' + item.model} onClick={() => deleteCar(item)}
                  className="shrink-0 rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={16}/></button>
              </div>)}
            </div>}
            <div hidden={!editingCar}>
            {cars.length > 0 && <p className="mb-2 text-sm font-medium text-slate-600">{car.id ? 'Редагування автомобіля' : 'Ще один автомобіль'}</p>}
            <CustomerCarInputs editing {...car} onBrand={v => setCar(c => ({ ...c, brand: v }))} onModel={v => setCar(c => ({ ...c, model: v }))}
              onYear={v => setCar(c => ({ ...c, year: v }))} onVin={v => setCar(c => ({ ...c, vin: v }))} onNotes={v => setCar(c => ({ ...c, notes: v }))}/>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button id={carSaveId} type="button" disabled={!carDirty} variant={carDirty ? 'primary' : 'secondary'} size="sm" loading={savingCar}
                icon={car.id ? <Save size={14}/> : <Plus size={14}/>} onClick={saveCar}>{car.id ? 'Зберегти автомобіль' : 'Додати автомобіль'}</Button>
              <Button type="button" variant="secondary" size="sm" onClick={clearCar}>Скасувати</Button>
            </div>
            </div>
          </fieldset>
        </>} pricing={<>
          <CustomerCardBarcodeField value={form.card_barcode} onChange={v => set('card_barcode', v)} disabled={saving}/>
          {canManageFinancials ? <>
            <div className="cc-pair">
              <label className="block text-sm font-medium text-gray-700">Тип картки
                <select value={form.loyalty_mode} onChange={e => set('loyalty_mode', e.target.value as 'discount' | 'cashback')} className="mt-1 block w-full rounded-lg border border-gray-200 px-2 font-normal">
                  <option value="discount">Знижка в касі</option><option value="cashback">Накопичення бонусів</option>
                </select>
              </label>
              <Input label={form.loyalty_mode === 'cashback' ? 'Накопичення, %' : 'Персональна знижка, %'} inputMode="decimal" value={form.discount_pct} onChange={e => set('discount_pct', e.target.value)}/>
            </div>
            {form.loyalty_mode !== 'cashback' && (tiers.length > 0 || form.price_tier_id) && <label className="block text-sm font-medium text-gray-700">Ціновий рівень
              <select value={form.price_tier_id} onChange={e => set('price_tier_id', e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-200 px-2 font-normal">
                <option value="">Персональна знижка з картки</option>
                {form.price_tier_id && !tiers.some(t => t.id === form.price_tier_id) && <option value={form.price_tier_id}>{current.price_tier?.name || 'Збережений рівень'}</option>}
                {tiers.map(tier => <option key={tier.id} value={tier.id}>{tier.name} ({tier.discount_pct}%)</option>)}
              </select>
            </label>}
            {form.loyalty_mode !== 'cashback' && form.price_tier_id &&
              <p className="text-sm text-amber-900">Діє відсоток рівня замість персонального.</p>}
            <Input label="Бонусів на рахунку, грн" inputMode="decimal" value={form.bonus_balance} onChange={e => set('bonus_balance', e.target.value)}/>
          </> : (
            <div className="space-y-2 text-sm text-gray-600">
              {canManageDiscount && <Input label="Персональна знижка, %" inputMode="decimal" value={form.discount_pct} onChange={(e) => set('discount_pct', e.target.value)} />}
              {form.loyalty_mode !== 'cashback' && form.price_tier_id && <p>Діє відсоток рівня замість персонального.</p>}
              <p>{form.loyalty_mode === 'cashback' && 'Цей клієнт накопичує бонуси. '}Бонуси й ціновий рівень змінює менеджер або адміністратор.</p>
            </div>
          )}
        </>}/>
        <CustomerExtras compact tags={form.tags} onTags={v => set('tags', v)} notes={form.notes} onNotes={v => set('notes', v)}
          email={form.email} onEmail={v => set('email', v)} birthday={form.birth_date} onBirthday={v => set('birth_date', v)}>
          {canManageFinancials && <details className="mt-3 text-sm"><summary className="cursor-pointer text-gray-600">Додаткові позначки клієнта</summary>
            <div className="cc-pair mt-2">
              <label>VIP рівень<select value={form.vip_level} onChange={(e) => set('vip_level', e.target.value as typeof form.vip_level)} className="mt-1 w-full rounded-lg border p-2"><option value="standard">Стандартний</option><option value="bronze">Бронзовий</option><option value="silver">Срібний</option><option value="gold">Золотий</option></select></label>
              <label>Ризик-профіль<select value={form.risk_profile} onChange={(e) => set('risk_profile', e.target.value as typeof form.risk_profile)} className="mt-1 w-full rounded-lg border p-2"><option value="low">Низький</option><option value="medium">Середній</option><option value="high">Високий</option></select></label>
            </div>
          </details>}
        </CustomerExtras>
      </fieldset>
      <div className="cc-footer mt-3 rounded-xl px-3">
        {carDirty && <p id={carSequenceId} role="status" className="mb-2 text-xs text-amber-800">Спочатку збережіть автомобіль або скасуйте його зміни. Потім збережіть картку клієнта.</p>}
        <div className="cc-actions">
          <Button type="submit" disabled={carDirty || !canEdit || loading || savingCar} aria-describedby={carDirty ? carSequenceId : undefined} loading={saving} icon={<Save size={16}/>}>Зберегти картку</Button>
          <Button type="button" variant="secondary" disabled={action.busy || loading} onClick={() => {
            if (action.isBusy() || (dirty && !confirm('Завантажити свіжі дані? Незбережені зміни цієї картки буде втрачено.'))) return
            if (inline && onRefresh) onRefresh()
            else setRevision(n => n + 1)
          }}>Оновити дані</Button>
          {!inline && <Button type="button" variant="secondary" disabled={action.busy} onClick={requestClose}>Закрити</Button>}
        </div>
      </div>
    </form>
  return inline ? content : <Modal open={open} onClose={requestClose} title="Картка клієнта" size="xl">{content}</Modal>
}
