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

export function readSupplierSearch(answer: unknown): SupplierSearchAnswer {
  const body = answer as { data?: unknown; copy?: { at?: unknown } | null } | null
  const offers = Array.isArray(body?.data) ? (body.data as SupplierOffer[]) : []
  if (!body?.copy || typeof body.copy !== 'object') return { offers, copyAt: null }
  const copyAt = typeof body.copy.at === 'string' && !Number.isNaN(Date.parse(body.copy.at)) ? body.copy.at : ''
  // Позначка їде з кожним товаром: рядок замовлення й підказки знають, що це не свіжа відповідь.
  // 07.12.2026 (пакет 181): товар, який головний ПК щойно спитав у постачальника сам (live), — свіжий, без позначки.
  return { offers: offers.map(offer => offer.live ? offer : ({ ...offer, copy_at: offer.updated_at && Number.isFinite(Date.parse(offer.updated_at)) ? offer.updated_at : copyAt })), copyAt }
}

export async function searchSupplierOffers(query: string): Promise<SupplierSearchAnswer> {
  return readSupplierSearch(await api.get<unknown>('/api/v1/supplier-offers/search?q=' + encodeURIComponent(query), { silent: true, timeoutMs: 10_000 }))
}

const two = (value: number) => String(value).padStart(2, '0')

/** «04.12 10:05» за годинником цього ПК; порожньо — час невідомий. */
export function copyTime(at: string): string {
  const time = at ? new Date(at) : null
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

/** Позначка копії серед товарів (усі вони з однієї відповіді); null — відповідь свіжа. */
export function offersCopyAt(offers: readonly SupplierOffer[]): string | null {
  const marked = offers.find(offer => typeof offer.copy_at === 'string')
  return marked ? marked.copy_at ?? '' : null
}

/** Хвостик до повідомлення про підставлений товар; порожньо — відповідь свіжа. */
export function copySuffix(offer: SupplierOffer): string {
  return typeof offer.copy_at === 'string' ? ` (${copyLabel(offer.copy_at)})` : ''
}
