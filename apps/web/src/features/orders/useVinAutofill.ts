import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { findCarBrand, tidyCarName } from './carCatalog'
import { cleanVin, decodeVinLocal, type VinDecoded } from './vinDecode'

// 12.12.2026: з VIN самі підставляються марка, модель і рік — лише в порожні поля (або ті, що програма сама заповнила
// з попереднього VIN). Без інтернету — що вміє vinDecode.ts; модель для інших марок — безкоштовна база NHTSA через
// сервер (/api/v1/vin/decode), один раз на повний VIN, мовчки, якщо не вийшло.

export interface VinTarget {
  value: string
  set: (value: string) => void
  from: (decoded: VinDecoded) => string | undefined
}

const asked = new Map<string, VinDecoded>()

export function mergeVinDecoded(local: VinDecoded, online?: VinDecoded): VinDecoded {
  if (local.make && online?.make && !sameMake(local.make,online.make)) return local
  return { make: local.make ?? online?.make, model: local.model ?? online?.model, year: local.year ?? online?.year }
}

function sameMake(a: string, b: string) {
  const key = (s: string) => (findCarBrand(s)?.name ?? s).trim().toUpperCase()
  return key(a) === key(b)
}

export function onlineVinDecoded(data: { make?: string; model?: string; year?: string | number } | undefined): VinDecoded {
  if (!data) return {}
  const tidy = tidyCarName(String(data.make ?? ''), String(data.model ?? ''))
  const year = Number(data.year)
  return {
    ...(tidy.make ? { make: tidy.make } : {}),
    ...(tidy.model ? { model: tidy.model } : {}),
    ...(Number.isInteger(year) && year > 1950 && year <= new Date().getFullYear()+1 ? { year } : {}),
  }
}

/** Чи можна покласти нове значення: поле порожнє або в ньому те, що програма поклала сама. */
export function vinFillAllowed(current: string, lastAuto: string | undefined): boolean {
  return !current.trim() || current === lastAuto
}

/** applyAll — коли поля міняються одним викликом (картка авто в простому бланку телефона). */
export function useVinAutofill(vin: string, targets: VinTarget[], applyAll?: (next: (string | undefined)[]) => void) {
  const clean = cleanVin(vin)
  const targetsRef = useRef(targets)
  const applyRef = useRef(applyAll)
  // Свіжі поля для заповнення — до ефекту нижче (ефекти йдуть по черзі).
  useEffect(() => { targetsRef.current = targets; applyRef.current = applyAll })
  const lastAuto = useRef<(string | undefined)[]>([])
  const [online, setOnline] = useState<{ vin: string; data: VinDecoded } | null>(null)

  useEffect(() => {
    const decoded = mergeVinDecoded(decodeVinLocal(clean), online?.vin === clean ? online.data : asked.get(clean))
    const fields = targetsRef.current
    const conflict = fields.length > 1 && decoded.make && !vinFillAllowed(fields[0].value, lastAuto.current[0])
      && !sameMake(fields[0].value, decoded.make)
    const changes = targetsRef.current.map((target, at) => {
      if (!vinFillAllowed(target.value, lastAuto.current[at])) {
        lastAuto.current[at] = undefined
        return undefined
      }
      const next = conflict ? undefined : target.from(decoded)
      const clear = !next && !!lastAuto.current[at] && target.value === lastAuto.current[at]
      lastAuto.current[at] = next
      return clear ? '' : target.value !== next ? next : undefined
    })
    if (!changes.some(value => value !== undefined)) return
    if (applyRef.current) applyRef.current(changes)
    else changes.forEach((next, at) => { if (next !== undefined) targetsRef.current[at].set(next) })
  }, [clean, online])

  useEffect(() => {
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(clean) || decodeVinLocal(clean).model || asked.has(clean)) return
    if (targetsRef.current.every(target => target.value.trim())) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      api.get<{ data?: { make?: string; model?: string; year?: string | number } }>(`/api/v1/vin/decode?vin=${encodeURIComponent(clean)}`,{silent:true})
        .then(response => {
          const data = onlineVinDecoded(response?.data)
          if (data.model) {
            if (asked.size >= 250) asked.delete(asked.keys().next().value!)
            asked.set(clean, data)
          }
          if (!cancelled) setOnline({ vin: clean, data })
        })
        .catch(() => { /* без інтернету чи сервіс не відповів — лишаємо, що є */ })
    }, 600)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [clean])
}

export function vinCarText(decoded: VinDecoded): string | undefined {
  const text = [decoded.make, decoded.model, decoded.year].filter(Boolean).join(' ')
  return text || undefined
}
