import { api } from '@/lib/api'
import type { SupplierOffer } from './SupplierOfferSuggestions'

/**
 * Пошук товарів постачальників за номером — одне місце для бланка замовлення (04.12.2026).
 * З інтернетом відповідає сервер. Без інтернету на ПК відповідає головний ПК зі своєї копії прайсів — тоді у відповіді
 * є позначка `copy.at` (коли копію востаннє звіряли): ціни й залишки — на той час, а не на цю мить.
 */
export interface SupplierSearchAnswer {
  offers: SupplierOffer[]
  /** null — відповідь сервера; рядок — це копія прайсів (час звірки; порожній — час невідомий). */
  copyAt: string | null
}

// Older tills used the Unix epoch when the time of the last price check was unknown.
function knownTime(value: unknown): string {
  return typeof value === 'string' && Date.parse(value) > 0 ? value : ''
}

export function readSupplierSearch(answer: unknown): SupplierSearchAnswer {
  const body = answer as { data?: unknown; copy?: { at?: unknown } | null } | null
  const offers = Array.isArray(body?.data) ? (body.data as SupplierOffer[]) : []
  if (!body?.copy || typeof body.copy !== 'object') return { offers, copyAt: null }
  const copyAt = knownTime(body.copy.at)
  // Позначка їде з кожним товаром: рядок замовлення й підказки знають, що це не свіжа відповідь.
  // 07.12.2026 (пакет 181): товар, який головний ПК щойно спитав у постачальника сам (live), — свіжий, без позначки.
  const marked = offers.map(offer => {
    if (offer.live) return offer
    const recorded = offer.copy_at ?? offer.updated_at
    return { ...offer, copy_at: recorded == null ? copyAt : knownTime(recorded) }
  })
  return { offers: marked, copyAt: marked.length ? offersCopyAt(marked) : copyAt }
}

export async function searchSupplierOffers(query: string): Promise<SupplierSearchAnswer> {
  return readSupplierSearch(await api.get<unknown>('/api/v1/supplier-offers/search?q=' + encodeURIComponent(query), { silent: true, timeoutMs: 10_000 }))
}

const two = (value: number) => String(value).padStart(2, '0')

/** «04.12 10:05» за годинником цього ПК; порожньо — час невідомий. */
export function copyTime(at: string): string {
  const time = knownTime(at) ? new Date(at) : null
  if (!time || Number.isNaN(time.getTime())) return ''
  return `${two(time.getDate())}.${two(time.getMonth() + 1)} ${two(time.getHours())}:${two(time.getMinutes())}`
}

/** Коротко: «копія прайсів від 04.12 10:05». */
export function copyLabel(at: string): string {
  const time = copyTime(at)
  return time ? `копія прайсів від ${time}` : 'копія прайсів'
}

/** Повне пояснення для таблиці пошуку. */
export function copyNote(at: string): string {
  return `Локальні прайси · ${copyLabel(at)}. Звірте ціни й залишки перед замовленням.`
}

/** Only a homogeneous set can have one timestamp for the entire list. */
export function offersCopyAt(offers: readonly SupplierOffer[]): string | null {
  const time = offers[0]?.copy_at
  return typeof time === 'string' && offers.every(offer => !offer.live && offer.copy_at === time) ? time : null
}

export function quoteStamp(copyAt?: string | null) {
  if (typeof copyAt !== 'string') return ''
  const time = copyTime(copyAt)
  return time ? 'Копія ' + time : 'Копія'
}

/** Dispatch is not a promise about arrival at the shop. Do not re-date stale quotes. */
export function dispatchNote(days?: number | null, copyAt?: string | null) {
  if (copyAt != null || days == null || !Number.isInteger(days) || days < 0 || days > 60) return ''
  return days === 0 ? 'Відправка сьогодні' : 'До відправки ' + days + ' дн.'
}

/** Хвостик до повідомлення про підставлений товар; порожньо — відповідь свіжа. */
export function copySuffix(offer: SupplierOffer): string {
  return typeof offer.copy_at === 'string' ? ` (${copyLabel(offer.copy_at)})` : ''
}
