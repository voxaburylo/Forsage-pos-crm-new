/**
 * Кілька авто в одному замовленні (10.12.2026, власник: «буває, один клієнт робить замовлення на два авто — внизу,
 * де додати товар, кнопка «ще додати авто», і замовлення продовжується, але ділиться на дві половини»).
 *
 * Без зміни бази: перше авто лишається там, де було (vehicle_info: vin, make, model, year), а наступні — у
 * vehicle_info.cars разом із номерами своїх позицій. Каса зберігає vehicle_info як є (orderRepository: JSON), а номер
 * нової позиції приймає від бланка (`item.id ?? randomUUID()`), тож для позицій наступних авто бланк сам дає номер
 * (local_key) — і після збереження позиція лишається при своєму авто. Позиції без позначки належать першому авто.
 */

/** Наступне авто в бланку: car — «Марка модель рік» одним рядком, як його ввели. */
export interface OrderExtraCar { key: string; vin: string; car: string }

/** Як наступне авто лежить у vehicle_info.cars. */
export interface StoredOrderCar { key: string; vin?: string; car?: string; item_ids: string[] }

export interface CarRow { id?: string; local_key?: string; car_key?: string }

type VehicleInfo = { make?: string; model?: string; year?: number; vin?: string; engine_volume?: string; cars?: StoredOrderCar[] }

const rowKey = (row: CarRow) => row.id ?? row.local_key

/** Номер позиції, за яким її знайдемо після збереження: збережена — свій, нова позиція наступного авто — local_key. */
export function carRowId(row: CarRow): string | undefined {
  return row.id ?? (row.car_key ? row.local_key : undefined)
}

export function newOrderCar(input: { vin?: string | null; car?: string | null }, key: string = crypto.randomUUID()): OrderExtraCar | null {
  const vin = String(input.vin ?? '').replace(/\s+/g, '').toUpperCase()
  const car = String(input.car ?? '').replace(/\s+/g, ' ').trim()
  return vin || car ? { key, vin, car } : null
}

/** vehicle_info для збереження: перше авто як було, наступні — у cars зі своїми позиціями. Без наступних авто — без cars. */
export function vehicleInfoWithCars<T extends VehicleInfo>(main: T | null | undefined, rows: readonly CarRow[], cars: readonly OrderExtraCar[]): VehicleInfo | null {
  const base: VehicleInfo = { ...(main ?? {}) }
  delete base.cars
  if (!cars.length) return main ? base : null
  const stored: StoredOrderCar[] = cars.map(car => ({
    key: car.key,
    ...(car.vin ? { vin: car.vin } : {}),
    ...(car.car ? { car: car.car } : {}),
    item_ids: rows.filter(row => row.car_key === car.key).map(carRowId).filter((id): id is string => Boolean(id)),
  }))
  return { ...base, cars: stored }
}

/** Наступні авто збереженого замовлення й позначка «позиція → авто». Зіпсовані записи пропускаємо, нічого не вигадуємо. */
export function carsFromVehicleInfo(info: unknown): { cars: OrderExtraCar[]; carOf: Map<string, string> } {
  const cars: OrderExtraCar[] = []
  const carOf = new Map<string, string>()
  const list = info && typeof info === 'object' ? (info as { cars?: unknown }).cars : undefined
  if (!Array.isArray(list)) return { cars, carOf }
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const stored = item as Partial<StoredOrderCar>
    const key = typeof stored.key === 'string' && stored.key ? stored.key : null
    const car = key ? newOrderCar({ vin: stored.vin, car: stored.car }, key) : null
    if (!car || cars.some(known => known.key === car.key)) continue
    cars.push(car)
    for (const id of Array.isArray(stored.item_ids) ? stored.item_ids : []) if (typeof id === 'string' && id) carOf.set(id, car.key)
  }
  return { cars, carOf }
}

/** Позиціям збереженого замовлення — їхнє авто. */
export function rowsWithCars<T extends CarRow>(rows: readonly T[], carOf: ReadonlyMap<string, string>): T[] {
  return rows.map(row => {
    const car = row.id ? carOf.get(row.id) : undefined
    return car ? { ...row, car_key: car } : row
  })
}

