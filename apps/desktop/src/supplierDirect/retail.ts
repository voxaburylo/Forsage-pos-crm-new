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
  const rules = Array.isArray(settings?.markup_rules) ? settings!.markup_rules! : []
  const enabled = settings?.price_rounding_enabled === true
  const step = Math.round(Number(settings?.price_rounding_step) || 0)
  const dir = settings?.price_rounding_dir || 'nearest'
  return (purchase: number) => {
    const rule = rules.find(row => purchase >= Number(row.minPrice) && purchase < Number(row.maxPrice))
    const pct = rule ? Number(rule.markupPct) : 30
    let price = Math.round(purchase * (1 + pct / 100))
    if (enabled && step > 0) {
      const q = price / step
      price = (dir === 'up' ? Math.ceil(q) : dir === 'down' ? Math.floor(q) : Math.round(q)) * step
    }
    return Math.max(purchase, price)
  }
}
