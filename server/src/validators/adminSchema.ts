import { z } from 'zod'

// --- Users ---
function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.startsWith('380')) return `+${digits}`
  if (digits.startsWith('80'))  return `+3${digits}`
  if (digits.startsWith('0'))   return `+38${digits}`
  return raw
}

const phoneSchema = z
  .string().min(1, 'Телефон обов\'язковий')
  .transform(normalizePhone)
  .refine((v) => /^\+?380\d{9}$/.test(v), 'Невірний формат (+380XXXXXXXXX)')

export const createUserSchema = z.object({
  phone:    phoneSchema.optional(),
  password: z.string().min(8, 'Пароль мінімум 8 символів').optional(),
  full_name: z.string().min(1).max(200),
  role:     z.enum(['owner','admin','manager','cashier','storekeeper','sto_viewer','tire_worker']),
  base_rate: z.number().int().min(0).optional(),
  rate_period: z.enum(['day', 'month']).optional(),
}).superRefine((value, ctx) => {
  if (value.role === 'tire_worker') return
  if (!value.phone) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['phone'], message: 'Телефон обов’язковий' })
  if (!value.password) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['password'], message: 'Пароль обов’язковий' })
})

export const updateUserSchema = z.object({
  role:      z.enum(['owner','admin','manager','cashier','storekeeper','sto_viewer','tire_worker']).optional(),
  is_active: z.boolean().optional(),
  full_name: z.string().min(1).max(200).optional(),
  base_rate: z.number().int().min(0).optional(),
  rate_period: z.enum(['day', 'month']).optional(),
  phone:     phoneSchema.optional(),
})

// --- Categories ---
export const categorySchema = z.object({
  name:       z.string().min(1).max(200),
  parent_id:  z.string().guid().optional().nullable(),
  sort_order: z.number().int().min(0).default(0),
})

// --- Brands ---
export const brandSchema = z.object({
  name:    z.string().min(1).max(200),
  country: z.string().max(100).optional().nullable(),
})

const labelSettingsSchema = z.object({
  width_mm:          z.number().min(20).max(120).optional(),
  height_mm:         z.number().min(15).max(100).optional(),
  padding_mm:        z.number().min(0).max(10).optional(),
  font_size:         z.number().min(4).max(20).optional(),
  barcode_height:    z.number().min(10).max(60).optional(),
  offset_x_mm:       z.number().min(-10).max(10).optional(),
  offset_y_mm:       z.number().min(-10).max(10).optional(),
  show_shop_name:    z.boolean().optional(),
  show_product_name: z.boolean().optional(),
  show_barcode:      z.boolean().optional(),
  show_sku:          z.boolean().optional(),
  show_price:        z.boolean().optional(),
  show_storage_bin:  z.boolean().optional(),
}).passthrough()

// --- Settings ---
export const quickChildSchema = z.object({
  label: z.string().min(1).max(100),
  sku: z.string().min(1).max(50),
  price: z.number().int().min(0).optional().default(0),
})

export const quickItemSchema = z.object({
  sku: z.string().min(1).max(50),
  label: z.string().min(1).max(100),
  emoji: z.string().max(10).optional().default('📦'),
  price: z.number().int().min(0).optional().default(0),
  color: z.string().optional().default('#2C2C2C'),
  children: z.array(quickChildSchema).optional().default([]),
  type: z.enum(['static', 'food_popup']).optional().default('static'),
  category_ids: z.array(z.string().max(200)).optional(),
  category_filter: z.array(z.string().max(200)).optional().default([]),
})

const markupRuleSchema = z.object({
  minPrice: z.number().int().min(0),
  maxPrice: z.number().int().min(0),
  markupPct: z.number().int().min(0),
})

export const settingsSchema = z.object({
  shop_name:                 z.string().min(1).max(200).optional(),
  shop_address:              z.string().max(500).optional().nullable(),
  phone:                     z.string().max(30).optional().nullable(),
  max_discount_pct:          z.number().min(0).max(100).optional(),
  allow_negative_qty:        z.boolean().optional(),
  return_days:               z.number().int().min(1).max(365).optional(),
  default_debt_limit_kopecks: z.number().int().min(0).optional(),
  label_settings:            labelSettingsSchema.optional(),
  pos_quick_items:           z.array(quickItemSchema).optional(),
  markup_rules:              z.array(markupRuleSchema).optional(),
  price_rounding_enabled:    z.boolean().optional(),
  price_rounding_step:       z.union([z.literal(50), z.literal(100), z.literal(500), z.literal(1000)]).optional(),
  price_rounding_dir:        z.enum(['up', 'down', 'nearest']).optional(),
  quick_percents:            z.array(z.number().min(0).max(1000)).optional(),
  employee_discount_pct:     z.number().min(0).max(100).optional(),
  vin_decoder_url:           z.string().max(500).optional().nullable(),
  vin_decoder_api_key:       z.string().max(300).optional().nullable(),
  auto_print_receipt:        z.boolean().optional(),
  receipt_width_mm:          z.union([z.literal(58), z.literal(80)]).optional(),
  // Вечірній звіт власнику: chat ID у Telegram (бот-команда /id)
  owner_telegram_chat_id:    z.number().int().optional().nullable(),
})

export type CreateUserInput  = z.infer<typeof createUserSchema>
export type UpdateUserInput  = z.infer<typeof updateUserSchema>
export type CategoryInput    = z.infer<typeof categorySchema>
export type BrandInput       = z.infer<typeof brandSchema>
export type SettingsInput    = z.infer<typeof settingsSchema>

