import { CopyValue } from '@/components/CopyValue'
import { visibleSku } from '@/features/products/visibleSku'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import { ReadFailure } from '@/components/ui/ReadFailure'
import { invoiceActions, invoiceActionError } from './invoiceActions'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { useState, useEffect, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Tag, Trash2 } from 'lucide-react'
import { supplierApi } from './supplierApi'
import { announceInvoiceArrival } from '@/features/orders/OrderArrivalModal'
import { sourceForPaymentMethod, methodForPaymentSource } from './supplierPaymentSelection'
import type { SupplyInvoice } from '@/types/supplier'
import { Layout } from '@/components/Layout'
import { Button, Badge, Card } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatMoney, formatDate } from '@/lib/utils'
import { LabelPrintModal } from './LabelPrintModal'
import { useAuthStore } from '@/stores/authStore'
import { Modal, Input } from '@/components/ui'
import { ADVANCE_NOTE, useSupplierAdvance } from './supplierAdvance'
import type { InvoicePaymentSource } from './invoiceFormModel'
import { shiftApi } from '@/features/pos/shiftApi'

const STATUS_BADGE: Record<string, 'yellow' | 'green' | 'red'> = {
  draft: 'yellow', posted: 'green', cancelled: 'red',
}
const STATUS_LABEL: Record<string, string> = {
  draft: 'Чернетка', posted: 'Проведено', cancelled: 'Скасовано',
}

