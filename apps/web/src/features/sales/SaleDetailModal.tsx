import { useEffect, useState } from 'react'
import { Printer, RotateCcw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge, Button, Modal } from '@/components/ui'
import { CopyValue } from '@/components/CopyValue'
import { visibleSku } from '@/features/products/visibleSku'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { saleApi } from '@/features/pos/saleApi'
import { ReceiptPrint, printReceipt } from '@/features/pos/ReceiptPrint'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { useAuthStore } from '@/stores/authStore'
import { formatDateTime, formatMoney } from '@/lib/utils'
import type { Sale } from '@/types/sale'
import { receiptSellerName, salePersonLabel } from './salePeople'
import { isRealSale, paymentPartsText, saleStatus } from './saleView'
import { SaleReturns } from './SaleReturns'
import { PAY_LABEL as paymentNames } from '@/features/pos/paymentNames'
import { saleLineLabel } from './saleLineLabel'

type Detail = Sale & { sync_status?: 'pending' | 'failed' | 'synced' }

/** Shared existing receipt view: opening is read-only, printing is an explicit action. */
export function SaleDetailModal({ saleId, onClose, onReturn }: {
  saleId: string | null
  onClose: () => void
  onReturn: (sale: Sale) => void
}) {
  const scope = useAuthStore(state => `${state.session?.user?.id ?? ''}:${state.session?.user?.app_metadata?.role ?? ''}`)
  const [loaded, setLoaded] = useState<{ key: string; sale: Detail } | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([saleId, scope, retry])
  const requests = useLatestRequest(key)
  const { returnState } = useViewNavigation('/sales')
  const detail = loaded?.key === key ? loaded.sale : null
  useEffect(() => {
    setLoaded(null)
    setError('')
    if (!saleId) return
    const isCurrent = requests.begin()
    void saleApi.get(saleId, { silent: true }).then(({ data }) => {
      if (isCurrent()) setLoaded({ key, sale: data })
    }).catch(cause => {
      if (isCurrent()) setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити чек')
    })
    return () => requests.invalidate()
  }, [saleId, key, requests])

  const close = () => { requests.invalidate(); onClose() }
  return <>
    <Modal open={saleId !== null} onClose={close} title={detail ? `Чек #${detail.sale_number}` : 'Перегляд чека'} size="lg">
      {error ? <div role="alert" className="space-y-3 text-sm text-red-700">
        <p>{error}</p><Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Повторити</Button>
      </div> : !detail ? <p role="status" className="py-8 text-center text-sm text-gray-500">Завантаження…</p> : <div className="space-y-4">
        <dl className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="self-center text-gray-500">Номер</dt><dd className="flex justify-end"><CopyValue value={detail.sale_number} label="Номер чека" done="Номер чека скопійовано" className="whitespace-nowrap text-xs sm:text-sm"/></dd>
          <dt className="text-gray-500">Дата</dt><dd className="text-right">{formatDateTime(detail.completed_at)}</dd>
          <dt className="self-center text-gray-500">Клієнт</dt><dd className="flex flex-wrap items-center justify-end gap-x-2 text-right">{detail.customer ? <>
            <Link to={'/customers/' + encodeURIComponent(detail.customer.id)} state={returnState} className="break-words font-medium text-gray-900 underline decoration-gray-300 underline-offset-2 hover:decoration-gray-700">{detail.customer.full_name || 'Картка клієнта'}</Link>
            {detail.customer.phone && <CopyValue value={detail.customer.phone} label="Телефон"/>}
          </> : 'Без клієнта'}</dd>
          <dt className="text-gray-500">Касир</dt><dd className="text-right break-words">{salePersonLabel(detail.cashier)}</dd>
          {detail.manager_id && <><dt className="text-gray-500">{detail.is_order_sale ? 'Менеджер замовлення' : 'Виконавець / менеджер'}</dt><dd className="text-right break-words">{salePersonLabel(detail.manager)}</dd></>}
          <dt className="text-gray-500">Оплата</dt><dd className="text-right">{paymentNames[detail.payment_method] ?? detail.payment_method}{paymentPartsText(detail) && <span className="block text-xs text-gray-600" data-payment-parts>{paymentPartsText(detail)}</span>}</dd>
          <dt className="text-gray-500">Статус</dt><dd className="text-right"><Badge color={saleStatus(detail).color}>{saleStatus(detail).label}</Badge></dd>
          {detail.fiscal_number && <><dt className="text-gray-500">Фіскальний чек</dt><dd className="text-right break-all font-mono text-xs">{detail.fiscal_number}</dd></>}
        </dl>
        <SaleReturns sale={detail}/>
        <div className="overflow-x-auto rounded-xl border border-gray-100">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500"><tr><th className="p-3 text-left">Товар</th><th className="hidden whitespace-nowrap p-3 text-right sm:table-cell">К-сть</th><th className="hidden p-3 text-right sm:table-cell">Ціна</th><th className="p-3 text-right">Сума</th></tr></thead>
            <tbody className="divide-y divide-gray-100">{(detail.sale_items ?? []).map(item => <tr key={item.id}>
              <td className="p-3">
                {item.product ? <Link to={'/products/' + encodeURIComponent(item.product.id)} state={returnState} className="break-words underline decoration-gray-300 underline-offset-2 hover:decoration-gray-700">{saleLineLabel(item)}</Link> : saleLineLabel(item)}
                {/* На телефоні кількість і ціна — під назвою: чотири колонки стискали її в стовпчик. */}
                <p className="mt-0.5 whitespace-nowrap text-xs text-gray-600 sm:hidden">{item.qty} × {formatMoney(item.unit_price)}</p>
                {visibleSku(item.sku || item.product?.sku) && <div><CopyValue value={visibleSku(item.sku || item.product?.sku)} label="Артикул" className="-ml-1 text-xs text-gray-600 md:min-h-7"/></div>}
              </td>
              <td className="hidden p-3 text-right sm:table-cell">{item.qty}</td><td className="hidden whitespace-nowrap p-3 text-right sm:table-cell">{formatMoney(item.unit_price)}</td><td className="whitespace-nowrap p-3 text-right font-medium">{formatMoney(item.total)}{item.discount > 0 && <span className="block text-xs font-normal text-gray-600">знижка {formatMoney(item.discount)}</span>}</td>
            </tr>)}{!detail.sale_items?.length && <tr><td colSpan={4} className="p-4 text-center text-gray-500">Позиції недоступні</td></tr>}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap justify-between gap-3 text-sm">{detail.discount > 0 && <span>Знижка на чек: {formatMoney(detail.discount)}</span>}<strong className="ml-auto">Разом: {formatMoney(detail.total)}</strong></div>
        <div className="sticky -bottom-4 flex flex-wrap gap-2 border-t border-gray-100 bg-white py-3">
          {detail.status === 'completed' && detail.sync_status !== 'pending' && detail.sync_status !== 'failed' && <Button icon={<RotateCcw size={15}/>} onClick={() => onReturn(detail)}>Оформити повернення</Button>}
          {isRealSale(detail) && <Button variant="secondary" icon={<Printer size={15}/>} onClick={printReceipt}>Друк чека</Button>}
          <Button variant="secondary" onClick={close}>Закрити</Button>
        </div>
      </div>}
    </Modal>
    {saleId && detail && isRealSale(detail) && <ReceiptPrint sale={detail} sellerName={receiptSellerName(detail)}/>}
  </>
}
