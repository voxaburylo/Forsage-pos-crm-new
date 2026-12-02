import { useEffect, useRef } from 'react'
import type { CustomerVehicle } from '@/types/customer'
import { customerVehiclesApi } from '@/features/customers/customerVehiclesApi'
import { readOrderList } from './orderConvenience'

/**
 * 02.12.2026 (власник: «якщо зайти окремо в картку клієнта й додати VIN, то в самому замовленні авто не підтягує»):
 * авто клієнта читались один раз — коли клієнта вибрали. Тепер щоразу, як відкривається крок «Автомобіль»
 * (кнопка «змінити» авто, крок на телефоні), список перечитується з бази. Свіже читання (до 3 с) не повторюємо.
 */

/** VIN із тексту буфера: перший 17-значний код (без I, O, Q); інакше — сам текст без пробілів і знаків, до 17 символів. */
export function vinFromText(text: string): string {
  const upper = String(text ?? '').toUpperCase()
  const exact = upper.match(/\b[A-HJ-NPR-Z0-9]{17}\b/)
  if (exact) return exact[0]
  return upper.replace(/[^A-Z0-9]/g, '').slice(0, 17)
}

export const VEHICLE_REFRESH_FRESH_MS = 3000

export interface VehicleRefreshDeps {
  list: (customerId: string) => Promise<{ data: CustomerVehicle[] }>
  now: () => number
}

const defaultDeps: VehicleRefreshDeps = { list: id => customerVehiclesApi.list(id) as Promise<{ data: CustomerVehicle[] }>, now: () => Date.now() }

/** Чи треба перечитати: лише крок «Автомобіль» із вибраним клієнтом і не свіжіше за 3 с від попереднього читання. */
export function shouldRefreshVehicles(step: number, customerId: string | null | undefined, last: { id: string; at: number } | null, now: number): boolean {
  if (step !== 2 || !customerId) return false
  return !last || last.id !== customerId || now - last.at > VEHICLE_REFRESH_FRESH_MS
}

export function useVehicleRefresh(step: number, customerId: string | null | undefined, busy: boolean,
  onVehicles: (customerId: string, list: CustomerVehicle[]) => void, deps: VehicleRefreshDeps = defaultDeps) {
  const last = useRef<{ id: string; at: number } | null>(null)
  const apply = useRef(onVehicles)
  useEffect(() => { apply.current = onVehicles })
  useEffect(() => {
    if (busy || !customerId || !shouldRefreshVehicles(step, customerId, last.current, deps.now())) return
    last.current = { id: customerId, at: deps.now() }
    let alive = true
    void readOrderList(() => deps.list(customerId), '').then(result => {
      if (alive && result.data) apply.current(customerId, result.data)
    })
    return () => { alive = false }
  }, [step, customerId, busy, deps])
}
