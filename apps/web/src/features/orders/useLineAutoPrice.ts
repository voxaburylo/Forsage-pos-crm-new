import type { Dispatch, SetStateAction } from 'react'
import { toast } from '@/components/ui/Toast'
import { pricingApi } from '@/features/admin/pricingApi'
import type { OrderLine } from './OrderLineRow'
import { autoPriceMode, autoPriceResult, type AutoPriceMode } from './orderLineAutoPrice'
import { orderNumber } from './orderUx'

/**
 * Розрахунок ціни продажу за сіткою націнок у рядку замовлення (05.12.2026; винесено з OrderFormPage.tsx за правилом
 * власника 26.11 — файл понад 1 500 рядків, а пакет 167 зачепив саме цей шматок). Правила — orderLineAutoPrice.ts.
 * Сітку рахує каса зі своїх налаштувань (без інтернету), у вебі — сервер.
 */
export function useLineAutoPrice<T extends OrderLine>(input: {
  /** Рядки бланка на цю мить. */
  rows: () => T[]
  setItems: Dispatch<SetStateAction<T[]>>
  /** Бланк зберігається або вже збережений — відповідь, що запізнилась, не застосовуємо. */
  blocked: () => boolean
}) {
  const sameRow = (item: T, row: T) => item === row || (!!row.id && item.id === row.id) || (!!row.local_key && item.local_key === row.local_key)

  /**
   * «За таблицею» зі списку націнок (silent = false) і автоматичний розрахунок після введення закупки (silent = true).
   * Вибір «За таблицею» вручну дозволяє зменшити ціну, автоматичний перерахунок — ні.
   */
  async function priceByTable(index: number, silent = false, mode: AutoPriceMode = 'set'): Promise<void> {
    const row = input.rows()[index]
    const buy = Math.round((orderNumber(row?.buy_price ?? '0') || 0) * 100)
    if (!row || !buy) { if (!silent) toast.error('Спершу вкажіть ціну закупки'); return }
    try {
      const grid = (await pricingApi.autoRetail(buy)).data.retail_price
      if (input.blocked()) return
      if (grid == null && !silent) { toast.warning('Націнка за таблицею не налаштована'); return }
      input.setItems(current => current.map(item => {
        // Поки рахували, рядок могли змінити: застосовуємо лише до тієї самої закупки й тієї самої ціни.
        if (item.sell_manual !== row.sell_manual || (silent && item.sell_manual)) return item
        if (!sameRow(item, row) || item.sell_price !== row.sell_price || Math.round(orderNumber(item.buy_price ?? '0') * 100) !== buy) return item
        const next = autoPriceResult(mode, grid, buy, Math.round(orderNumber(item.sell_price) * 100))
        if (next == null || (silent && next < Math.round(orderNumber(item.sell_price) * 100))) return item
        return { ...item, sell_price: String(next / 100), sell_auto: mode === 'set' ? silent : item.sell_auto, sell_manual: !silent }
      }))
    } catch { if (!silent) toast.error('Помилка розрахунку за таблицею') }
  }

  /** Закупку ввели (Enter або курсор вийшов з поля). */
  function buyCommitted(index: number, changed: boolean): void {
    const mode = autoPriceMode(input.rows()[index], changed)
    if (mode) void priceByTable(index, true, mode)
  }

  return { priceByTable, buyCommitted }
}
