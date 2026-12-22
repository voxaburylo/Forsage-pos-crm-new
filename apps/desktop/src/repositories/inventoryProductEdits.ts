import type { LocalDatabase } from '../db/localDatabase'
import type { LocalProductUpsert } from '../db/localTypes'
import { LocalCatalogRepository } from './catalogRepository'
import { gridRetailPrice } from './supply/gridRetail'

export type InventoryProductField = 'name' | 'sku' | 'retail_price' | 'purchase_price'
export interface InventoryProductEdit {
  product_id: string
  values: Partial<Record<InventoryProductField, string | number>>
  base: Partial<Record<InventoryProductField, string | number>>
}
const allowed = new Set(['name', 'sku', 'retail_price', 'purchase_price'])

const money = (kopecks: number) => (kopecks / 100).toFixed(2).replace('.', ',') + ' грн'
function readShopSettings(db: LocalDatabase): Record<string, unknown> {
  try {
    const row = db.prepare("SELECT value_json FROM app_meta WHERE key = 'shop_settings'").get() as { value_json?: string } | undefined
    return row?.value_json ? JSON.parse(row.value_json) : {}
  } catch { return {} }
}
/**
 * Нова ціна продажу, коли закупка стала вищою за неї: за сіткою націнок із налаштувань (gridAgentPrice — те саме
 * правило, що в помічника); немає підхожого рядка сітки — сама закупка, округлена вгору до 5 грн. Завжди ≥ закупки.
 */
export function raisedRetail(purchase: number, settings: Record<string, unknown>, categoryId: string | null = null): number {
  // 22.12.2026: єдине правило ціни за сіткою (supply/gridRetail.ts): без підхожого рядка сітки — +30%, як усюди.
  return gridRetailPrice(purchase, categoryId, settings)
}

/** Called within the inventory transaction. Only explicit fields can change. */
export function applyInventoryProductEdits(db: LocalDatabase, tenantId: string, edits: InventoryProductEdit[]): any[] {
  if (!Array.isArray(edits) || !edits.length || edits.length > 5000) throw new Error('Перевірте список товарів для зміни')
  const seen = new Set<string>(), catalog = new LocalCatalogRepository(db), result: any[] = []
  for (const edit of edits) {
    if (!edit || !edit.product_id || seen.has(edit.product_id)) throw new Error('Товар у списку змін повторюється або відсутній')
    seen.add(edit.product_id)
    const keys = Object.keys(edit.values ?? {})
    if (!keys.length || keys.some(key => !allowed.has(key)) || !edit.base || Array.isArray(edit.base)
      || Object.keys(edit.base).some(key => !allowed.has(key))) throw new Error('Некоректні поля товару ревізії')
    const row = db.prepare('SELECT * FROM products WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL AND is_active = 1')
      .get(edit.product_id, tenantId) as any
    if (!row) throw new Error('Товар ревізії не знайдено або видалений')
    const values: Record<string, string | number> = {}
    for (const key of keys as InventoryProductField[]) {
      const raw = edit.values[key]
      if (key === 'retail_price' || key === 'purchase_price') {
        if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) throw new Error('Некоректна ціна товару')
        values[key] = raw
      } else {
        if (typeof raw !== 'string' || raw.trim().length < (key === 'name' ? 2 : 1)) throw new Error('Вкажіть назву та артикул товару')
        values[key] = raw.trim()
      }
      if (!Object.hasOwn(edit.base, key)) throw new Error('DOCUMENT_CONFLICT: Немає початкового значення поля. Звірте картку перед збереженням.')
    }
    for (const key of Object.keys(edit.base) as InventoryProductField[]) {
      if (row[key] !== edit.base[key] && row[key] !== values[key]) {
        throw new Error(`DOCUMENT_CONFLICT: Товар «${row.name}» уже змінено. Введене залишилось у полі; звірте актуальні дані.`)
      }
    }
    // 01.12.2026 (власник: «звідки в пилососа ціна продажу нижча за закупівельну?»): правило власника «товар не
    // відпускається нижче закупки» в ревізії не перевірялось — касир підняв закупку до 1 350 при ціні 885, і дві секунди
    // картка так і стояла. Тепер: ціну продажу нижче закупки ввести не можна; а якщо підняли лише закупку вище ціни
    // продажу — ціна продажу піднімається сама за сіткою націнок (як «переоцінка» при новій закупці).
    const purchase = Number(values.purchase_price ?? row.purchase_price) || 0
    const retail = Number(values.retail_price ?? row.retail_price) || 0
    if (purchase > 0 && retail > 0 && retail < purchase) {
      if (Object.hasOwn(values, 'retail_price')) {
        throw new Error(`Ціна продажу ${money(retail)} нижча за закупівельну ${money(purchase)} («${row.name}»). Товар не можна продавати нижче закупки.`)
      }
      values.retail_price = raisedRetail(purchase, readShopSettings(db), (values.category_id ?? row.category_id ?? null) as string | null)
    }
    if (keys.some(key => row[key] !== values[key]) || values.retail_price !== undefined && values.retail_price !== row.retail_price) {
      const payload: LocalProductUpsert = {
        id: row.id, tenant_id: tenantId, sku: row.sku, name: row.name, barcode: row.barcode,
        brand_id: row.brand_id, category_id: row.category_id, unit: row.unit,
        purchase_price: row.purchase_price, retail_price: row.retail_price,
        reorder_point: row.reorder_point, notes: row.notes, storage_bin: row.storage_bin,
        photo_url: row.photo_url, core_deposit_amount: row.core_deposit_amount,
        is_active: Boolean(row.is_active), is_service: Boolean(row.is_service),
        is_favorite: Boolean(row.is_favorite), requires_core_return: Boolean(row.requires_core_return),
        specs: JSON.parse(row.specs_json || '{}'), ...values,
      }
      catalog.saveProduct(payload)
    }
    result.push(catalog.findById(row.id, tenantId))
  }
  return result
}
