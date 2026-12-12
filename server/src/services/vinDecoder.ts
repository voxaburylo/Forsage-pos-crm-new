// Розбір відповіді VIN-декодера (винесено з routes/vin.ts 12.12.2026, щоб перевіряти тестом).

export const FREE_VIN_DECODER_URL = 'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{vin}?format=json'

// Best-effort витяг марки/моделі/року з різних форматів відповіді декодера
function findKey(obj: any, key: string): any {
  if (!obj || typeof obj !== 'object') return undefined
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase() === key.toLowerCase() && obj[k]) return obj[k]
  }
  return undefined
}

export function extractVehicle(data: any): { make: string; model: string; year: string } {
  // NHTSA DecodeVinValues: { Results: [{ Make, Model, ModelYear }] }
  const flat = Array.isArray(data?.Results) ? data.Results[0] : undefined
  if (flat && typeof flat === 'object' && 'Make' in flat) {
    return { make: String(flat.Make ?? ''), model: String(flat.Model ?? ''), year: String(flat.ModelYear ?? '') }
  }
  // NHTSA-подібний формат: { Results: [{ Variable, Value }] }
  if (Array.isArray(data?.Results)) {
    const get = (name: string) => data.Results.find((x: any) => x.Variable === name)?.Value ?? ''
    return { make: get('Make') || '', model: get('Model') || '', year: get('Model Year') || '' }
  }
  const pick = (...keys: string[]) => {
    for (const k of keys) { const v = findKey(data, k); if (v) return String(v) }
    return ''
  }
  return {
    make: pick('make', 'brand', 'manufacturer'),
    model: pick('model'),
    year: pick('year', 'modelYear', 'model_year'),
  }
}

