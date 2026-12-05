/**
 * 05.12.2026 (пакет 167): склад постачальника — назвою з довідника, однакові назви — одним рядком (кількість — сума,
 * строк — найкоротший). Той самий склад Автотехнікса приходить під різними кодами («КИЕВ1» і «Київ1»).
 *
 * Копія правила сервера (server/src/services/supplierStockNames.ts) — міняти разом.
 */
export interface NamedWarehouse { name?: string | null; city?: string | null; days_to_ship?: number | null; is_active?: boolean | null }
export interface NamedStockLine { warehouse: string; city: string | null; qty: number; days_to_ship: number | null; active: boolean }

export function namedStock(stock: ReadonlyArray<{ w: string; q: number }>, lookup: (code: string) => NamedWarehouse | undefined): NamedStockLine[] {
  const lines = new Map<string, NamedStockLine>()
  for (const rest of stock) {
    const code = String(rest?.w ?? '').trim()
    const qty = Number(rest?.q) || 0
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
