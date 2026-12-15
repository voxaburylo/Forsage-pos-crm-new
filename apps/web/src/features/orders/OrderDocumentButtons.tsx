import { useEffect, useState } from 'react'
import { ChevronDown, FileText } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import type { CustomerOrder } from './orderApi'
import { hasSellerRequisites, loadSellerRequisites, printDeliveryNote, printInvoice } from './orderDocuments'
import { printOrderReceipt } from './OrderReceiptPrint'
import { printPickingList } from './PickingListPrint'
import { refreshSellerRequisites } from './sellerRequisitesShared'

/**
 * Документи замовлення в картці.
 * 28.11.2026 (план замовлень, пакет 6): «Рахунок-фактура» і «Видаткова накладна» вийшли з меню «Дії» в шапку двома кнопками.
 * 11.12.2026 (скарга власника «багато дрібних деталей», «Так, усі 9»): у шапці одна кнопка «Документи» — у ній рахунок,
 * накладна, бланк замовлення, збірочний лист і квитанція (останні три раніше сиділи в «Дії»).
 * Реквізити продавця — спільні для ПК каси (sellerRequisitesShared.ts).
 */
export function printOrderDocument(order: CustomerOrder, kind: 'invoice' | 'delivery') {
  const seller = loadSellerRequisites()
  if (!hasSellerRequisites(seller)) toast.warning('Реквізити продавця не заповнені (Налаштування → Магазин → Реквізити продавця)')
  try {
    if (kind === 'invoice') printInvoice(order, seller)
    else printDeliveryNote(order, seller)
  } catch (err) {
    console.error(err)
    toast.error(`Не вдалося сформувати ${kind === 'invoice' ? 'рахунок' : 'накладну'}. Перевірте, чи не заблоковані спливаючі вікна.`)
  }
}

function printSafely(print: () => void, what: string) {
  try { print() } catch (err) {
    console.error(err)
    toast.error(`Не вдалося надрукувати ${what}. Перевірте, чи не заблоковані спливаючі вікна.`)
  }
}

/** `onPrintForm` — бланк замовлення з мініатюрами фото (мініатюри знає сторінка картки). */
export function OrderDocumentButtons({ order, onPrintForm }: { order: CustomerOrder; onPrintForm: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { void refreshSellerRequisites() }, [])
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [open])
  if (!order.items?.length) return null
  const item = 'flex min-h-11 w-full items-center px-4 py-2 text-left text-sm font-medium text-gray-700 hover:bg-gray-50 md:min-h-9'
  const pick = (action: () => void | Promise<void>) => () => { setOpen(false); void action() }
  return (
    <div className="md:relative" data-order-documents
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={event => {
        if (open && event.key === 'Escape') {
          setOpen(false)
          event.currentTarget.querySelector('button')?.focus()
        }
      }}>
      <Button variant="secondary" icon={<FileText size={14} />} title="Рахунок, накладна, бланк, збірочний лист, квитанція" aria-expanded={open}
        className="min-h-11 md:min-h-9 md:py-1.5"
        onClick={event => { event.stopPropagation(); setOpen(!open) }}>
        Документи <ChevronDown size={14} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </Button>
      {open && (
        <div data-order-documents-menu className="absolute right-0 top-full z-30 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] rounded-lg border border-gray-200 bg-white py-1.5 shadow-lg">
          <button type="button" className={item} title="Рахунок клієнту до оплати" onClick={pick(() => printOrderDocument(order, 'invoice'))}>Рахунок-фактура</button>
          <button type="button" className={item} title="Документ при видачі товару" onClick={pick(() => printOrderDocument(order, 'delivery'))}>Видаткова накладна</button>
          <button type="button" className={item} onClick={pick(onPrintForm)}>Бланк замовлення</button>
          <button type="button" className={item} onClick={pick(() => printSafely(() => printPickingList(order as never), 'збірочний лист'))}>Збірочний лист</button>
          <button type="button" className={item} onClick={pick(() => printSafely(() => printOrderReceipt(order), 'квитанцію'))}>Квитанція</button>
        </div>
      )}
    </div>
  )
}
