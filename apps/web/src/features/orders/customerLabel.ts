/**
 * 29.11.2026 (план замовлень, пакет 4, п. 14): у клієнта, записаного з блокнота чи сайту, замість імені часто стоїть
 * той самий номер телефону — у списку він показувався двічі. Імʼям вважаємо лише текст, у якому є літери; інакше —
 * «Без імені» (телефон показується один раз окремо, а імʼя можна вписати в картці клієнта).
 */
export function customerName(customer: { full_name?: string | null } | null | undefined, empty = 'Без імені'): string {
  const name = String(customer?.full_name ?? '').trim()
  return name && /\p{L}/u.test(name) ? name : empty
}
