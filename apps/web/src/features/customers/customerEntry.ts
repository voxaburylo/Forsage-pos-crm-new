import { customerPhoneFromSearch } from './customerCreateModel'

/** Preserve legacy and international numbers. Only a complete local number can be normalized. */
export function customerPhoneInput(text: string) {
  return customerPhoneFromSearch(text) || text.trim()
}

export function cleanCustomerVin(text: string) {
  return text.replace(/\s+/g, '').toUpperCase()
}

export function customerVehicleProblem(car: { brand: string; model: string; year: string; vin: string; notes?: string }) {
  const vin = cleanCustomerVin(car.vin)
  if (vin.length > 17) return 'VIN довший за 17 символів. Перевірте вставлений номер.'
  if (car.year && (!/^\d{4}$/.test(car.year) || Number(car.year) < 1900 || Number(car.year) > new Date().getFullYear() + 1)) return 'Вкажіть коректний рік автомобіля'
  if (!vin && !car.brand.trim() && !car.model.trim() && (car.year || car.notes?.trim())) return 'Щоб зберегти автомобіль, вкажіть VIN, марку або модель.'
  return null
}
