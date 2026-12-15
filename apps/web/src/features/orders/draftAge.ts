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
export function draftConvertPath(order: DraftCandidate & { id: string }): string {
  return isQuickDraft(order) ? `/orders/new?draftId=${order.id}` : `/orders/${order.id}/edit`
}

export type DraftContact = { name?: string; phone?: string }

/** The till stores vehicle_info as JSON and does not persist per-line is_draft_note.
 * A marker is needed even for a linked customer or a completely empty note.
 * source=mobile_draft alone also covers ordinary forms with prices and stock. */
export function readDraftContact(info: unknown): DraftContact | null {
  const value = (info as { draft_note?: unknown } | null)?.draft_note
  if (typeof value !== 'object' || !value || Array.isArray(value)) return null
  const { name, phone } = value as Record<string, unknown>
  return {
    ...(typeof name === 'string' && name.trim() ? { name: name.trim() } : {}),
    ...(typeof phone === 'string' && phone.trim() ? { phone: phone.trim() } : {}),
  }
}

export interface DraftCandidate {
  status?: string
  vehicle_info?: unknown
  items?: readonly {
    is_draft_note?: boolean; product_id?: string | null; supplier_id?: string | null
    sku?: string | null; item_status?: string; item_type?: string; qty?: number
    buy_price?: number; sell_price?: number; expected_date?: string | null
    source_type?: string; core_deposit_amount?: number; variants?: readonly unknown[]
  }[]
  prepayment?: number | null
  total_paid?: number | null
  total_amount?: number | null
  sale_id?: string | null
}

export function isQuickDraft(order: DraftCandidate): boolean {
  if (order.status && !['lead', 'quoted'].includes(order.status)) return false
  if (order.sale_id || [order.total_amount, order.total_paid, order.prepayment].some(value => Number(value ?? 0) !== 0)) return false
  const items = order.items ?? []
  if (!readDraftContact(order.vehicle_info) && !items.some(item => item.is_draft_note)) return false
  if (Object.entries(order.vehicle_info ?? {}).some(([key, value]) => !['vin', 'draft_note'].includes(key) && value)) return false
  return items.every(item => !item.product_id && !item.sku && !item.supplier_id && !item.expected_date &&
    !item.variants?.length && !item.core_deposit_amount && (!item.source_type || item.source_type === 'supplier') &&
    Number(item.buy_price ?? 0) === 0 && Number(item.sell_price ?? 0) === 0 && Number(item.qty ?? 1) === 1 &&
    item.item_type !== 'service' && (!item.item_status || item.item_status === 'pending'))
}
