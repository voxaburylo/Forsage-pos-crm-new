import { Button, Card } from '@/components/ui'
import { formatMoney } from '@/lib/utils'
import type { InvoiceFundSource, InvoicePaymentMethod } from './invoiceFormModel'
import { kopecksForForm } from './invoiceFormModel'
import type { invoicePaymentPlan } from './invoiceMoney'
import { methodForPaymentSource, sourceForPaymentMethod } from './supplierPaymentSelection'

const FIELD = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400'

/** Оплата в новій накладній. Винесено з InvoiceFormPage.tsx 24.12.2026; рахує й записує, як і раніше, сама форма. */
export function InvoicePaymentCard({ total, value, onChange, preview, advance }: {
  /** Скільки лишилось оплатити після авансу. */
  total: number
  advance?: { used: number; left: number; enabled: boolean; failed: boolean; onToggle: (enabled: boolean) => void }
  value: { paidAmount: string; payFullNow: boolean; cashboxPaidAmount: string; paymentMethod: InvoicePaymentMethod; fundSource: InvoiceFundSource }
  onChange: (next: Partial<typeof value>) => void
  preview: ReturnType<typeof invoicePaymentPlan>
}) {
  const { paidAmount, payFullNow, cashboxPaidAmount, paymentMethod, fundSource } = value
  const full = (total / 100).toFixed(2)
  const debt = total - preview.paid
  return (
    <Card className="mb-6">
      <div className="mb-3 flex flex-wrap items-center gap-x-2">
        <span className="text-sm font-bold text-gray-800">💵 Оплата постачальнику</span>
        <span className="text-xs text-gray-500">скільки заплатили зараз — решта піде в борг</span>
      </div>
      {advance && (advance.used > 0 || advance.left > 0) && (
        <label className="mb-3 flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900">
          <input type="checkbox" className="h-5 w-5 shrink-0" checked={advance.enabled} onChange={event => advance.onToggle(event.target.checked)} />
          <span>Зарахувати аванс постачальника <strong className="whitespace-nowrap">{formatMoney(advance.enabled ? advance.used : advance.left)}</strong>
            {advance.enabled && advance.left > 0 && <> · залишиться <span className="whitespace-nowrap">{formatMoney(advance.left)}</span></>}</span>
        </label>
      )}
      {advance?.failed && <p role="alert" className="mb-3 text-sm text-red-700">Не вдалося перевірити аванс постачальника. Перевірте його перед оплатою.</p>}
      {/* 24.12.2026: дві готові відповіді — поруч і однакові, а не розкидані за полями. */}
      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex">
        <Button type="button" variant="outline" onClick={() => onChange({ payFullNow: true, paidAmount: full,
          ...(fundSource === 'split_cashbox_owner' && !cashboxPaidAmount ? { cashboxPaidAmount: full } : {}) })}>
          Оплатити повністю
        </Button>
        <Button type="button" variant="outline" onClick={() => onChange({ payFullNow: false, paidAmount: '0', cashboxPaidAmount: '' })}>
          Без оплати (в борг)
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:max-w-2xl sm:grid-cols-3">
        <label className="block">
          <span className="block text-xs font-medium text-gray-500 mb-1">Сума оплати, грн</span>
          <input type="text" inputMode="decimal" aria-label="Сума оплати, грн" value={payFullNow ? full : paidAmount} placeholder="0.00"
            onChange={event => onChange({ payFullNow: false, paidAmount: event.target.value })} className={FIELD + ' text-right font-semibold'} />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-gray-500 mb-1">Спосіб</span>
          <select value={paymentMethod} className={FIELD}
            onChange={event => { const next = event.target.value as InvoicePaymentMethod; onChange({ paymentMethod: next, fundSource: sourceForPaymentMethod(next, fundSource) }) }}>
            <option value="cash">Готівка</option>
            <option value="card">Картка</option>
            <option value="transfer">Переказ</option>
          </select>
        </label>
        <label className="col-span-2 block sm:col-span-1">
          <span className="block text-xs font-medium text-gray-500 mb-1">Звідки гроші</span>
          <select value={fundSource} className={FIELD}
            onChange={event => { const next = event.target.value as InvoiceFundSource; onChange({ fundSource: next, paymentMethod: methodForPaymentSource(next, paymentMethod) }) }}>
            <option value="cashbox">З каси магазину</option>
            <option value="split_cashbox_owner">Частково: каса + власні кошти</option>
            <option value="owner_funds">Власні кошти власника</option>
            <option value="bank_account">Розрахунковий рахунок</option>
            <option value="business_card">Картка підприємства</option>
          </select>
        </label>
      </div>
      {fundSource === 'split_cashbox_owner' && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-yellow-200 bg-yellow-50 p-3">
          <label className="block">
            <span className="block text-xs font-medium text-yellow-800 mb-1">З каси, грн</span>
            <input type="text" inputMode="decimal" aria-label="З каси, грн" value={cashboxPaidAmount} placeholder="0.00"
              onChange={event => onChange({ cashboxPaidAmount: event.target.value })} className={FIELD + ' bg-white text-right font-semibold'} />
          </label>
          <div>
            <span className="block text-xs font-medium text-yellow-800 mb-1">Власні кошти, грн</span>
            <div className="w-full border border-yellow-100 rounded-lg px-3 py-2 text-sm font-semibold text-right bg-white text-gray-700">{preview.error ? '—' : kopecksForForm(preview.owner)}</div>
          </div>
          <div className="text-xs text-yellow-800 leading-relaxed flex items-center">Якщо в касі не вистачає грошей — впишіть скільки реально берете з каси, решта піде як власні кошти.</div>
        </div>
      )}
      {preview.error
        ? <p role="alert" className="mt-2 text-sm font-medium text-red-700">{preview.error}</p>
        : debt > 0
          ? <p className="mt-2.5 text-sm font-semibold text-orange-600">Залишок боргу постачальнику: <span className="whitespace-nowrap">{formatMoney(debt)}</span></p>
          : total > 0 || (advance?.used ?? 0) > 0 ? <p className="mt-2.5 text-sm font-semibold text-green-600">Оплачено повністю — боргу немає</p> : null}
    </Card>
  )
}
