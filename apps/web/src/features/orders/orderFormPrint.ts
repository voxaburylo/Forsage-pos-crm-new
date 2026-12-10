import { toast } from '@/components/ui/Toast'
import { desktopBridge } from '@/lib/desktopBridge'
import type { Customer, CustomerVehicle } from '@/types/customer'
import type { CustomerOrder } from './orderApi'
import { carRowId, vehicleInfoWithCars, type OrderExtraCar } from './orderCars'
import { hasSellerRequisites, loadOrderThumbnails, loadSellerRequisites, printDeliveryNote, printInvoice, printOrderForm } from './orderDocuments'
import type { OrderLine } from './OrderLineRow'
import { orderNumber } from './orderUx'

export interface OrderDocsSource {
  id: string | undefined
  /** Позиції з ціною за сіткою (pricedItems бланка). */
  rows: readonly OrderLine[]
  customer: Customer | null
  vehicle: CustomerVehicle | null
  loadedVehicleInfo: { make?: string; model?: string; year?: number; vin?: string } | null
  /** Наступні авто замовлення (пакет 190) — бланк і квитанція друкують позиції по авто. */
  extraCars: readonly OrderExtraCar[]
  totalKop: number
  discountKop: number
  totalPaid: number
  comment: string
}

/**
 * Замовлення з незбереженого бланка — для рахунку, накладної й бланка. Винесено з OrderFormPage.tsx 10.12.2026
 * (правило великих файлів; правка — наступні авто й номери їхніх позицій, щоб бланк друкував позиції по авто).
 */
export function buildOrderForDocs(source: OrderDocsSource): CustomerOrder {
  const validItems = source.rows.filter((r) => r.name.trim())
  const veh = source.vehicle
    ? { make: source.vehicle.brand, model: source.vehicle.model, year: source.vehicle.year ?? undefined, vin: source.vehicle.vin ?? undefined }
    : source.loadedVehicleInfo ?? null
  return {
    id: source.id ?? 'new',
    order_number: null,
    customer: source.customer ? { id: source.customer.id, phone: source.customer.phone, full_name: source.customer.full_name } : null,
    vehicle_info: vehicleInfoWithCars(veh, validItems, source.extraCars),
    created_at: new Date().toISOString(),
    total_amount: source.totalKop,
    discount_amount: source.discountKop,
    total_paid: source.totalPaid,
    prepayment: source.totalPaid,
    comment: source.comment.trim() || null,
    items: validItems.map((r, i) => ({
      id: carRowId(r) ?? String(i),
      name: r.name.trim(),
      sku: r.sku.trim() || null,
      qty: orderNumber(r.qty) || 0,
      sell_price: Math.round(orderNumber(r.sell_price) * 100),
      core_deposit_amount: r.core_deposit_amount,
      buy_price: 0,
      product_id: r.product_id ?? null,
      supplier_id: r.supplier_id || null,
      // Для бланка: стан позиції (склад / під замовлення / прибуло…).
      source_type: r.source_type ?? 'warehouse',
      item_status: r.item_status ?? 'pending',
      expected_date: r.expected_date || null,
    })),
  } as unknown as CustomerOrder
}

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
