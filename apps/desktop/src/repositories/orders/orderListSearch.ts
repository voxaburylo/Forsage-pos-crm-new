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
 * 10.12.2026 (пакет 190, одне замовлення на кілька авто): наступні авто лежать у vehicle_info_json.cars
 * ([{ key, vin, car, item_ids }]) — шукаємо і в їхніх VIN та «марка, модель, рік». Ключі й номери позицій не шукаються.
 *
 * Фрагмент умови WHERE з одним параметром — рядком запиту. Псевдонім таблиці замовлень — `o`.
 */
export const ORDER_VEHICLE_SEARCH_SQL = `(CASE WHEN json_valid(o.vehicle_info_json) THEN instr(forsage_lower(
    COALESCE(json_extract(o.vehicle_info_json, '$.vin'), '') || ' ' ||
    COALESCE(json_extract(o.vehicle_info_json, '$.make'), '') || ' ' ||
    COALESCE(json_extract(o.vehicle_info_json, '$.model'), '') || ' ' ||
    COALESCE((SELECT group_concat(COALESCE(json_extract(car.value, '$.vin'), '') || ' ' || COALESCE(json_extract(car.value, '$.car'), ''), ' ')
      FROM json_each(o.vehicle_info_json, '$.cars') car WHERE car.type = 'object'), '')
  ), forsage_lower(?)) > 0 ELSE 0 END)`
