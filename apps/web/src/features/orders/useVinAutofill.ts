import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { tidyCarName } from './carCatalog'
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
  return { make: local.make ?? online?.make, model: local.model ?? online?.model, year: local.year ?? online?.year }
}

export function onlineVinDecoded(data: { make?: string; model?: string; year?: string | number } | undefined): VinDecoded {
  if (!data) return {}
  const tidy = tidyCarName(String(data.make ?? ''), String(data.model ?? ''))
  const year = Number(data.year)
  return {
    ...(tidy.make ? { make: tidy.make } : {}),
    ...(tidy.model ? { model: tidy.model } : {}),
    ...(Number.isInteger(year) && year > 1950 ? { year } : {}),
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
    if (clean.length < 3) return
    const decoded = mergeVinDecoded(decodeVinLocal(clean), online?.vin === clean ? online.data : asked.get(clean))
    const changes = targetsRef.current.map((target, at) => {
      const next = target.from(decoded)
      if (!next || !vinFillAllowed(target.value, lastAuto.current[at])) return undefined
      lastAuto.current[at] = next
      return target.value !== next ? next : undefined
    })
    if (!changes.some(Boolean)) return
    if (applyRef.current) applyRef.current(changes)
    else changes.forEach((next, at) => { if (next !== undefined) targetsRef.current[at].set(next) })
  }, [clean, online])

  useEffect(() => {
    if (clean.length !== 17 || decodeVinLocal(clean).model || asked.has(clean)) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      api.get<{ data?: { make?: string; model?: string; year?: string | number } }>(`/api/v1/vin/decode?vin=${encodeURIComponent(clean)}`)
        .then(response => {
          const data = onlineVinDecoded(response?.data)
          asked.set(clean, data)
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
