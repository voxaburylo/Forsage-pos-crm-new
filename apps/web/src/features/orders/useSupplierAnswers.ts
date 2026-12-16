import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import type { SupplierCrossAnswer } from '@/features/products/SupplierCrossAnalogs'
import { looksLikeArticle, type SupplierOffer } from './SupplierOfferSuggestions'
import { isArticleQuery } from './orderArticleLookup'
import { searchSupplierOffers } from './supplierOfferSearch'

/**
 * Товари постачальників і аналоги за кросами для запиту-артикула (винесено з OrderAvailability.tsx 30.11.2026, пакет Б).
 * Дані — з сервера (потрібен інтернет); без інтернету прямий пошук на ПК відповідає з копії прайсів головного ПК. Прямий пошук швидкий; кроси можуть чекати Омегу (до 40 с) — показуємо, що вже прийшло.
 */
export type SupplierAnswerState = 'idle' | 'loading' | 'done' | 'failed'
export interface SupplierAnswers {
  direct: SupplierOffer[]
  crosses: SupplierCrossAnswer | null
  /** Ще шукаємо (хоч один із двох запитів у дорозі). */
  loading: boolean
  /** 05.12.2026: пошук за самим номером ще в дорозі (кроси можуть іти довше — на них сам товар не чекає). */
  directLoading: boolean
  /** Обидва запити не вдалися — немає інтернету чи зв'язку з сервером. */
  offline: boolean
  crossesFailed?: boolean
  /** Частина кросів ще завантажується з Омеги. */
  pending: boolean
  /** 04.12.2026: прямий пошук відповів із копії прайсів головного ПК (немає інтернету) — час її звірки; null — відповідь сервера. */
  copyAt: string | null
}

/** Стан пошуку для таблиці результатів (винесено з OrderFormPage.tsx 04.12.2026 разом із позначкою копії прайсів). */
export function searchTableStatus(answers: SupplierAnswers, article: boolean) {
  const different = answers.crosses?.crosses.some(cross => cross.supplier.some(offer => offer.copy_at !== answers.copyAt))
  return { loading: answers.loading, offline: answers.offline, pending: answers.pending, article, copyAt: different ? null : answers.copyAt,
    ...(!answers.offline && answers.crossesFailed ? { crossesFailed: true } : {}) }
}

export function useSupplierAnswers(query: string, enabled = true): SupplierAnswers {
  const needle = query.trim()
  const [direct, setDirect] = useState<SupplierOffer[]>([])
  const [crosses, setCrosses] = useState<SupplierCrossAnswer | null>(null)
  const [copyAt, setCopyAt] = useState<string | null>(null)
  const [state, setState] = useState<{ direct: SupplierAnswerState; crosses: SupplierAnswerState }>({ direct: 'idle', crosses: 'idle' })
  useEffect(() => {
    setDirect([]); setCrosses(null); setCopyAt(null)
    if (!enabled || !isArticleQuery(needle, looksLikeArticle)) { setState({ direct: 'idle', crosses: 'idle' }); return }
    setState({ direct: 'loading', crosses: 'loading' })
    let cancelled = false
    const q = encodeURIComponent(needle)
    // Пошук за номером іде через supplierOfferSearch.ts: там і позначка «копія прайсів».
    const fast = window.setTimeout(() => {
      searchSupplierOffers(needle)
        .then(answer => { if (!cancelled) { setDirect(answer.offers); setCopyAt(answer.copyAt); setState(current => ({ ...current, direct: 'done' })) } },
          () => { if (!cancelled) setState(current => ({ ...current, direct: 'failed' })) })
    }, 350)
    const slow = window.setTimeout(() => {
      api.get<{ data: SupplierCrossAnswer }>('/api/v1/supplier-offers/crosses?q=' + q, { silent: true, timeoutMs: 40_000 })
        .then(answer => {
          if (cancelled) return
          if (!Array.isArray(answer?.data?.crosses) || answer.data.crosses.some(cross =>
            !Array.isArray(cross?.supplier) || !Array.isArray(cross?.ours))) throw Error('Некоректна відповідь пошуку аналогів')
          setCrosses(answer.data)
          setState(current => ({ ...current, crosses: 'done' }))
        }).catch(() => { if (!cancelled) setState(current => ({ ...current, crosses: 'failed' })) })
    }, 600)
    return () => { cancelled = true; window.clearTimeout(fast); window.clearTimeout(slow) }
  }, [needle, enabled])
  return {
    direct, crosses,
    loading: state.direct === 'loading' || state.crosses === 'loading',
    directLoading: state.direct === 'loading',
    offline: state.direct === 'failed' && state.crosses === 'failed',
    crossesFailed: state.crosses === 'failed' || crosses?.incomplete === true,
    pending: crosses?.pending === true && !crosses.incomplete,
    copyAt,
  }
}
