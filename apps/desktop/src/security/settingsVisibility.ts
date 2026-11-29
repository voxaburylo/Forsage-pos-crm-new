/**
 * 29.11.2026 (аудит, п. 2): сервер ховає від касира й менеджера ключі ПРРО, ключ VIN-декодера, мерчант банку й chat ID
 * власника (server/src/routes/admin.ts, SENSITIVE_SETTINGS), а каса віддавала всі поля будь-якій ролі — і на ПК
 * менеджера, і у веб через головний ПК. Тепер правило одне.
 *
 * Сітка націнок (markup_rules) лишається видимою на касі: касир проводить прихід і ставить ціну продажу за сіткою —
 * без неї прихід рахував би ціну неправильно. Адреса термінала теж лишається: з нею працює каса на оплаті карткою.
 */
export const TILL_HIDDEN_SETTINGS = ['kashalot_license_key', 'kashalot_pin', 'vin_decoder_api_key', 'privatbank_merchant_id', 'owner_telegram_chat_id'] as const

export function visibleTillSettings<T>(settings: T, role: string | null | undefined): T {
  if (['owner', 'admin'].includes(String(role ?? '')) || !settings || typeof settings !== 'object') return settings
  const copy = { ...(settings as Record<string, unknown>) }
  for (const key of TILL_HIDDEN_SETTINGS) delete copy[key]
  return copy as T
}
