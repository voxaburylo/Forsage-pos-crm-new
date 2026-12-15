import { useState, useEffect } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { cardCodeFromParam } from './cardBatchModel'
import { Save } from 'lucide-react'
import { customerApi } from './customerApi'
import { pricingApi } from '@/features/admin/pricingApi'
import type { PriceTier } from '@/features/admin/pricingApi'
import { CustomerContacts, CustomerColumns, CustomerCarInputs, CustomerExtras } from './CustomerFields'
import { customerVehicleProblem } from './customerEntry'
import { Layout } from '@/components/Layout'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { useAuthStore } from '@/stores/authStore'
import { canEditCustomerCard, canManageCustomerStatus } from './customerEditPermissions'
import { CustomerCardBarcodeField } from './CustomerCardBarcodeField'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { CustomerCreationLoyaltyFields } from './CustomerCreationLoyaltyFields'
import { customerCreationLoyaltyPayload, customerPhoneFromSearch, type CustomerLoyaltyMode } from './customerCreateModel'
import { CustomerPhoneNotice } from './CustomerPhoneNotice'

interface FormData {
  phone:         string
  full_name:     string
  email:         string
  notes:         string
  tags:          string[]
  price_tier_id: string
  card_barcode:  string
  discount_pct:  string
  loyalty_mode: CustomerLoyaltyMode
  client_status: string
  car_brand:     string
  car_model:     string
  car_year:      string
  car_vin:       string
}

const EMPTY: FormData = {
  phone: '', full_name: '', email: '', notes: '', tags: [], price_tier_id: '',
  card_barcode: '', discount_pct: '0', loyalty_mode: 'discount', client_status: 'client',
  car_brand: '', car_model: '', car_year: '', car_vin: '',
}

export default function CustomerFormPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  if (id && id !== 'new') return <Navigate to={`/customers/${id}`} replace state={location.state} />
  return <CustomerForm key={location.key} />
}

function CustomerForm() {
  const navigate = useNavigate()
  const location = useLocation()
  const navigation = useViewNavigation('/customers')
  const role = useAuthStore((s) => s.session?.user?.app_metadata?.role as string | undefined)
  const canEdit = canEditCustomerCard(role)
  const canManageStatus = canManageCustomerStatus(role)

  // План B2 (23.11.2026): «Новий клієнт із цією карткою» — каса передає код вільної картки в адресі.
  const cardFromLink = cardCodeFromParam(new URLSearchParams(useLocation().search).get('card'))
  const [tiers, setTiers]   = useState<PriceTier[]>([])
  const userId = useAuthStore((s) => s.session?.user.id ?? '')
  const [initial] = useState(() => cardFromLink ? { ...EMPTY, card_barcode: cardFromLink } : ({ ...EMPTY,
    phone: userId && location.state?.scopeKey === userId && typeof location.state?.phone === 'string'
      ? customerPhoneFromSearch(location.state.phone) : '' }))
  const [form, setForm] = useState<FormData>(initial)
  const action = useScopedAction(`new:${userId}:${role ?? ''}`)
  const saving = action.busy
  const leave = useUnsavedChanges(JSON.stringify(form) !== JSON.stringify(initial), saving)

  useEffect(() => {
    pricingApi.listTiers().then((res) => setTiers(res.data)).catch(() => {})
  }, [])

  function set(field: keyof FormData, value: string) {
    setForm((f) => ({ ...f, [field]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (action.isBusy() || !canEdit) return
    if (!form.phone.trim()) { toast.error("Телефон обов'язковий"); return }

    const problem = customerVehicleProblem({ brand: form.car_brand, model: form.car_model, year: form.car_year, vin: form.car_vin })
    if (problem) { toast.error(problem); return }
    const attempt = action.begin()
    if (!attempt) return
    try {
      const body = {
        phone:         form.phone.trim(),
        full_name:     form.full_name.trim(),
        email:         form.email.trim(),
        notes:         form.notes.trim(),
        tags:          form.tags,
        ...(canManageStatus ? { client_status: form.client_status } : {}),
        ...customerCreationLoyaltyPayload(role, form),
        card_barcode:  form.card_barcode.trim() || null,
        ...((form.car_vin.trim() || form.car_brand.trim() || form.car_model.trim()) ? {
          vehicle: {
            brand: form.car_brand.trim() || 'Авто',
            model: form.car_model.trim() || '—',
            year: form.car_year ? Number(form.car_year) : null,
            vin: form.car_vin.trim().toUpperCase() || null,
          },
        } : {}),
      }
      const result = await customerApi.create(body as Parameters<typeof customerApi.create>[0])
      if (!attempt.isCurrent()) return
      if (result.meta?.reused) {
        toast.success(result.meta.card_attached
          ? result.meta.vehicle_added ? 'Клієнт уже є — картку й автомобіль додано' : 'Клієнт уже є — штрихкод картки збережено'
          : result.meta.vehicle_added
          ? 'Клієнт уже існував — нове авто додано в його картку'
          : 'Клієнт уже існує — відкрито його картку')
      } else {
        toast.success(result.meta?.vehicle_added ? 'Клієнта й автомобіль створено' : 'Клієнта створено')
      }
      leave.allowLeave()
      navigate(`/customers/${result.data.id}`, { replace: true, state: location.state })
    } catch (e) {
      if (attempt.isCurrent()) toast.error(e instanceof Error ? e.message : 'Помилка збереження')
    } finally {
      attempt.finish()
    }
  }

  return (
    <Layout title="Новий клієнт" onBack={navigation.back}>
      <form className="customer-sheet mx-auto max-w-6xl" onSubmit={handleSubmit}>
        <fieldset disabled={saving || !canEdit} className="space-y-3">
          <CustomerContacts autoFocus phone={form.phone} name={form.full_name} status={form.client_status}
            onPhone={v => set('phone', v)} onName={v => set('full_name', v)} onStatus={canManageStatus ? v => set('client_status', v) : undefined}/>
          {canEdit && <CustomerPhoneNotice phone={form.phone} />}
          <CustomerColumns garage={<>
            <CustomerCarInputs brand={form.car_brand} model={form.car_model} year={form.car_year} vin={form.car_vin}
              onBrand={v => set('car_brand', v)} onModel={v => set('car_model', v)} onYear={v => set('car_year', v)} onVin={v => set('car_vin', v)}/>
            <p className="mt-3 text-xs text-gray-500">Якщо телефон уже є в базі, нове авто додасться до наявної картки.</p>
          </>} pricing={<>
            <CustomerCardBarcodeField value={form.card_barcode} onChange={v => set('card_barcode', v)} disabled={saving} />
            <CustomerCreationLoyaltyFields role={role} mode={form.loyalty_mode} discount={form.discount_pct} tierId={form.price_tier_id} tiers={tiers}
              onModeChange={v => set('loyalty_mode', v)} onDiscountChange={v => set('discount_pct', v)} onTierChange={v => set('price_tier_id', v)} />
          </>}/>
          <CustomerExtras tags={form.tags} onTags={tags => setForm(f => ({ ...f, tags }))} email={form.email}
            onEmail={v => set('email', v)} notes={form.notes} onNotes={v => set('notes', v)}/>
        </fieldset>
        <div className="cc-footer cc-actions mt-3 rounded-xl px-3">
          <Button type="submit" loading={saving} disabled={!canEdit} icon={<Save size={16}/>}>Створити клієнта</Button>
          <Button type="button" disabled={saving} variant="secondary" onClick={() => { if (!action.isBusy()) navigation.back() }}>Скасувати</Button>
        </div>
      </form>
    </Layout>
  )
}