export default function InvoiceDetailPage() {
  const { open, back } = useViewNavigation('/suppliers/invoices')
  const { id } = useParams()
  const requests = useLatestRequest(id)
  const [invoice, setInvoice] = useState<SupplyInvoice | null>(null)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const actionLock = useRef(false)
  const [labelModal, setLabelModal]       = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentError, setPaymentError] = useState('')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'transfer'>('cash')
  const [fundSource, setFundSource] = useState<InvoicePaymentSource>('cashbox')
  const [paymentNote, setPaymentNote] = useState('')

  const userRole = useAuthStore((s) => s.session?.user?.app_metadata?.role as string | undefined)
  const actions = invoiceActions(invoice, userRole)
  const canDelete = actions.canDelete
  const advance = useSupplierAdvance(actions.canPay ? invoice?.supplier_id : null, invoice?.edit_revision).amount
  const paidBefore = Number(invoice?.paid_amount ?? 0)
  const advanceText = paidBefore > 0 ? '\n\nОплата ' + formatMoney(paidBefore) + ' лишиться за постачальником як аванс і зарахується в наступну накладну.' : ''

  function reportActionError(error: unknown, fallback: string) {
    toast.error(invoiceActionError(error, fallback))
    if (error instanceof Error && error.message.includes('DOCUMENT_CONFLICT')) load()
  }

  async function handleDelete() {
    if (!actions.canDelete || actionLock.current) return
    if (!confirm('Видалити неоплачену чернетку накладної? Залишки товарів не зміняться.')) return
    actionLock.current = true
    setActionLoading(true)
    try {
      await supplierApi.deleteInvoice(id!, invoice?.edit_revision)
      toast.success('Накладну видалено')
      back()
    } catch (error) {
      reportActionError(error, 'Не вдалося видалити чернетку')
    } finally {
      actionLock.current = false
      setActionLoading(false)
    }
  }

  const [failed, setFailed] = useState(false)
  function load() {
    setFailed(false)
    const current = requests.begin()
    setLoading(true)
    supplierApi.getInvoice(id!).then((res) => { if (current()) setInvoice(res.data) }).catch(() => {
      if (!current()) return
      setFailed(true)
    }).finally(() => { if (current()) setLoading(false) })
  }

  useEffect(() => {
    setPaymentOpen(false)
    setPaymentNote('')
    setPaymentError('')
    load()
  }, [id])

  async function handlePost() {
    if (!actions.canPost || actionLock.current) return
    if (!confirm('Провести накладну? Це збільшить залишки товарів на складі.')) return
    actionLock.current = true
    setActionLoading(true)
    try {
      await supplierApi.postInvoice(id!, invoice?.edit_revision)
      toast.success('Накладну проведено')
      void announceInvoiceArrival(id)
      load()
    } catch (error) {
      reportActionError(error, 'Помилка проведення')
    } finally {
      actionLock.current = false
      setActionLoading(false)
    }
  }

  async function handleCancel() {
    if (!actions.canCancel || actionLock.current) return
    if (!confirm('Скасувати накладну? Товари будуть списані зі складу.' + advanceText)) return
    actionLock.current = true
    setActionLoading(true)
    try {
      await supplierApi.cancelInvoice(id!, invoice?.edit_revision)
      toast.success('Накладну скасовано')
      load()
    } catch (error) {
      reportActionError(error, 'Помилка скасування')
    } finally {
      actionLock.current = false
      setActionLoading(false)
    }
  }

  // Редагування проведеної накладної: безпечно через скасування (повертає залишки)
  // + відкриття копії-чернетки з тими самими позиціями. Далі правиш і проводиш заново.
  async function handleEditPosted() {
    if (!actions.canCancel || actionLock.current) return
    if (!confirm('Щоб редагувати проведену накладну, її буде СКАСОВАНО (залишки повернуться зі складу), і відкриється копія для правок.\n\nПотім потрібно буде провести її заново.' + advanceText + '\n\nПродовжити?')) return
    actionLock.current = true
    setActionLoading(true)
    try {
      await supplierApi.cancelInvoice(id!, invoice?.edit_revision)
      open(`/suppliers/invoices/new?clone=${id}&edit=1`)
    } catch (error) {
      reportActionError(error, 'Не вдалося підготувати накладну до редагування')
      actionLock.current = false
      setActionLoading(false)
    }
  }

  async function handleSupplierPayment() {
    if (!invoice || !actions.canPay || actionLock.current) return
    const amount = parseMoneyInput(paymentAmount)
    if (amount === null) { setPaymentError(moneyFormatHint); return }
    const debt = Math.max(0, invoice.total - (invoice.paid_amount ?? 0))
    if (!Number.isFinite(amount) || amount <= 0 || amount > debt) {
      setPaymentError('Сума має бути більшою за нуль і не перевищувати ' + formatMoney(debt))
      return
    }
    if (fundSource === 'supplier_advance' && amount > advance) {
      setPaymentError('Авансу лише ' + formatMoney(advance) + '. Зменште суму.')
      return
    }
    actionLock.current = true
    setPaymentError('')
    setActionLoading(true)
    try {
      const currentShift = fundSource === 'cashbox'
        ? await shiftApi.current()
        : null
      const shiftId = (currentShift as any)?.data?.id ?? null
      if (fundSource === 'cashbox' && !shiftId) {
        setPaymentError('Щоб платити з каси, спочатку відкрийте касову зміну')
        return
      }
      await supplierApi.payInvoice(id!, {
        expected_revision: invoice.edit_revision,
        amount,
        payment_method: paymentMethod,
        fund_source: fundSource,
        shift_id: shiftId,
        note: paymentNote.trim() || (fundSource === 'supplier_advance' ? ADVANCE_NOTE : null),
      })
      toast.success('Оплату постачальнику записано')
      setPaymentOpen(false)
      setPaymentNote('')
      load()
    } catch (err) {
      setPaymentError(invoiceActionError(err, 'Запис оплати не підтверджено. Звірте накладну перед наступною оплатою.'))
      if (err instanceof Error && err.message.includes('DOCUMENT_CONFLICT')) { setPaymentOpen(false); load() }
    } finally {
      actionLock.current = false
      setActionLoading(false)
    }
  }


  if (failed) return <Layout title="Накладна" onBack={back}><ReadFailure message="Не вдалося завантажити накладну. Перевірте її стан перед наступною дією." retry={load} /></Layout>
  if (loading || !invoice || invoice.id !== id) {
    return <Layout title="Завантаження..."><div className="text-gray-400 text-sm">Завантаження...</div></Layout>
  }

  return (
    <>
    <Layout
      title={invoice.invoice_number ? `Накладна ${invoice.invoice_number}` : `Накладна без № · ${formatDate(invoice.created_at)}`}
      onBack={back}
      actions={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => open(`/suppliers/invoices/new?clone=${id}`)}>
            Створити копію
          </Button>
          {invoice.status === 'draft' && (
            <>
              {canDelete && (
                <Button variant="danger-outline" icon={<Trash2 size={15} />} onClick={handleDelete} disabled={actionLoading}>
                  {actionLoading ? '...' : 'Видалити'}
                </Button>
              )}
              <Button variant="outline" onClick={() => open(`/suppliers/invoices/${id}/edit`)}>
                Редагувати
              </Button>
              <Button onClick={handlePost} disabled={actionLoading || !actions.canPost}>
                {actionLoading ? '...' : 'Провести'}
              </Button>
            </>
          )}
          {invoice.status === 'posted' && (
            <>
              <Button variant="secondary" icon={<Tag size={15} />} onClick={() => setLabelModal(true)}>
                Друк етикеток
              </Button>
              {actions.canCancel && <Button variant="outline" onClick={handleEditPosted} disabled={actionLoading}>
                Скасувати і редагувати копію
              </Button>}
              {actions.canCancel && <Button variant="danger-outline" onClick={handleCancel} disabled={actionLoading}>
                {actionLoading ? '...' : 'Скасувати'}
              </Button>}
            </>
          )}

        </div>
      }
    >
      {invoice.status === 'draft' && !invoice.supplier_id && <p role="alert" className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Відредагуйте накладну та виберіть постачальника перед оплатою або проведенням.</p>}
      {!!invoice.price_review?.length && <p role="alert" className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Звірте ціни в картках після скасування. {invoice.price_review.join(', ')}</p>}
      {actions.cancelled && (
        <div role="status" className="mb-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          Накладну скасовано. Вона більше не додає залишків і не створює боргу постачальнику.
          Документ збережено в історії разом зі скасуванням — повторно видаляти його не потрібно.
        </div>
      )}
      {/* Інформація */}
      <Card className="mb-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm [overflow-wrap:anywhere]">
          <div>
            <p className="text-gray-500 text-xs mb-1">Постачальник</p>
            <p className="font-medium">{invoice.supplier?.name ?? '—'}</p>
          </div>
          <div>
            <p className="text-gray-500 text-xs mb-1">Статус</p>
            <Badge color={STATUS_BADGE[invoice.status] ?? 'gray'}>{STATUS_LABEL[invoice.status] ?? invoice.status}</Badge>
          </div>
          <div>
            <p className="text-gray-500 text-xs mb-1">Сума</p>
            <p className="font-mono font-bold text-lg tabular-nums">{formatMoney(invoice.total)}</p>
          </div>
          <div>
            <p className="text-gray-500 text-xs mb-1">Дата</p>
            <p className="font-medium">{formatDate(invoice.created_at)}</p>
          </div>
        </div>
        {invoice.notes && (
          <p className="text-sm text-gray-600 mt-4 pt-4 border-t border-gray-100">{invoice.notes}</p>
        )}
        {/* Оплата постачальнику */}
        {(() => {
          const paid = invoice.paid_amount ?? 0
          const debt = actions.debt
          if (actions.cancelled) return paid > 0
            ? <p className="mt-4 border-t border-gray-100 pt-4 text-sm text-gray-700">За накладною було сплачено <strong className="whitespace-nowrap">{formatMoney(paid)}</strong>. Ця сума пішла в аванс постачальника.</p>
            : null
          return (
            <div className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <span className="text-gray-600">Оплачено: <strong className="whitespace-nowrap text-green-600">{formatMoney(paid)}</strong></span>
              {debt > 0 ? (
                <>
                  <span className="text-gray-600">Борг постачальнику: <strong className="whitespace-nowrap text-red-600">{formatMoney(debt)}</strong></span>
                  {actions.canPay && <Button variant="outline" disabled={actionLoading}
                    onClick={() => {
                      setPaymentError('')
                      setPaymentAmount(((advance > 0 ? Math.min(advance, debt) : debt) / 100).toFixed(2))
                      if (advance > 0) { setFundSource('supplier_advance'); setPaymentMethod('transfer') }
                      else if (fundSource === 'supplier_advance') { setFundSource('cashbox'); setPaymentMethod('cash') }
                      setPaymentOpen(true)
                    }}>
                    Доплатити
                  </Button>}
                </>
              ) : (
                <span className="text-green-600 font-semibold">✓ Оплачено повністю</span>
              )}
              {actions.paidLocked && <p className="w-full text-sm text-gray-600">Накладну вже оплачено, тому скасувати чи переробити її може лише власник.</p>}
            </div>
          )
        })()}
      </Card>

      {/* Позиції */}
      <Card padding="none">
        <div className="px-4 py-3 border-b border-gray-100">
          <span className="text-sm font-semibold text-gray-800">Позиції ({invoice.items?.length ?? 0})</span>
        </div>
        <table className="w-full text-sm adaptive-records invoice-records">
          <thead>
            <tr className="text-xs text-gray-500 uppercase border-b border-gray-100">
              <th className="text-left px-4 py-2">Товар</th>
              <th className="text-left px-2 py-2 w-32">Комірка</th>
              <th className="text-right px-2 py-2 w-20">Кількість</th>
              <th className="text-right px-2 py-2 w-28">Ціна закупівлі</th>
              <th className="text-right px-4 py-2 w-28">Сума</th>
            </tr>
          </thead>
          <tbody>
            {(invoice.items ?? []).map((item) => (
              <tr key={item.id} className="border-b border-gray-50 hover:bg-gray-50/50">
                <td className="px-4 py-2 font-medium">
                  {item.product?.name ?? '—'}
                  {visibleSku(item.product?.sku) && <CopyValue value={visibleSku(item.product?.sku)} label="Артикул" className="ml-1 !min-h-7 align-middle font-mono text-xs text-gray-500" />}
                </td>
                <td data-caption="Комірка" className="px-2 py-2 font-mono">
                  {item.product?.storage_bin ? (
                    <span className="px-1.5 py-0.5 rounded bg-yellow-50 border border-yellow-200/50 text-yellow-800 text-xs font-bold font-mono">
                      📍 {item.product.storage_bin}
                    </span>
                  ) : (
                    <span className="text-gray-400 text-xs italic">немає</span>
                  )}
                </td>
                <td data-caption="Кількість" className="px-2 py-2 text-right">{item.qty} {item.product?.unit ?? ''}</td>
                <td data-caption="Закупка" className="px-2 py-2 whitespace-nowrap text-right font-mono">{formatMoney(item.purchase_price)}</td>
                <td data-caption="Сума" className="px-4 py-2 whitespace-nowrap text-right font-mono font-semibold">{formatMoney(item.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold bg-gray-50">
              <td colSpan={4} className="px-4 py-2 text-right">Всього:</td>
              <td className="px-4 py-2 text-right font-mono">{formatMoney(invoice.total)}</td>
            </tr>
          </tfoot>
        </table>
      </Card>
    </Layout>

    {labelModal && invoice && (
      <LabelPrintModal
        open={labelModal}
        onClose={() => setLabelModal(false)}
        invoice={invoice}
      />
    )}
    <Modal open={paymentOpen && !loading && invoice?.id === id} onClose={() => { if (!actionLock.current) setPaymentOpen(false) }} title="Оплата постачальнику" size="sm">
      <fieldset className="min-w-0 space-y-4" disabled={actionLoading} onChange={() => setPaymentError('')}>
        <Input label="Сума, грн" error={paymentError} inputMode="decimal" autoFocus
          value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} />
        {fundSource !== 'supplier_advance' && <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Спосіб оплати</label>
          <select value={paymentMethod} onChange={(e) => {
            const next = e.target.value as typeof paymentMethod
            setPaymentMethod(next)
            setFundSource(sourceForPaymentMethod(next, fundSource))
          }}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm">
            <option value="cash">Готівка</option>
            <option value="card">Картка / термінал</option>
            <option value="transfer">Банківський переказ</option>
          </select>
        </div>}
        <div>
          <label className="mb-1 block text-sm font-medium text-gray-700">Звідки взяті гроші</label>
          <select value={fundSource} onChange={(e) => {
            const next = e.target.value as typeof fundSource
            setFundSource(next)
            setPaymentMethod(methodForPaymentSource(next, paymentMethod))
            if (invoice) setPaymentAmount(((next === 'supplier_advance' ? Math.min(advance, actions.debt) : actions.debt) / 100).toFixed(2))
          }}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm">
            {advance > 0 && <option value="supplier_advance">Аванс постачальника ({formatMoney(advance)})</option>}
            <option value="cashbox">З каси магазину</option>
            <option value="owner_funds">Власні кошти власника</option>
            <option value="bank_account">Розрахунковий рахунок</option>
            <option value="business_card">Картка підприємства</option>
          </select>
          {fundSource === 'cashbox' && (
            <p className="mt-1 text-xs text-gray-500">Сума буде записана як виймання з поточної касової зміни.</p>
          )}
        </div>
        <Input label="Примітка (необов’язково)" value={paymentNote}
          onChange={(e) => setPaymentNote(e.target.value)} placeholder="Номер платежу або пояснення" />
        <div className="flex gap-3 pt-1">
          <Button variant="secondary" onClick={() => setPaymentOpen(false)} className="flex-1">Скасувати</Button>
          <Button onClick={handleSupplierPayment} loading={actionLoading} className="flex-1">Записати оплату</Button>
        </div>
      </fieldset>
    </Modal>
    </>
  )
}