/** Нові позиції (яких не було до зміни) ідуть до авто, вибраного для додавання. Перше авто (null) — без позначки. */
export function withCarForNewRows<T extends CarRow>(prev: readonly T[], next: T[], active: string | null): T[] {
  if (!active) return next
  const known = new Set(prev.map(rowKey).filter(Boolean))
  let changed = false
  const result = next.map(row => {
    const key = rowKey(row)
    if (!key || known.has(key) || row.car_key !== undefined) return row
    changed = true
    return { ...row, car_key: active }
  })
  return changed ? result : next
}

export interface CarGroup { key: string | null; number: number; indexes: number[] }

/** Позиції по авто: перше авто, потім наступні в порядку додавання. Позначка невідомого авто — до першого. */
export function carGroups(rows: readonly CarRow[], cars: readonly OrderExtraCar[]): CarGroup[] {
  const groups: CarGroup[] = [{ key: null, number: 1, indexes: [] }, ...cars.map((car, index) => ({ key: car.key, number: index + 2, indexes: [] as number[] }))]
  rows.forEach((row, index) => {
    const group = (row.car_key && groups.find(item => item.key === row.car_key)) || groups[0]
    group.indexes.push(index)
  })
  return groups
}

/** Номер авто в бланку: перше (null) — 1, наступні — у порядку додавання. */
export function carNumber(cars: readonly OrderExtraCar[], key: string | null): number {
  const index = key ? cars.findIndex(car => car.key === key) : -1
  return index < 0 ? 1 : index + 2
}

/** Підпис авто: «Марка модель рік · VIN»; нічого не вказано — «авто не вказано». */
export function carTitle(car: string | null | undefined, vin: string | null | undefined): string {
  return [car?.trim(), vin?.trim()].filter(Boolean).join(' · ') || 'авто не вказано'
}

export interface ItemsCarGroup<T> { key: string | null; number: number; title: string | null; items: T[] }

/** Позиції збереженого замовлення по авто для картки. Одне авто — одна група без заголовка (title null). */
export function itemsByCar<T extends { id: string }>(items: readonly T[],
  info: { make?: string; model?: string; year?: number; vin?: string } | null | undefined): Array<ItemsCarGroup<T>> {
  const { cars, carOf } = carsFromVehicleInfo(info)
  if (!cars.length) return [{ key: null, number: 1, title: null, items: [...items] }]
  return carGroups(items.map(item => ({ id: item.id, car_key: carOf.get(item.id) })), cars).map(group => {
    const car = cars.find(item => item.key === group.key)
    const main = [info?.make, info?.model, info?.year].filter(part => part !== undefined && part !== null && String(part).trim()).join(' ')
    return { key: group.key, number: group.number, title: car ? carTitle(car.car, car.vin) : carTitle(main, info?.vin), items: group.indexes.map(index => items[index]) }
  })
}

/** Прибрати авто: його позиції переходять до першого авто, нічого не губиться. */
export function rowsWithoutCar<T extends CarRow>(rows: readonly T[], key: string): T[] {
  return rows.map(row => {
    if (row.car_key !== key) return row
    const rest = { ...row }
    delete rest.car_key
    return rest
  })
}

/**
 * Текст авто замовлення для пошуку у списку (10.12.2026): VIN, марка й модель першого авто та VIN і «марка, модель, рік»
 * наступних — те саме, що шукає каса (orderListSearch.ts). Ключі авто й номери позицій не шукаються.
 */
export function orderVehicleSearchText(info: unknown): string {
  const main = info && typeof info === 'object' && !Array.isArray(info) ? info as Record<string, unknown> : {}
  const parts: unknown[] = [main.vin, main.make, main.model]
  for (const car of carsFromVehicleInfo(info).cars) parts.push(car.vin, car.car)
  return parts.filter(part => typeof part === 'string' && part.trim()).join(' ').toLowerCase()
}
