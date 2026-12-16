import { api } from '@/lib/api'
import { cleanVin, decodeVinLocal, type VinDecoded } from './vinDecode'
import { mergeVinDecoded, onlineVinDecoded } from './useVinAutofill'

// Do not turn a failed remote lookup into an error when the local table already has the car.
export async function lookupVehicle(raw: string): Promise<VinDecoded> {
  const vin = cleanVin(raw)
  const local = decodeVinLocal(vin)
  if (local.model || (typeof navigator !== 'undefined' && !navigator.onLine)) return local
  try {
    const response = await api.get<{ data?: { make?: string; model?: string; year?: string | number } }>(
      '/api/v1/vin/decode?vin=' + encodeURIComponent(vin), { silent: true },
    )
    return mergeVinDecoded(local, onlineVinDecoded(response.data))
  } catch (error) {
    if (local.make) return local
    throw error
  }
}

// A draft with just a VIN can be registered without opening the garage.
export function completeDraftCar<T extends {vin?: string; make?: string; model?: string}>(info: T | null): T | null {
  if (!info?.vin || info.model?.trim() || cleanVin(info.vin).length !== 17) return info
  const decoded = decodeVinLocal(info.vin)
  if (!decoded.model || (info.make?.trim() && info.make.trim().toUpperCase() !== decoded.make?.toUpperCase())) return info
  return { ...info, make: info.make?.trim() || decoded.make, model: decoded.model }
}
