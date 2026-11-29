import { z } from 'zod'
import { patchOf } from './patchSchema.js'

// Нормализация артикула (по ТЗ раздел 13.1)
export function normalizeArticle(raw: string): string {
  return raw.replace(/[\s\-\.\/\_]/g, '').toUpperCase().replace(/^0+/, '') || raw.toUpperCase()
}

/** Нормалізація OEM/артикула постачальника для зберігання */
export function normalizeOemValue(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.replace(/[\s\-\.\/\_]/g, '').toUpperCase()
}

/** Status товару (ТЗ Product Status Lifecycle) */
export const PRODUCT_STATUSES = ['draft', 'active', 'discontinued', 'archived', 'blocked'] as const
export type ProductStatus = (typeof PRODUCT_STATUSES)[number]

export const statusSchema = z.enum(PRODUCT_STATUSES)

export const createProductSchema = z.object({
  sku: z.string().min(1).max(200).transform(normalizeArticle),
  name: z.string().min(2).max(500),
  barcode: z.string().max(100).optional().nullable(),
  photo_url: z.string().max(500).optional().nullable(),
  oem_number: z.string().max(100).optional().nullable(),
  brand_id: z.string().guid().optional().nullable(),
  category_id: z.string().guid().optional().nullable(),
  unit: z.enum(['шт', 'л', 'кг', 'м', 'компл']).default('шт'),
  purchase_price: z.number().int().min(0),     // копійки
  retail_price: z.number().int().min(0),       // копійки
  wholesale_price: z.number().int().min(0).optional().default(0),  // копійки
  min_price: z.number().int().min(0).optional().default(0),        // копійки
  qty_on_hand: z.number().min(0).default(0),
  reorder_point: z.number().min(0).default(0),
  notes: z.string().max(2000).optional().nullable(),
  is_active: z.boolean().default(true),
  is_service: z.boolean().default(false),
  status: statusSchema.optional().default('active'),
  storage_bin: z.string().max(50).optional().nullable(),
  is_favorite: z.boolean().optional(),
  specs: z.record(z.string(), z.string()).optional().nullable(),
  requires_core_return: z.boolean().optional(),
  core_deposit_amount: z.number().int().min(0).optional(),   // копійки
  cross_numbers: z.array(z.string().max(100)).optional(),    // аналоги/крос-номери (повний список)
})

// 29.11.2026: patchOf — без значень за замовчуванням (zod 4 інакше переписав би залишок, ціни й стан).
export const updateProductSchema = patchOf(createProductSchema)

export const productListSchema = z.object({
  search: z.string().optional(),
  category_id: z.union([z.string().guid(), z.literal('__uncategorized')]).optional(),
  brand_id: z.string().guid().optional(),
  is_active: z.enum(['true', 'false']).optional(),
  low_stock: z.enum(['true', 'false']).optional(),
  // Контрольні фільтри власника: від'ємні залишки (наслідок продажу при 0)
  // та товари без роздрібної ціни (нерозпізнана ціна при імпорті)
  stock_filter: z.enum(['negative', 'no_price', 'in_stock']).optional(),
  // Галерея «Швидкий доступ» на касі: лише товари з позначкою «⭐ Швидкий товар».
  favorites: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  per_page: z.coerce.number().int().min(1).max(2000).default(25),
  sort_field: z.enum(['sku', 'name', 'retail_price', 'qty_on_hand', 'created_at', 'brand']).optional(),
  sort_dir: z.enum(['asc', 'desc']).optional().default('asc'),
})

export const posSearchSchema = z.object({
  q: z.string().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(200).default(10),
})

export type CreateProductInput = z.infer<typeof createProductSchema>
export type UpdateProductInput = z.infer<typeof updateProductSchema>
export type ProductListQuery = z.infer<typeof productListSchema>

export const stockCorrectionSchema = z.object({
  qty_on_hand: z.number().min(0),
  reason: z.string().max(500).optional().default('Корекція залишку'),
})

export type StockCorrectionInput = z.infer<typeof stockCorrectionSchema>

export const addAnalogSchema = z.object({
  analog_product_id: z.string().guid(),
  analog_type: z.enum(['substitute', 'oem', 'cross']).default('substitute'),
  priority: z.number().int().min(0).max(999).default(0),
})

export type AddAnalogInput = z.infer<typeof addAnalogSchema>

export const bulkCrossNumbersSchema = z.object({
  numbers: z.array(z.string().trim().min(1).max(100)).min(1).max(500),
  number_type: z.enum(['cross', 'oe', 'supplier', 'other']).default('cross'),
  source: z.string().trim().max(200).optional().default('Внесено менеджером'),
})

export type BulkCrossNumbersInput = z.infer<typeof bulkCrossNumbersSchema>

// Масовий імпорт кросів текстом: "наш артикул; крос1; крос2" по рядку
export const importCrossNumbersSchema = z.object({
  text: z.string().min(3).max(5_000_000),
  source: z.string().trim().max(200).optional(),
})
