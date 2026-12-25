type Option = { id: string; name: string; phone?: string | null }
/** Назва без різниці у великих літерах і зайвих пробілах. */
export const supplierNameKey = (value: string) => nameKey(value)
const nameKey = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('uk-UA')
const phoneKey = (value: string) => {
  if (!/^\+?[\d\s()-]+$/.test(value.trim())) return ''
  const digits = value.replace(/\D/g, '')
  return /^0\d{9}$/.test(digits) ? `38${digits}` : digits.length >= 10 ? digits : ''
}

/** Unhighlighted Enter may confirm the only found row or one exact match, and only in a complete result set. */
export function supplierKeyboardChoice<T extends Option>(rows: readonly T[], query: string, active: number, complete: boolean): T | undefined {
  if (active >= 0 && rows[active]) return rows[active]
  if (!complete || !query.trim()) return undefined
  if (rows.length === 1) return rows[0]
  const name = nameKey(query), phone = phoneKey(query)
  const matches = rows.filter(row => nameKey(row.name) === name || (phone && phoneKey(row.phone ?? '') === phone))
  return matches.length === 1 ? matches[0] : undefined
}
