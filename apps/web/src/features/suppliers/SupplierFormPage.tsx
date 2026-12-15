import { useState, useEffect } from 'react'
import { useAuthStore } from '@/stores/authStore'
import { useParams } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { supplierApi } from './supplierApi'
import type { SupplierFormData } from '@/types/supplier'
import { Layout } from '@/components/Layout'
import { Button, Input, Card } from '@/components/ui'
import { toast } from '@/components/ui/Toast'

const EMPTY: SupplierFormData = { name: '', phone: '', email: '', contact_name: '', notes: '' }

export default function SupplierFormPage() {
  const { back } = useViewNavigation('/suppliers')
  const { id } = useParams()
  const isEdit = Boolean(id)
  const [form, setForm] = useState<SupplierFormData>(EMPTY)
  const role = useAuthStore(s => s.session?.user.app_metadata?.role)
  const canArchive = isEdit && (role === 'owner' || role === 'admin')
  const [active, setActive] = useState(true)
  const [activeChanged, setActiveChanged] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(isEdit)

  useEffect(() => {
    if (id) {
      supplierApi.get(id).then((res) => {
        const s = res.data
        setActive(s.is_active !== false)
        setActiveChanged(false)
        setForm({
          name: s.name,
          phone: s.phone ?? '',
          email: s.email ?? '',
          contact_name: s.contact_name ?? '',
          notes: s.notes ?? '',
        })
      }).catch(() => {
        toast.error('Не вдалось завантажити постачальника')
        back()
      }).finally(() => setLoading(false))
    }
  }, [id])

  function set<K extends keyof SupplierFormData>(k: K, v: SupplierFormData[K]) {
    setForm((prev) => ({ ...prev, [k]: v }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (loading || saving) return
    if (!form.name.trim()) { toast.error('Назва обов\'язкова'); return }

    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        ...(canArchive && activeChanged ? { is_active: active } : {}),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        contact_name: form.contact_name.trim() || null,
        notes: form.notes.trim() || null,
      }
      if (isEdit) {
        await supplierApi.update(id!, body)
        toast.success('Постачальника оновлено')
      } else {
        await supplierApi.create(body)
        toast.success('Постачальника створено')
      }
      back()
    } catch {
      toast.error('Помилка збереження')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <Layout title="Завантаження..."><div className="text-gray-400 text-sm">Завантаження...</div></Layout>

  return (
    <Layout
      title={isEdit ? 'Редагувати постачальника' : 'Новий постачальник'}
      onBack={back}
    >
      <form onSubmit={handleSubmit} className="max-w-xl">
        <Card className="space-y-4">
          <Input label="Назва *" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Назва компанії" required />
          <Input label="Телефон" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+380501234567" />
          <Input label="Email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="email@example.com" />
          <Input label="Контактна особа" value={form.contact_name} onChange={(e) => set('contact_name', e.target.value)} placeholder="ПІБ" />
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Нотатки</label>
            <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400"
              rows={3} placeholder="Додаткова інформація..." />
          </div>
          {canArchive && <label className="flex items-start gap-2 text-sm">
            <input className="mt-1 h-4 w-4" type="checkbox" checked={active} onChange={e => { setActive(e.target.checked); setActiveChanged(true) }} />
            <span>Активний постачальник<span className="block text-gray-600">Зніміть позначку, якщо більше не закуповуєте тут. Історія та борги збережуться.</span></span>
          </label>}
          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={saving}>
              {saving ? 'Збереження...' : isEdit ? 'Зберегти' : 'Створити'}
            </Button>
            <Button type="button" variant="outline" onClick={back}>
              Скасувати
            </Button>
          </div>
        </Card>
      </form>
    </Layout>
  )
}
