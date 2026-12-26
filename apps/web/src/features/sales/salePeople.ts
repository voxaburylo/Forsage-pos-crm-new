import type { SalePerson } from '@/types/sale'

/** Продавець на копії чека — як на касі: менеджер, а без нього касир. Невідомого не друкуємо (26.12.2026, п. 10). */
export function receiptSellerName(sale: { manager?: SalePerson | null; cashier?: SalePerson | null }): string {
  for (const person of [sale.manager, sale.cashier]) {
    const label = salePersonLabel(person)
    if (label !== UNKNOWN_PERSON) return person!.full_name!.trim()
  }
  return ''
}

const UNKNOWN_PERSON = 'Не вказано в історичному записі'

export function salePersonLabel(person: SalePerson | null | undefined): string {
  const name = person?.full_name?.trim()
  if (!name || name === person?.id || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name)) {
    return UNKNOWN_PERSON
  }
  return name + (person?.deleted_at || person?.is_active === false ? ' (неактивний)' : '')
}
