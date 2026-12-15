import { readDraftContact } from '@/features/orders/draftAge'
import type { CustomerOrder } from '@/features/orders/orderApi'

export interface QuickDraftFields {
  vin: string
  customerId: string | null
  name: string
  phone: string
  parts: string
  comment: string
}

type SavedNote = Pick<CustomerOrder, 'customer_id' | 'customer' | 'comment' | 'vehicle_info' | 'items'>

export function draftFields(order?: SavedNote, initialVin = ''): QuickDraftFields {
  const contact = readDraftContact(order?.vehicle_info)
  const customerId = order?.customer_id ?? order?.customer?.id ?? null
  return {
    vin: order?.vehicle_info?.vin ?? initialVin.trim().toUpperCase(),
    customerId,
    name: (customerId ? order?.customer?.full_name : contact?.name) ?? '',
    phone: (customerId ? order?.customer?.phone : contact?.phone) ?? '',
    parts: order?.items.map(item => item.name).join('\n') ?? '',
    comment: order?.comment ?? '',
  }
}

export function quickDraftPayload(fields: QuickDraftFields, previous: Pick<CustomerOrder['items'][number], 'name' | 'id'>[] = []) {
  const { customerId, name, phone, vin, parts, comment } = fields
  const lines = parts.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.some(line => line.length > 500)) throw new Error('Скоротіть кожен рядок запчастин до 500 символів.')

  // The till sorts rows by creation time. Reuse unchanged lines in sequence,
  // keeping deletions and duplicates distinct. After an insertion append the
  // remaining lines in their new order, never reassign a checked ID to a new part.
  let next = 0
  const items = lines.map(line => {
    while (next < previous.length && previous[next].name !== line) next++
    const id = previous[next++]?.id
    return {
      ...(id ? { id } : {}), name: line, qty: 1, sell_price: 0, buy_price: 0,
      source_type: 'supplier' as const, is_draft_note: true, variants: [],
    }
  })
  return {
    customer_id: customerId,
    vehicle_info: {
      ...(vin.trim() ? { vin: vin.trim().toUpperCase() } : {}),
      draft_note: customerId ? {} : {
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      },
    },
    comment: comment.trim() || null,
    items,
  }
}
