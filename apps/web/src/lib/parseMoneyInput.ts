/** Convert a typed or pasted UAH amount without rounding or accepting JS numeric syntax. */
export function parseMoneyInput(value: string): number | null {
  const text = value.trim()
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(text)) return null
  const [whole, fraction = ''] = text.replace(/[ \u00a0\u202f]/g, '').split(/[.,]/)
  const cents = Number(whole + fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

export const moneyFormatHint = 'Введіть суму у гривнях, наприклад 125,50. Після коми — до двох цифр.'
