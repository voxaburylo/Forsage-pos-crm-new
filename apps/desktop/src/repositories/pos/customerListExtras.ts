/**
 * Додаткові дані для рядка клієнта у списку (06.12.2026, слово власника до знімка списку клієнтів: «купа вільного
 * місця — виведи більше: основну машину, якщо їх багато — найпопулярнішу, знижку й так далі»).
 *
 *  - Основне авто — те, чий VIN найчастіше стоїть у замовленнях клієнта; якщо замовлень з авто немає — перше додане
 *    (як було раніше для VIN у списку).
 *  - Покупки — проведені продажі каси: скільки, на яку суму, коли остання.
 * Рахується трьома запитами на всю сторінку списку, а не окремо на кожного клієнта.
 * Та сама логіка для браузера — server/src/services/customerListExtras.ts.
 */
export interface ExtrasCar { customer_id: string; brand: string | null; model: string | null; year: number | null; vin: string | null }
export interface CustomerListExtras { main_car: string | null; primary_vin: string | null; purchases_count: number; purchases_total: number; last_purchase_at: string | null }

const vinKey = (vin: unknown) => String(vin ?? '').trim().toUpperCase()

/** Авто клієнта (у порядку додавання) + скільки разів кожен VIN був у замовленнях → основне авто. */
export function pickMainCar(cars: readonly ExtrasCar[], vinOrders: ReadonlyMap<string, number>): ExtrasCar | null {
  let best: ExtrasCar | null = null, bestCount = -1
  for (const car of cars) {
    const count = car.vin ? vinOrders.get(vinKey(car.vin)) ?? 0 : 0
    if (count > bestCount) { best = car; bestCount = count }
  }
  return best
}

/** «Ford Focus (2012)»; без марки й моделі — порожньо (у списку лишиться сам VIN). */
export function carLabel(car: Pick<ExtrasCar, 'brand' | 'model' | 'year'> | null): string | null {
  if (!car) return null
  const text = [String(car.brand ?? '').trim(), String(car.model ?? '').trim()].filter(Boolean).join(' ')
  if (!text) return null
  return car.year ? `${text} (${car.year})` : text
}

type Db = { prepare(sql: string): { all(...params: any[]): unknown[] } }

export function loadCustomerListExtras(db: Db, tenantId: string, customerIds: readonly string[]): Map<string, CustomerListExtras> {
  const result = new Map<string, CustomerListExtras>()
  if (!customerIds.length) return result
  const marks = customerIds.map(() => '?').join(',')
  const cars = db.prepare(`SELECT customer_id, brand, model, year, vin FROM customer_vehicles
    WHERE tenant_id = ? AND deleted_at IS NULL AND customer_id IN (${marks}) ORDER BY created_at ASC`).all(tenantId, ...customerIds) as ExtrasCar[]
  const orderVins = db.prepare(`SELECT customer_id, json_extract(vehicle_info_json, '$.vin') AS vin, COUNT(*) AS n FROM customer_orders
    WHERE tenant_id = ? AND deleted_at IS NULL AND status <> 'canceled' AND vehicle_info_json IS NOT NULL AND customer_id IN (${marks})
    GROUP BY customer_id, json_extract(vehicle_info_json, '$.vin')`).all(tenantId, ...customerIds) as Array<{ customer_id: string; vin: string | null; n: number }>
  const sales = db.prepare(`SELECT customer_id, COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, MAX(completed_at) AS last FROM sales
    WHERE tenant_id = ? AND deleted_at IS NULL AND status = 'completed' AND customer_id IN (${marks})
    GROUP BY customer_id`).all(tenantId, ...customerIds) as Array<{ customer_id: string; n: number; total: number; last: string | null }>
  for (const id of customerIds) {
    const counts = new Map<string, number>()
    for (const row of orderVins) if (row.customer_id === id && row.vin) counts.set(vinKey(row.vin), (counts.get(vinKey(row.vin)) ?? 0) + Number(row.n))
    const car = pickMainCar(cars.filter(row => row.customer_id === id), counts)
    const sold = sales.find(row => row.customer_id === id)
    result.set(id, { main_car: carLabel(car), primary_vin: car?.vin ?? null, purchases_count: Number(sold?.n ?? 0), purchases_total: Number(sold?.total ?? 0), last_purchase_at: sold?.last ?? null })
  }
  return result
}
