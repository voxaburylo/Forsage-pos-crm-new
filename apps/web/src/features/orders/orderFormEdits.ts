import type { CustomerVehicle } from '@/types/customer'
import { splitCarText } from './carCatalog'
import type { OrderExtraCar } from './orderCars'
import { cleanVin } from './vinDecode'

/** Дрібні дії бланка замовлення (23.12.2026, огляд замовлень): винесено з OrderFormPage.tsx. */

/** Повернути прибраний рядок на його місце. Уже повернуто (подвійний натиск) — без змін. */
export function rowsWithRestored<T extends { id?: string; local_key?: string }>(rows: T[], removed: T, index: number): T[] {
  const key = removed.id ?? removed.local_key
  if (key && rows.some(row => (row.id ?? row.local_key) === key)) return rows
  const at = Math.min(Math.max(0, index), rows.length)
  return [...rows.slice(0, at), removed, ...rows.slice(at)]
}

/**
 * Друге авто замовлення — у картку клієнта. Потрібні VIN (17 знаків), відома марка й модель: без них картка авто була б
 * здогадкою. Авто з таким VIN уже є — null.
 */
export function extraCarForCustomer(car: OrderExtraCar, saved: readonly Pick<CustomerVehicle, 'vin'>[]): { brand: string; model: string; year: number | null; vin: string } | null {
  const vin = cleanVin(car.vin)
  if (vin.length !== 17 || saved.some(item => cleanVin(item.vin ?? '') === vin)) return null
  const { brand, rest } = splitCarText(car.car)
  const words = rest.split(' ').filter(Boolean)
  const last = Number(words[words.length - 1])
  const year = Number.isInteger(last) && last >= 1950 && last <= 2100 ? last : null
  const model = (year ? words.slice(0, -1) : words).join(' ')
  return brand && model ? { brand: brand.name, model, year, vin } : null
}
