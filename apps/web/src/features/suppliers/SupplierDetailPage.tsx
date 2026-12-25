import { useState, useEffect } from 'react'
import { CopyValue } from '@/components/CopyValue'
import { useParams } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Edit3, Plus } from 'lucide-react'
import { supplierApi } from './supplierApi'
import type { Supplier } from '@/types/supplier'
import { SupplierInvoiceHistory } from './SupplierInvoiceHistory'
import { Layout } from '@/components/Layout'
import { Button, Badge, Card } from '@/components/ui'
import { toast } from '@/components/ui/Toast'

export default function SupplierDetailPage() {
  const { open, back } = useViewNavigation('/suppliers')
  const { id } = useParams()
  const [supplier, setSupplier]   = useState<Supplier | null>(null)
  const [loading, setLoading]     = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    supplierApi.get(id!).then(res => { if (!cancelled) setSupplier(res.data) })
      .catch(() => {
        if (cancelled) return
        toast.error('Не вдалось завантажити постачальника')
        back()
      }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [id])

  if (loading || !supplier) {
    return <Layout title="Завантаження..."><div className="text-gray-400 text-sm">Завантаження...</div></Layout>
  }


  return (
    <Layout
      title={supplier.name}
      onBack={back}
      actions={
        // 29.11.2026 (огляд кнопок): «Накладна» в шапці дублювала «+ Нова накладна» над списком накладних — лишилась одна, біля списку.
        <Button icon={<Edit3 size={16} />} onClick={() => open(`/suppliers/${supplier.id}/edit`)}>
          Редагувати
        </Button>
      }
    >
      {/* Інформація */}
      <Card className="mb-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <p className="text-gray-500 text-xs mb-1">Телефон</p>
            {supplier.phone ? <CopyValue value={supplier.phone} label="Телефон" className="-ml-1 font-medium" /> : <p className="font-medium">—</p>}
          </div>
          <div>
            <p className="text-gray-500 text-xs mb-1">Email</p>
            <p className="font-medium">{supplier.email ?? '—'}</p>
          </div>
          <div>
            <p className="text-gray-500 text-xs mb-1">Контакт</p>
            <p className="font-medium">{supplier.contact_name ?? '—'}</p>
          </div>
          <div>
            <p className="text-gray-500 text-xs mb-1">Статус</p>
            <Badge color={supplier.is_active ? 'green' : 'red'}>{supplier.is_active ? 'Активний' : 'Неактивний'}</Badge>
          </div>
        </div>
        {supplier.notes && (
          <p className="text-sm text-gray-600 mt-4 pt-4 border-t border-gray-100">{supplier.notes}</p>
        )}
      </Card>

      {/* Приходні накладні */}
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-gray-800">Приходні накладні</h3>
        <Button size="sm" icon={<Plus size={14} />} onClick={() => open(`/suppliers/invoices/new?supplier_id=${supplier.id}`)} data-supplier-new-invoice>
          Нова накладна
        </Button>
      </div>
      <SupplierInvoiceHistory key={supplier.id} supplierId={supplier.id} open={open} />
    </Layout>
  )
}
