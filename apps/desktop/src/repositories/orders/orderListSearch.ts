import { customerPhoneKey } from '../pos/customerValidation'

/** Only phone-like input can match digits across separators. Keep article codes literal. */
export function orderPhoneNeedle(raw: string): string {
  if (!/^[+()\d.\s-]+$/.test(raw)) return ''
  const digits = customerPhoneKey(raw)
  return digits.length >= 3 ? digits : ''
}

/**
 * Пошук у списку замовлень за автомобілем (30.11.2026, план замовлень, пакет А; новий код — окремим файлом).
 *
 * Було: у рядку замовлення показано VIN, у підказці поля написано «…телефон, авто», а пошук за VIN нічого не знаходив
 * (`VF1BR2` → 0): шукали лише номер, клієнта й позиції. Авто замовлення лежить у полі vehicle_info_json
 * ({ make, model, year, vin }) — шукаємо у VIN, марці й моделі. Пошкоджений запис авто пошук не ламає (json_valid).
 *
 * Фрагмент умови WHERE з одним параметром — рядком запиту. Псевдонім таблиці замовлень — `o`.
 */
export const ORDER_VEHICLE_SEARCH_SQL = `(CASE WHEN json_valid(o.vehicle_info_json) THEN instr(forsage_lower(
    COALESCE(json_extract(o.vehicle_info_json, '$.vin'), '') || ' ' ||
    COALESCE(json_extract(o.vehicle_info_json, '$.make'), '') || ' ' ||
    COALESCE(json_extract(o.vehicle_info_json, '$.model'), '')
  ), forsage_lower(?)) > 0 ELSE 0 END)`
