import { useEffect } from 'react'
import { FileText, Truck } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import type { CustomerOrder } from './orderApi'
import { hasSellerRequisites, loadSellerRequisites, printDeliveryNote, printInvoice } from './orderDocuments'
import { refreshSellerRequisites } from './sellerRequisitesShared'

/**
 * 28.11.2026 (план замовлень, пакет 6; рішення власника 27.11.2026): у картці замовлення два документи на виду —
 * «Рахунок-фактура» (до оплати) і «Видаткова накладна» (при видачі). Раніше — лише в меню «Дії».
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

export function OrderDocumentButtons({ order }: { order: CustomerOrder }) {
  useEffect(() => { void refreshSellerRequisites() }, [])
  if (!order.items?.length) return null
  return (
    <>
      <Button variant="secondary" icon={<FileText size={14} />} onClick={() => printOrderDocument(order, 'invoice')} title="Рахунок клієнту до оплати">
        <span className="sm:hidden">Рахунок</span><span className="hidden sm:inline">Рахунок-фактура</span>
      </Button>
      <Button variant="secondary" icon={<Truck size={14} />} onClick={() => printOrderDocument(order, 'delivery')} title="Документ при видачі товару">
        <span className="sm:hidden">Накладна</span><span className="hidden sm:inline">Видаткова накладна</span>
      </Button>
    </>
  )
}
