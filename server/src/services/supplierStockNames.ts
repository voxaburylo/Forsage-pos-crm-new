/**
 * 05.12.2026 (пакет 167, розбір бланка замовлення: «склади — кодами з дублями: КИЕВ1 / Київ1»): той самий склад
 * Автотехнікса приходить під різними кодами (живий пошук — «КИЕВ1», добовий прайс — «Київ1», ще «ЦЕНТР» = «Київ_П»),
 * а пошук за номером віддавав код як є. Тут код замінюється назвою складу з довідника (supplier_warehouses.name),
 * і рядки з однаковою назвою зливаються в один: кількість — сума, строк — найкоротший.
 *
 * Те саме правило — у копії прайсів на головному ПК (apps/desktop/src/supplierCopy/priceCopySearch.ts); міняти разом.
 */
export interface NamedWarehouse { name?: string | null; city?: string | null; days_to_ship?: number | null; is_active?: boolean | null }
export interface NamedStockLine { warehouse: string; city: string | null; qty: number; days_to_ship: number | null; active: boolean }

export function namedStock(stock: unknown, lookup: (code: string) => NamedWarehouse | undefined): NamedStockLine[] {
  const lines = new Map<string, NamedStockLine>()
  for (const rest of Array.isArray(stock) ? stock : []) {
    const code = String((rest as { w?: unknown })?.w ?? '').trim()
    const qty = Number((rest as { q?: unknown })?.q) || 0
    if (!code) continue
    const info = lookup(code)
    if (info && info.is_active === false) continue
    const name = String(info?.name ?? '').trim() || code
    const days = info?.days_to_ship ?? null
    const known = lines.get(name)
    if (known) {
      known.qty += qty
      known.days_to_ship = known.days_to_ship == null ? days : days == null ? known.days_to_ship : Math.min(known.days_to_ship, days)
      known.city = known.city ?? info?.city ?? null
    } else lines.set(name, { warehouse: name, city: info?.city ?? null, qty, days_to_ship: days, active: true })
  }
  return [...lines.values()].sort((a, b) => (a.days_to_ship ?? 99) - (b.days_to_ship ?? 99) || b.qty - a.qty)
}
