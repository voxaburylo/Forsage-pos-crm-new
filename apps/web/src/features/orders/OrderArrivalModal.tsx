import { useEffect, useRef, useState } from 'react'
import { OrderContactAction, contactOutcomeLabel, type ContactOutcome } from './OrderContactAction'
import { Button, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import { arrivalLinks, arrivalMessage, buildOrderLabelDocument } from './orderArrivalNotice'

type Arrival = NonNullable<Awaited<ReturnType<NonNullable<NonNullable<ReturnType<typeof desktopBridge>>['orders']>['arrivalFromInvoice'] & object>>>
const EVENT = 'forsage:order-arrival'

/**
 * 22.11.2026 (етап 10 плану): після проведення накладної каса сама відмічає «прибуло» в замовленнях,
 * які чекали цей товар. Збій тут не має зачіпати саму накладну — вона вже проведена.
 */
export async function announceInvoiceArrival(invoiceId: string | null | undefined): Promise<void> {
  const apply = desktopBridge()?.orders?.arrivalFromInvoice
  if (!apply || !invoiceId) return
  try {
    const result = await apply(invoiceId)
    if (result.already_applied || (!result.orders.length && !result.shortages.length)) return
    window.dispatchEvent(new CustomEvent<Arrival>(EVENT, { detail: result }))
  } catch {
    toast.error('Накладну проведено, але прибуття в замовленнях не відмічено. Відмітьте позиції в «Замовленнях».')
  }
}

const quantity = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '')

/** Вікно «Прибуло для замовлень — кому подзвонити». Живе поруч із маршрутами, тож переживає перехід зі сторінки накладної. */
export function OrderArrivalModal() {
  const [arrival, setArrival] = useState<Arrival | null>(null)
  const [outcomes, setOutcomes] = useState<Record<string, ContactOutcome>>({})
  const [messageFor, setMessageFor] = useState('')
  const [busy, setBusy] = useState('')
  const lock = useRef(false)

  useEffect(() => {
    const show = (event: Event) => { setArrival((event as CustomEvent<Arrival>).detail); setOutcomes({}); setMessageFor('') }
    window.addEventListener(EVENT, show)
    return () => window.removeEventListener(EVENT, show)
  }, [])

  async function markContact(orderId: string, status: ContactOutcome) {
    if (lock.current || !desktopBridge()?.orders?.updateStatus) return
    lock.current = true
    setBusy(orderId)
    try {
      // Модуль замовлень підвантажуємо лише тут: вікно живе поруч із маршрутами і не має гальмувати старт.
      const { orderApi } = await import('./orderApi')
      const { data } = await orderApi.updateStatus(orderId, status, undefined, { silent: true, expected_updated_at:arrival?.orders.find(row=>row.order_id===orderId)?.updated_at })
      if (data?.id !== orderId || data.status !== status) throw new Error('Не отримано підтвердження дзвінка. Перевірте стан замовлення.')
      setArrival(prev=>prev && {...prev,orders:prev.orders.map(row=>row.order_id===orderId?{...row,updated_at:data.updated_at}:row)})
      setOutcomes(prev => ({ ...prev, [orderId]: status }))
      toast.success(contactOutcomeLabel(status))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося позначити дзвінок')
    } finally { lock.current = false; setBusy('') }
  }

  async function copyMessage(text: string) {
    try { await navigator.clipboard.writeText(text); toast.success('Текст скопійовано — вставте в Viber чи SMS') }
    catch { toast.error('Не вдалося скопіювати текст') }
  }

  // 23.11.2026 (план C3): наклейка на пришедший товар — чий він. Розмір — як у цінника.
  async function printLabels() {
    if (!arrival?.orders.length || lock.current) return
    lock.current = true
    setBusy('labels')
    try {
      const { loadProductLabelSettings, printLabelDocument } = await import('@/features/labels/LabelDesigner')
      const size = await loadProductLabelSettings().catch(() => ({}))
      await printLabelDocument(buildOrderLabelDocument(arrival.orders, size as { width_mm?: number; height_mm?: number }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося надрукувати наклейки')
    } finally { lock.current = false; setBusy('') }
  }

  if (!arrival) return null
  return (
    <Modal open onClose={() => { if (!lock.current) setArrival(null) }} title="Прибуло для замовлень">
      <div className="space-y-3 text-sm">
        <ul className="divide-y divide-slate-200">
          {arrival.orders.map(order => {
            const message = arrivalMessage(order)
            const links = arrivalLinks(order.customer_phone, message)
            const expanded = messageFor === order.order_id
            const action = 'inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-2 font-medium text-slate-700 hover:bg-slate-50 md:min-h-9'
            return (
              <li key={order.order_id} className="min-w-0 py-3 first:pt-0 [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="text-base font-semibold text-slate-900">№ {order.order_number} · {order.customer_name || 'Клієнт без імені'}</span>
                  {order.customer_phone
                    ? <a href={`tel:${order.customer_phone}`} className="inline-flex min-h-11 items-center tabular-nums text-slate-700 md:min-h-9">{order.customer_phone}</a>
                    : <span className="text-slate-500">Телефон не вказано</span>}
                </div>
                <p className="text-slate-600">{order.items.map(item => `${item.name} × ${quantity(item.qty)}`).join(' · ')}</p>
                <p className={order.complete ? 'font-medium text-emerald-800' : 'font-medium text-amber-800'}>
                  {order.complete ? 'Усе прибуло' : 'Прибула частина замовлення'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {order.complete && <OrderContactAction order={{ status: outcomes[order.order_id] ?? 'ready' }}
                    disabled={Boolean(busy) || !desktopBridge()?.orders?.updateStatus} onChange={status => void markContact(order.order_id, status)} />}
                  <button type="button" className={action} aria-expanded={expanded} title="Повідомлення клієнту"
                    onClick={() => setMessageFor(expanded ? '' : order.order_id)}>{expanded ? 'Сховати' : 'Текст'}</button>
                </div>
                {expanded && <div className="mt-2 flex flex-wrap gap-2" data-arrival-message={order.order_id}>
                  <p className="w-full text-slate-600">{message}</p>
                  <button type="button" className={action} onClick={() => void copyMessage(message)}>Скопіювати</button>
                  {links && <a href={links.viber} className={action}>Viber</a>}
                  {links && <a href={links.sms} className={action}>SMS</a>}
                </div>}
              </li>
            )
          })}
        </ul>
        {arrival.shortages.length > 0 && (
          <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
            <div className="font-semibold">Не вистачило товару — позиції лишились «чекаємо»:</div>
            <ul className="mt-1 list-disc pl-5">
              {arrival.shortages.map((row, index) => (
                <li key={index}>№ {row.order_number}: {row.name} — треба {quantity(row.needed)}, вільно {quantity(row.available)}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {arrival.orders.length > 0 && <Button className="min-h-11 md:min-h-9 md:!py-1.5" variant="secondary" loading={busy === 'labels'} disabled={Boolean(busy)} onClick={() => void printLabels()}>Наклейки на товар ({arrival.orders.length})</Button>}
          <Button className="min-h-11 md:min-h-9 md:!py-1.5" variant="secondary" disabled={Boolean(busy)} onClick={() => setArrival(null)}>Зрозуміло</Button>
        </div>
      </div>
    </Modal>
  )
}
