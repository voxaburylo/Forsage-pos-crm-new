/**
 * 28.11.2026 (план замовлень, пакет 6): скільки чернетка лежить без руху. Забута чернетка — клієнт, якому ніхто
 * не подзвонив; старі (від 3 днів) підсвічуються, щоб менеджер або оформив, або видалив.
 */
export const STALE_DRAFT_DAYS = 3

export function draftAge(iso: string | null | undefined, now = new Date()): { label: string; stale: boolean } | null {
  const at = new Date(String(iso ?? ''))
  if (!Number.isFinite(at.getTime())) return null
  const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const days = Math.max(0, Math.round((day(now) - day(at)) / 86_400_000))
  const label = days === 0 ? 'сьогодні' : days === 1 ? 'вчора' : `${days} ${dayWord(days)} тому`
  return { label, stale: days >= STALE_DRAFT_DAYS }
}

function dayWord(count: number) {
  const mod10 = count % 10, mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return 'день'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'дні'
  return 'днів'
}

/** Звідки чернетка: сайт, телефон, чат-бот, записка менеджера чи бланк у програмі. */
export function draftSourceLabel(order: { source?: string | null; items?: Array<{ is_draft_note?: boolean }> }): string {
  if (order.items?.some(item => item.is_draft_note)) return 'Записка'
  // Джерела — OrderSource в orderApi.ts.
  const labels: Record<string, string> = { site: 'Сайт', mobile_draft: 'Записка', phone: 'Телефон', messenger: 'Месенджер', telegram_bot: 'Чат-бот', walk_in: 'Бланк' }
  return labels[String(order.source ?? '')] ?? 'Бланк'
}

/** «Оформити»: записку відкриваємо в новому бланку (вона без цін і артикулів), інше — у тому самому замовленні. */
export function draftConvertPath(order: { id: string; items?: Array<{ is_draft_note?: boolean }> }): string {
  return order.items?.some(item => item.is_draft_note) ? `/orders/new?draftId=${order.id}` : `/orders/${order.id}/edit`
}
