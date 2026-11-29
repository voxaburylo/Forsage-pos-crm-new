import { z } from 'zod'
import { patchOf } from './patchSchema.js'

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.startsWith('380')) return "+" + digits
  if (digits.startsWith('80'))  return "+3" + digits
  if (digits.startsWith('0'))   return "+38" + digits
  return raw
}

const phoneSchema = z.string().min(1).transform(normalizePhone).refine((v) => /^\+?380\d{9}$/.test(v))

// Suppliers
export const supplierListSchema = z.object({
  search:    z.string().optional(),
  is_active: z.enum(['true', 'false']).optional(),
  page:      z.coerce.number().int().positive().default(1),
  per_page:  z.coerce.number().int().positive().max(500).default(20),
})

export const createSupplierSchema = z.object({
  name:         z.string().min(1).max(300),
  phone:        phoneSchema.optional().nullable(),
  email:        z.string().email().max(255).optional().nullable(),
  contact_name: z.string().max(200).optional().nullable(),
  notes:        z.string().max(2000).optional().nullable(),
})

export const updateSupplierSchema = patchOf(createSupplierSchema)

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>
export type SupplierListQuery   = z.infer<typeof supplierListSchema>

// Supply invoices
export const supplyInvoiceItemSchema = z.object({
  product_id:     z.string().guid(),
  qty:            z.number().positive(),
  purchase_price: z.number().int().min(0),
  total:          z.number().int().min(0),
})

export const createSupplyInvoiceSchema = z.object({
  supplier_id:    z.string().guid().optional().nullable(),
  invoice_number: z.string().max(100).optional().nullable(),
  notes:          z.string().max(2000).optional().nullable(),
  paid_amount:    z.number().int().min(0).optional(),            // копійки, оплачено постачальнику
  payment_method: z.enum(['cash', 'card', 'transfer']).optional().nullable(),
  fund_source:    z.enum(['cashbox', 'owner_funds', 'bank_account', 'business_card']).optional().nullable(),
  shift_id:       z.string().guid().optional().nullable(),
  items:          z.array(supplyInvoiceItemSchema).min(1),
})

export const supplyInvoiceDraftPayloadSchema = z.object({}).passthrough()

export const updateSupplyInvoiceSchema = z.object({
  supplier_id:    z.string().guid().optional().nullable(),
  invoice_number: z.string().max(100).optional().nullable(),
  notes:          z.string().max(2000).optional().nullable(),
  items:          z.array(supplyInvoiceItemSchema).optional(),
  draft_payload:  supplyInvoiceDraftPayloadSchema.optional().nullable(),
})

export const saveSupplyInvoiceDraftSchema = z.object({
  invoice_id:     z.string().guid().optional().nullable(),
  supplier_id:    z.string().guid().optional().nullable(),
  invoice_number: z.string().max(100).optional().nullable(),
  notes:          z.string().max(2000).optional().nullable(),
  total:          z.number().int().min(0).optional(),
  draft_payload:  supplyInvoiceDraftPayloadSchema,
})

export const invoicePaymentSchema = z.object({
  amount:         z.number().int().positive(),                   // копійки доплати
  payment_method: z.enum(['cash', 'card', 'transfer']).default('cash'),
  fund_source:    z.enum(['cashbox', 'owner_funds', 'bank_account', 'business_card']),
  shift_id:       z.string().guid().optional().nullable(),
  note:           z.string().max(500).optional().nullable(),
}).superRefine((value, ctx) => {
  if (value.fund_source === 'cashbox' && !value.shift_id) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['shift_id'], message: 'Для оплати з каси потрібна відкрита зміна' })
  }
})

export const supplyInvoiceListSchema = z.object({
  search:      z.string().trim().max(200).optional(),
  status:      z.enum(['draft', 'posted', 'cancelled']).optional(),
  supplier_id: z.string().guid().optional(),
  page:        z.coerce.number().int().positive().default(1),
  per_page:    z.coerce.number().int().positive().max(100).default(20),
})

export type CreateSupplyInvoiceInput = z.infer<typeof createSupplyInvoiceSchema>
export type UpdateSupplyInvoiceInput = z.infer<typeof updateSupplyInvoiceSchema>
export type SaveSupplyInvoiceDraftInput = z.infer<typeof saveSupplyInvoiceDraftSchema>
export type SupplyInvoiceListQuery   = z.infer<typeof supplyInvoiceListSchema>
