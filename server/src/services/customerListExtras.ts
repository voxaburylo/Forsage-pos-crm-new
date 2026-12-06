import { pool } from '../db/pg.js'

/**
 * Додаткові дані для рядка клієнта у списку (06.12.2026, слово власника до знімка списку клієнтів: «купа вільного
 * місця — виведи більше: основну машину, якщо їх багато — найпопулярнішу, знижку й так далі»).
 *
 *  - Основне авто — те, чий VIN найчастіше стоїть у замовленнях клієнта; якщо замовлень з авто немає — перше додане.
 *  - Покупки — проведені продажі: скільки, на яку суму, коли остання.
 * Три запити на всю сторінку списку. Та сама логіка для програми на касі —
 * apps/desktop/src/repositories/pos/customerListExtras.ts.
 */
export interface ExtrasCar { customer_id: string; make: string | null; model: string | null; year: number | null; vin: string | null }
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
export function carLabel(car: Pick<ExtrasCar, 'make' | 'model' | 'year'> | null): string | null {
  if (!car) return null
  const text = [String(car.make ?? '').trim(), String(car.model ?? '').trim()].filter(Boolean).join(' ')
  if (!text) return null
  return car.year ? `${text} (${car.year})` : text
}

type Query = (text: string, values: unknown[]) => Promise<{ rows: any[] }>

export async function loadCustomerListExtras(tenantId: string, customerIds: readonly string[], query: Query = (text, values) => pool.query(text, values)): Promise<Map<string, CustomerListExtras>> {
  const result = new Map<string, CustomerListExtras>()
  if (!customerIds.length) return result
  const [cars, orderVins, sales] = await Promise.all([
    query(`SELECT customer_id::text AS customer_id, make, model, year, vin FROM customer_cars
            WHERE tenant_id = $1 AND deleted_at IS NULL AND customer_id = ANY($2::uuid[]) ORDER BY created_at ASC`, [tenantId, customerIds]),
    query(`SELECT customer_id::text AS customer_id, vehicle_info->>'vin' AS vin, count(*)::int AS n FROM customer_orders
            WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'canceled' AND customer_id = ANY($2::uuid[]) AND vehicle_info->>'vin' IS NOT NULL
            GROUP BY customer_id, vehicle_info->>'vin'`, [tenantId, customerIds]),
    query(`SELECT customer_id::text AS customer_id, count(*)::int AS n, COALESCE(sum(total), 0)::bigint AS total, max(completed_at) AS last FROM sales
            WHERE tenant_id = $1 AND status = 'completed' AND customer_id = ANY($2::uuid[])
            GROUP BY customer_id`, [tenantId, customerIds]),
  ])
  for (const id of customerIds) {
    const counts = new Map<string, number>()
    for (const row of orderVins.rows) if (row.customer_id === id && row.vin) counts.set(vinKey(row.vin), (counts.get(vinKey(row.vin)) ?? 0) + Number(row.n))
    const car = pickMainCar(cars.rows.filter(row => row.customer_id === id), counts)
    const sold = sales.rows.find(row => row.customer_id === id)
    const last = sold?.last instanceof Date ? sold.last.toISOString() : sold?.last ?? null
    result.set(id, { main_car: carLabel(car), primary_vin: car?.vin ?? null, purchases_count: Number(sold?.n ?? 0), purchases_total: Number(sold?.total ?? 0), last_purchase_at: last })
  }
  return result
}
