import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import { looksLikeArticle, type SupplierOffer } from './SupplierOfferSuggestions'
import { isArticleQuery } from './orderArticleLookup'

/**
 * Товари постачальників і аналоги за кросами для запиту-артикула (винесено з OrderAvailability.tsx 30.11.2026, пакет Б).
 * Дані — з сервера (потрібен інтернет). Прямий пошук швидкий; кроси можуть чекати Омегу (до 40 с) — показуємо, що вже прийшло.
 */
export type SupplierAnswerState = 'idle' | 'loading' | 'done' | 'failed'
export interface SupplierAnswers {
  direct: SupplierOffer[]
  crosses: SupplierCrossAnswer | null
  /** Ще шукаємо (хоч один із двох запитів у дорозі). */
  loading: boolean
  /** Обидва запити не вдалися — немає інтернету чи зв'язку з сервером. */
  offline: boolean
  /** Частина кросів ще завантажується з Омеги. */
  pending: boolean
}

export function useSupplierAnswers(query: string, enabled = true): SupplierAnswers {
  const needle = query.trim()
  const [direct, setDirect] = useState<SupplierOffer[]>([])
  const [crosses, setCrosses] = useState<SupplierCrossAnswer | null>(null)
  const [state, setState] = useState<{ direct: SupplierAnswerState; crosses: SupplierAnswerState }>({ direct: 'idle', crosses: 'idle' })
  useEffect(() => {
    setDirect([]); setCrosses(null)
    if (!enabled || !isArticleQuery(needle, looksLikeArticle)) { setState({ direct: 'idle', crosses: 'idle' }); return }
    setState({ direct: 'loading', crosses: 'loading' })
    let cancelled = false
    const q = encodeURIComponent(needle)
    const fast = window.setTimeout(() => {
      api.get<{ data: SupplierOffer[] }>('/api/v1/supplier-offers/search?q=' + q, { silent: true, timeoutMs: 10_000 })
        .then(answer => { if (!cancelled) { setDirect(answer.data); setState(current => ({ ...current, direct: 'done' })) } },
          () => { if (!cancelled) setState(current => ({ ...current, direct: 'failed' })) })
    }, 350)
    const slow = window.setTimeout(() => {
      api.get<{ data: SupplierCrossAnswer }>('/api/v1/supplier-offers/crosses?q=' + q, { silent: true, timeoutMs: 40_000 })
        .then(answer => { if (!cancelled) { setCrosses(answer.data); setState(current => ({ ...current, crosses: 'done' })) } },
          () => { if (!cancelled) setState(current => ({ ...current, crosses: 'failed' })) })
    }, 600)
    return () => { cancelled = true; window.clearTimeout(fast); window.clearTimeout(slow) }
  }, [needle, enabled])
  return {
    direct, crosses,
    loading: state.direct === 'loading' || state.crosses === 'loading',
    offline: state.direct === 'failed' && state.crosses === 'failed',
    pending: crosses?.pending === true,
  }
}
