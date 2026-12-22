import { gridRetailPrice } from '../repositories/supply/gridRetail'
/**
 * Ціна продажу товару постачальника на головному ПК (07.12.2026, пакет 181) — так само, як рахує сервер
 * (server/src/services/supplierApiService.ts retailFor + server/src/lib/markup.ts): правило сітки за закупкою → інакше
 * +30%, далі округлення з налаштувань магазину; ніколи не нижче закупки (правило власника). Міняти разом.
 * Налаштування — ті самі, що зберігає каса (app_meta shop_settings).
 */
export interface SupplierRetailSettings {
  markup_rules?: Array<{ minPrice: number; maxPrice: number; markupPct: number }> | null
  price_rounding_enabled?: boolean | null
  price_rounding_step?: number | null
  price_rounding_dir?: 'up' | 'down' | 'nearest' | string | null
}

export function supplierRetail(settings: SupplierRetailSettings | null | undefined): (purchase: number) => number {
  // 22.12.2026: єдине правило ціни за сіткою — repositories/supply/gridRetail.ts (товар постачальника — без категорії).
  return (purchase: number) => gridRetailPrice(purchase, null, settings)
}
