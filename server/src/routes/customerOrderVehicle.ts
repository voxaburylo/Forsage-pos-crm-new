import { z } from 'zod'
import { literalContainsFilter } from '../lib/postgrestLiteralSearch.js'

// An empty draft_note still identifies a note that uses an existing customer.
export const orderVehicleSchema = z.object({
  make: z.string().optional(),
  model: z.string().optional(),
  year: z.number().optional(),
  engine_volume: z.string().optional(),
  vin: z.string().optional(),
  draft_list: z.array(z.string().max(500)).max(200).optional(),
  draft_checked: z.array(z.number().int().min(0).max(199)).max(200).optional(),
  draft_contact: z.object({name:z.string().max(300).optional(),phone:z.string().max(64).optional()}).optional(),
  draft_note: z.object({
    name: z.string().max(300).optional(),
    phone: z.string().max(64).optional(),
  }).optional(),
}).nullish()

// Match a local number in either a local or +38 international phone. Only
// digits and a constant separator expression can reach PostgREST's match.
export function orderPhonePattern(search: string): string {
  if (!/^[+()\d.\s-]+$/.test(search)) return ''
  const digits = search.replace(/\D/g, '').replace(/^38(?=0\d{9}$)/, '')
  return digits.length >= 3 && digits.length <= 64 ? digits.split('').join('[^0-9]*') : ''
}

export function draftContactFilter(search: string): string {
  const name = 'vehicle_info->draft_note->>name'
  const phone = 'vehicle_info->draft_note->>phone'
  const words = orderPhonePattern(search) ? [search] : search.split(/\s+/).slice(0, 6)
  const filters = words.map(word => {
    const pattern = orderPhonePattern(word)
    const text = literalContainsFilter([name, phone, 'vehicle_info->>vin', 'comment'], word)
    return pattern ? `or(${text},${phone}.match."${pattern}")` : `or(${text})`
  })
  return `and(status.in.(lead,quoted),customer_id.is.null,${filters.join(',')})`
}
