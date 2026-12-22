import { customerPhoneKey, customerPhoneFragment } from '../pos/customerValidation'

/** Only phone-like input can match digits across separators. Keep article codes literal. */
export function orderPhoneNeedle(raw: string): string {
  if (!/^[+()\d.\s-]+$/.test(raw)) return ''
  const digits = customerPhoneFragment(raw)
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

/**
 * Слова запиту у списку замовлень (11.12.2026, перевірка вкладки «Замовлення», незручність 8; власник: «так»).
 *
 * Було: шукався лише суцільний шматок тексту — «Олег Петренко» не знаходив «Петренко Олег», «GDB 1330» — «GDB1330»,
 * «W753» — «W75/3», «№260» і «#260» — замовлення 260, «Петренко Megane» і «колодки фільтр» — нічого.
 * Тепер запит ділиться на слова, і замовлення підходить, коли КОЖНЕ слово знайшлось хоч десь (клієнт, номер, авто,
 * позиції, коментар); назва й артикул позиції порівнюються ще й без пробілів і розділових знаків.
 * Запит, схожий на телефон («067 123 45 67»), на слова не ділиться — шукається цілим, як раніше.
 * Те саме правило — у вебі (features/orders/orderListFilter.ts): міняти разом.
 */
export const ORDER_SEARCH_MAX_WORDS = 6

export function orderSearchWords(raw: string): string[] {
  const text = String(raw ?? '').trim()
  if (!text) return []
  if (orderPhoneNeedle(text)) return [text]
  const words = text.split(' ').flatMap(part => part.split('\t')).map(word => word.trim())
    .map(word => (word.startsWith('#') || word.startsWith('№') ? word.slice(1) : word))
    .filter(Boolean)
  return (words.length ? words : [text]).slice(0, ORDER_SEARCH_MAX_WORDS)
}

/** Без пробілів і розділових знаків, малими літерами: «W75/3» → «w753». Зареєстровано в базі як forsage_compact. */
export function compactSearchText(value: unknown): string {
  let out = ''
  for (const char of String(value ?? '').toLocaleLowerCase('uk-UA')) {
    if (char.toLocaleUpperCase('uk-UA') !== char || (char >= '0' && char <= '9')) out += char
  }
  return out
}

// Як у quickDraft.ts: після прив'язки діє картка клієнта, а підказки — лише до оформлення.
// Читаємо тільки текстові значення, а не ключі JSON, індекси позначок чи номери інших записів.
function draftSearchSql(phone: string, byCompact: boolean) {
  return `(CASE WHEN json_valid(o.vehicle_info_json) THEN (
    (o.customer_id IS NULL AND (
      (json_type(o.vehicle_info_json, '$.draft_contact.name') = 'text'
        AND instr(forsage_lower(json_extract(o.vehicle_info_json, '$.draft_contact.name')), forsage_lower(?)) > 0)
      OR (json_type(o.vehicle_info_json, '$.draft_contact.phone') = 'text' AND (
        instr(json_extract(o.vehicle_info_json, '$.draft_contact.phone'), ?) > 0
        ${phone ? "OR instr(forsage_phone(json_extract(o.vehicle_info_json, '$.draft_contact.phone')), ?) > 0" : ''}
      ))
    ))
    OR (o.status IN ('lead','quoted') AND json_type(o.vehicle_info_json, '$.draft_list') = 'array'
      AND NOT EXISTS (SELECT 1 FROM json_each(o.vehicle_info_json, '$.draft_list') WHERE type <> 'text')
      AND EXISTS (SELECT 1 FROM json_each(o.vehicle_info_json, '$.draft_list') line
        WHERE instr(forsage_lower(line.value), forsage_lower(?)) > 0
          ${byCompact ? 'OR instr(forsage_compact(line.value), ?) > 0' : ''})
    )
  ) ELSE 0 END)`
}

/** Умова WHERE списку замовлень за рядком пошуку (псевдоніми: замовлення `o`, клієнт `c`) і її параметри. */
export function orderListSearchSql(raw: string): { sql: string; params: string[] } {
  const params: string[] = []
  let sql = ''
  for (const q of orderSearchWords(raw)) {
    const phone = orderPhoneNeedle(q)
    const compact = compactSearchText(q)
    const byCompact = compact.length >= 3
    sql += ` AND (
        instr(CAST(o.order_number AS TEXT), ?) > 0
        OR instr(forsage_lower(o.kp_number), forsage_lower(?)) > 0
        OR instr(forsage_lower(o.comment), forsage_lower(?)) > 0
        OR instr(forsage_lower(o.pickup_cell), forsage_lower(?)) > 0
        OR instr(COALESCE(c.phone, ''), ?) > 0
        ${phone ? 'OR instr(forsage_phone(c.phone), ?) > 0' : ''}
        OR instr(forsage_lower(c.full_name), forsage_lower(?)) > 0
        OR instr(forsage_lower(c.card_barcode), forsage_lower(?)) > 0
        OR EXISTS (
          SELECT 1 FROM customer_order_items i
          WHERE i.order_id = o.id AND i.tenant_id = o.tenant_id AND i.deleted_at IS NULL
            AND (instr(forsage_lower(i.name), forsage_lower(?)) > 0 OR instr(forsage_lower(i.sku), forsage_lower(?)) > 0
              ${byCompact ? 'OR instr(forsage_compact(i.name), ?) > 0 OR instr(forsage_compact(i.sku), ?) > 0' : ''})
        )
        OR ${ORDER_VEHICLE_SEARCH_SQL}
        OR ${draftSearchSql(phone, byCompact)}
        OR (CASE WHEN o.customer_id IS NULL AND o.status IN ('lead', 'quoted') AND json_valid(o.vehicle_info_json) THEN
          instr(forsage_lower(json_extract(o.vehicle_info_json, '$.draft_note.name')), forsage_lower(?)) > 0
          OR instr(json_extract(o.vehicle_info_json, '$.draft_note.phone'), ?) > 0
          ${phone ? "OR instr(forsage_phone(json_extract(o.vehicle_info_json, '$.draft_note.phone')), ?) > 0" : ''}
        ELSE 0 END)
      )`
    params.push(q, q, q, q, q, ...(phone ? [phone] : []), q, q, q, q, ...(byCompact ? [compact, compact] : []), q)
    params.push(q, q, ...(phone ? [phone] : []), q, ...(byCompact ? [compact] : []))
    params.push(q, q, ...(phone ? [phone] : []))
  }
  return { sql, params }
}

/** Те саме правило для вже прочитаного замовлення (черга ПК менеджера — замовлення, ще не передані головному ПК). */
export function orderRowMatchesSearch(row: any, raw: string): boolean {
  const lower = (value: unknown) => String(value ?? '').toLocaleLowerCase('uk-UA')
  const cars = Array.isArray(row?.vehicle_info?.cars) ? row.vehicle_info.cars.flatMap((car: any) => [car?.vin, car?.car]) : []
  const contact = row?.customer || row?.customer_id ? null : (row?.vehicle_info?.draft_contact ?? (['lead','quoted'].includes(row?.status) ? row?.vehicle_info?.draft_note : null))
  const name = typeof contact?.name === 'string' ? contact.name : ''
  const number = typeof contact?.phone === 'string' ? contact.phone : ''
  const lines = row?.vehicle_info?.draft_list
  const hints: string[] = ['lead', 'quoted'].includes(row?.status) && Array.isArray(lines)
    && lines.every(line => typeof line === 'string') ? lines : []
  const items: any[] = Array.isArray(row?.items) ? row.items : []
  const text = lower([row?.order_number, row?.kp_number, row?.comment, row?.pickup_cell, row?.customer?.phone, row?.customer?.full_name, row?.customer?.card_barcode,
    row?.vehicle_info?.vin, row?.vehicle_info?.make, row?.vehicle_info?.model, ...cars, name, number, ...hints,
    ...items.flatMap(item => [item?.name, item?.sku])].join(' '))
  const compactItems = items.flatMap(item => [compactSearchText(item?.name), compactSearchText(item?.sku)])
  return orderSearchWords(raw).every(word => {
    const phone = orderPhoneNeedle(word)
    if (phone && (customerPhoneKey(row?.customer?.phone).includes(phone) || customerPhoneKey(number).includes(phone))) return true
    if (text.includes(lower(word))) return true
    const compact = compactSearchText(word)
    return compact.length >= 3 && (compactItems.some(value => value.includes(compact))
      || hints.some(line => compactSearchText(line).includes(compact)))
  })
}
