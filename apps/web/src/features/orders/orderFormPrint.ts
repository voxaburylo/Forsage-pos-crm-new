import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import type { CustomerOrder } from './orderApi'
import { hasSellerRequisites, loadOrderThumbnails, loadSellerRequisites, printDeliveryNote, printInvoice, printOrderForm } from './orderDocuments'
import type { OrderLine } from './OrderLineRow'

/**
 * Друк документів із бланка замовлення: рахунок-фактура, видаткова накладна, бланк. Винесено з OrderFormPage.tsx
 * 07.12.2026 (правило власника ділити великі файли; правка — підказка, де заповнюють реквізити: «Налаштування →
 * Магазин»). На ПК документ друкує сама програма (lib/desktopDocumentPrint.ts), у браузері — нове вікно.
 */
export function printOrderFormDocument(kind: 'invoice' | 'delivery' | 'form', items: readonly OrderLine[], buildOrder: () => CustomerOrder) {
  const validItems = items.filter((r) => r.name.trim())
  if (!validItems.length) { toast.error('Немає позицій для документа'); return }
  const seller = loadSellerRequisites()
  if (kind !== 'form' && !hasSellerRequisites(seller)) toast.warning('Реквізити продавця не заповнені (Налаштування → Магазин → Реквізити продавця)')
  const order = buildOrder()
  if (kind === 'form') {
    // Бланк замовлення з мініатюрами (23.11.2026, план 4.3); реквізити продавця тут не обов'язкові.
    // 24.11.2026 (план C2): мініатюри позицій зі скриншота кошика чи довідника — теж на бланку.
    const drafts = Object.fromEntries(validItems.flatMap((row, index) => row.photo_data_url ? [['item:' + (row.id ?? String(index)), row.photo_data_url]] : []))
    void loadOrderThumbnails(order, desktopBridge()?.catalog?.photoThumbnails).then(thumbnails => {
      try { printOrderForm(order, seller, { ...drafts, ...thumbnails }) }
      catch { toast.error('Не вдалося сформувати бланк. Перевірте, чи не заблоковані спливаючі вікна.') }
    })
    return
  }
  try {
    if (kind === 'invoice') printInvoice(order, seller)
    else printDeliveryNote(order, seller)
  } catch {
    toast.error('Не вдалося сформувати документ. Перевірте, чи не заблоковані спливаючі вікна.')
  }
}
