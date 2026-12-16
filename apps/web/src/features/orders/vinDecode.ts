// 12.12.2026 (слово власника: «все, що безкоштовно можна витягнути з VIN, хай підтягує марку, модель, рік»).
// Спершу звіряємо серію з українським довідником. Рік із довідника не виводимо.
import { registryMake, registryVehicle } from './vinRegistry'

export interface VinDecoded { make?: string; model?: string; year?: number }

const WMI: Record<string, string> = {
  WVW: 'Volkswagen', WV1: 'Volkswagen', WV2: 'Volkswagen', WVG: 'Volkswagen',
  WAU: 'Audi', WA1: 'Audi', WUA: 'Audi', TRU: 'Audi',
  TMB: 'Skoda', VSS: 'Seat', WP0: 'Porsche', WP1: 'Porsche',
  WBA: 'BMW', WBS: 'BMW', WBY: 'BMW', WMW: 'Mini',
  WDB: 'Mercedes-Benz', WDD: 'Mercedes-Benz', WDC: 'Mercedes-Benz', WDF: 'Mercedes-Benz',
  W1K: 'Mercedes-Benz', W1N: 'Mercedes-Benz', W1V: 'Mercedes-Benz', WME: 'Smart',
  W0L: 'Opel', W0V: 'Opel', WF0: 'Ford', VS6: 'Ford', NM0: 'Ford',
  VF1: 'Renault', UU1: 'Dacia', VF3: 'Peugeot', VR3: 'Peugeot', VF7: 'Citroen', VR7: 'Citroen',
  ZFA: 'Fiat', ZAR: 'Alfa Romeo', ZLA: 'Lancia',
  JTD: 'Toyota', JTE: 'Toyota', JTN: 'Toyota', JTM: 'Toyota', JTK: 'Toyota', SB1: 'Toyota', VNK: 'Toyota', NMT: 'Toyota',
  JTH: 'Lexus', JTJ: 'Lexus',
  JHM: 'Honda', JHL: 'Honda', SHH: 'Honda', SHS: 'Honda',
  JN1: 'Nissan', JN8: 'Nissan', SJN: 'Nissan', VSK: 'Nissan', JNK: 'Infiniti',
  JMZ: 'Mazda', JM1: 'Mazda', JMB: 'Mitsubishi', JMY: 'Mitsubishi', JA3: 'Mitsubishi', JA4: 'Mitsubishi',
  JF1: 'Subaru', JF2: 'Subaru', JSA: 'Suzuki', TSM: 'Suzuki',
  KMH: 'Hyundai', TMA: 'Hyundai', NLH: 'Hyundai',
  KNA: 'Kia', KNE: 'Kia', KND: 'Kia', U5Y: 'Kia', U6Y: 'Kia',
  KLA: 'Daewoo', KL1: 'Chevrolet', Y6D: 'ZAZ', XTA: 'Lada',
  YV1: 'Volvo', YV4: 'Volvo', SAL: 'Land Rover', SAJ: 'Jaguar',
  KPT: 'SsangYong', LVV: 'Chery', L6T: 'Geely', LGW: 'Great Wall', '5YJ': 'Tesla',
}

