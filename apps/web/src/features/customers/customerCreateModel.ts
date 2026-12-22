import { canManageCustomerDiscount, canManageCustomerFinancials } from './customerEditPermissions'

export type CustomerLoyaltyMode = 'discount' | 'cashback'

/** Search text is not necessarily a phone: never turn a name, VIN or SKU into contact data. */
export function customerPhoneFromSearch(value: string): string {
  const text = value.trim()
  if (!/^\+?[\d\s()-]+$/.test(text)) return ''
  const digits = text.replace(/\D/g, '')
  if (/^380\d{9}$/.test(digits)) return `+${digits}`
  if (/^0\d{9}$/.test(digits) && !text.startsWith('+')) return `+38${digits}`
  // 22.12.2026 (QA Е3): «80501112233» і «00380501112233» — той самий номер; каса звіряє так само (customerPhoneKey).
  if (/^80\d{9}$/.test(digits) && !text.startsWith('+')) return `+3${digits}`
  if (/^00380\d{9}$/.test(digits) && !text.startsWith('+')) return `+${digits.slice(2)}`
  return ''
}

/** A product code, phone fragment, VIN or first fuzzy hit is not proof of identity. */
export function exactPhoneMatches<T extends { phone: string }>(customers: T[], value: string): T[] {
  const phone = customerPhoneFromSearch(value)
  return phone ? customers.filter(row => customerPhoneFromSearch(row.phone ?? '') === phone) : []
}

/** The UI must not confer financial rights just because creation exposes the existing selector. */
export function customerCreationLoyaltyPayload(role: string | null | undefined, draft: {
  discount_pct: string
  loyalty_mode: CustomerLoyaltyMode
  price_tier_id: string
}): { discount_pct?: number; loyalty_mode?: CustomerLoyaltyMode; price_tier_id?: string | null } {
  const canManageFinancials = canManageCustomerFinancials(role)
  const canManageDiscount = canManageCustomerDiscount(role)
  if (!canManageDiscount) return {}
  const discount = Number(draft.discount_pct.trim().replace(',', '.'))
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
    throw new Error('Відсоток має бути від 0 до 100%')
  }
  return {
    discount_pct: discount,
    ...(canManageFinancials ? {
      loyalty_mode: draft.loyalty_mode === 'cashback' ? 'cashback' : 'discount',
      price_tier_id: draft.price_tier_id || null,
    } : {}),
  }
}
