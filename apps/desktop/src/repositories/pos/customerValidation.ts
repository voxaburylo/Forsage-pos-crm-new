/** Keep leading zeros and letters; keyboard scanners may append whitespace. */
export function normalizeCustomerBarcode(value: unknown): string {
  return String(value ?? '').replace(/\s/g, '')
}

/**
 * Ключ тотожності телефону. 22.12.2026 (QA Е3): «501112233», «80501112233» і «0038 050 111 22 33» — той самий
 * номер, що й «+380501112233»; раніше каса створювала за ними ще одну картку клієнта.
 */
export function customerPhoneKey(value: unknown): string {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length === 10 && digits.startsWith('0')) return `38${digits}`
  if (digits.length === 9 && !digits.startsWith('0')) return `380${digits}`
  if (digits.length === 11 && digits.startsWith('80')) return `3${digits}`
  if (digits.length === 14 && digits.startsWith('00380')) return digits.slice(2)
  return digits
}

/** Набраний у пошуку шматок номера: лише повний «0XXXXXXXXX» стає «380…», решта цифр — як набрано. */
export function customerPhoneFragment(value: unknown): string {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.length === 10 && digits.startsWith('0') ? `38${digits}` : digits
}

export function validateCustomerChanges(input: Record<string, unknown>): void {
  if (input.phone !== undefined && !customerPhoneKey(input.phone)) throw new Error('Вкажіть номер телефону')
  if (input.client_status !== undefined && !['client', 'sto'].includes(String(input.client_status))) {
    throw new Error('Оберіть статус клієнта зі списку')
  }
  if (input.discount_pct !== undefined && (!Number.isFinite(Number(input.discount_pct)) || Number(input.discount_pct) < 0 || Number(input.discount_pct) > 100)) {
    throw new Error('Процент клієнта має бути від 0 до 100')
  }
  if (input.bonus_balance !== undefined && (!Number.isSafeInteger(Number(input.bonus_balance)) || Number(input.bonus_balance) < 0)) {
    throw new Error('Вкажіть коректну суму бонусів')
  }
}