/** Коди платформ VW-групи на 7–8 місці VIN. */
const VAG_MODELS: Record<string, Record<string, string>> = {
  Volkswagen: {
    '1J': 'Golf IV', '1K': 'Golf V', '5K': 'Golf VI', AU: 'Golf VII', '5G': 'Golf VII', CD: 'Golf VIII', '5M': 'Golf Plus',
    '3B': 'Passat B5', '3C': 'Passat B6', '3G': 'Passat B8', '9N': 'Polo', '6R': 'Polo', '6C': 'Polo', AW: 'Polo',
    '5N': 'Tiguan', AD: 'Tiguan', '7L': 'Touareg', '7P': 'Touareg', '1T': 'Touran', '2K': 'Caddy',
    '7H': 'Transporter T5', '7E': 'Transporter T5', '2E': 'Crafter', '2H': 'Amarok', '1F': 'Eos',
    '13': 'Scirocco', '16': 'Jetta', '1Y': 'New Beetle', '5C': 'Beetle', '7N': 'Sharan', '7M': 'Sharan',
  },
  Skoda: {
    '1U': 'Octavia', '1Z': 'Octavia', '5E': 'Octavia', NX: 'Octavia', '3U': 'Superb', '3T': 'Superb', '3V': 'Superb',
    '6Y': 'Fabia', '5J': 'Fabia', NJ: 'Fabia', NS: 'Kodiaq', NU: 'Karoq', '5L': 'Yeti', NH: 'Rapid',
  },
  Audi: {
    '8L': 'A3', '8P': 'A3', '8V': 'A3', '8Y': 'A3', '8E': 'A4', '8K': 'A4', '8W': 'A4', '4B': 'A6', '4F': 'A6', '4G': 'A6',
    '4K': 'A6', '8T': 'A5', '4L': 'Q7', '4M': 'Q7', '8R': 'Q5', FY: 'Q5', '8U': 'Q3', F3: 'Q3', '4H': 'A8', '4E': 'A8',
    '8X': 'A1', '8J': 'TT',
  },
  Seat: { '1M': 'Leon', '1P': 'Leon', '5F': 'Leon', '6L': 'Ibiza', '6J': 'Ibiza', '6K': 'Ibiza', '5P': 'Altea' },
}

/** Марки, які ставлять рік на 10-те місце VIN. Решта (Mercedes, BMW, Opel, Renault, Ford Європи…) — рік не вгадуємо. */
const YEAR_BRANDS = new Set(['Volkswagen', 'Audi', 'Skoda', 'Seat', 'Porsche', 'Toyota', 'Lexus', 'Honda', 'Nissan', 'Infiniti',
  'Mazda', 'Mitsubishi', 'Subaru', 'Suzuki', 'Hyundai', 'Kia', 'Daewoo', 'Chevrolet', 'ZAZ', 'Lada', 'Tesla'])

const YEAR_CODES = 'ABCDEFGHJKLMNPRSTVWXY123456789'

const LOOKALIKES: Record<string, string> = {
  А:'A', В:'B', Е:'E', К:'K', М:'M', Н:'H', Р:'P', С:'C', Т:'T', У:'Y', Х:'X',
}
export function cleanVin(vin: string): string {
  return vin.toUpperCase().replace(/[АВЕКМНРСТУХ]/g, c => LOOKALIKES[c]).replace(/[^A-Z0-9]/g, '')
}

export function vinBrand(vin: string): string | undefined {
  const clean = cleanVin(vin)
  const code = clean.slice(0, 3)
  return registryVehicle(clean)?.make ?? WMI[code] ?? registryMake(code)
}

/** Рік за 10-м знаком: із двох можливих (цикл 30 років) — найпізніший, що не пізніше наступного року. */
export function vinYear(vin: string, now = new Date()): number | undefined {
  const clean = cleanVin(vin)
  if (clean.length !== 17) return undefined
  const at = YEAR_CODES.indexOf(clean[9])
  if (at < 0) return undefined
  const latest = now.getFullYear() + 1
  const later = 1980 + at + 30
  return later <= latest ? later : 1980 + at
}

export function decodeVinLocal(vin: string, now = new Date()): VinDecoded {
  const clean = cleanVin(vin)
  const match = registryVehicle(clean)
  const make = match?.make ?? vinBrand(clean)
  if (!make) return {}
  const platform = clean.length >= 8 && clean.length <= 17 ? VAG_MODELS[make]?.[clean.slice(6, 8)] : undefined
  const model = match === null ? undefined : match?.model ?? platform
  const year = YEAR_BRANDS.has(make) ? vinYear(clean, now) : undefined
  return { make, ...(model ? { model } : {}), ...(year ? { year } : {}) }
}

/** Як раніше в бланку: марка за VIN або «Авто». */
export function vinMake(vin: string): string {
  return vinBrand(vin) ?? 'Авто'
}
