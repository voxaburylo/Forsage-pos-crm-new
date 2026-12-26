import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { keyboardPickAction } from './useKeyboardPick'
import { orderSearchOrder } from '@/features/orders/useOrderProductSearch'

// 27.11.2026, огляд каси: Enter у пошуку каси й бланка не додавав товар, стрілки не ходили. Дані з літерою «s».
const base = { query: 'W712/95 s', settledQuery: 'W712/95 s', loading: false, count: 3, active: 0 }

describe('keyboard pick in product search', () => {
  it('Enter adds the highlighted row, arrows move within the list', () => {
    expect(keyboardPickAction('Enter', base)).toEqual({ kind: 'pick', index: 0 })
    expect(keyboardPickAction('ArrowDown', base)).toEqual({ kind: 'move', active: 1 })
    expect(keyboardPickAction('ArrowDown', { ...base, active: 2 })).toEqual({ kind: 'move', active: 2 })
    expect(keyboardPickAction('ArrowUp', { ...base, active: 0 })).toEqual({ kind: 'move', active: 0 })
    expect(keyboardPickAction('Enter', { ...base, active: 2 })).toEqual({ kind: 'pick', index: 2 })
  })

  it('waits for the results of the typed query instead of adding a row of the previous one', () => {
    expect(keyboardPickAction('Enter', { ...base, settledQuery: 'W712' })).toEqual({ kind: 'wait' })
    expect(keyboardPickAction('Enter', { ...base, loading: true })).toEqual({ kind: 'wait' })
  })

  it('does nothing on an empty query, no results or other keys', () => {
    expect(keyboardPickAction('Enter', { ...base, query: ' ', settledQuery: ' ' })).toEqual({ kind: 'none' })
    expect(keyboardPickAction('Enter', { ...base, count: 0 })).toEqual({ kind: 'none' })
    expect(keyboardPickAction('s', base)).toEqual({ kind: 'none' })
  })

  it('the till search and the order form both use it; the hint on the card matches', () => {
    const pos = readFileSync(path.resolve(__dirname, '../features/pos/SearchPanel.tsx'), 'utf8')
    const form = readFileSync(path.resolve(__dirname, '../features/orders/OrderFormPage.tsx'), 'utf8')
    expect(pos).toContain('keyboardPick.onKeyDown(e)')
    expect(pos).toContain('Enter щоб додати')
    // Швидко набраний артикул із літерами, який сканер-перехоплювач узяв за скан, — у пошук, а не «штрих-код не знайдено».
    expect(pos).toContain('} else if (!customerOnly && !/^\\d+$/.test(normalizedCode)) {')
    expect(pos).toContain('setQuery((current) => current + normalizedCode)')
    expect(form).toContain('keyboardPick.onKeyDown(e)')
    expect(form).toContain('searchInputRef.current?.focus()')
  })
})

describe('order form result order', () => {
  const rows = [{ id: 'bosch s', qty_available: 3, qty_on_hand: 3 }, { id: 'mann s', qty_available: 0, qty_on_hand: 0 }, { id: 'other s', qty_available: 2, qty_on_hand: 2 }]
  it('an article query keeps the till order (exact article first even without stock)', () => {
    expect(orderSearchOrder('W712/95', rows).map(r => r.id)).toEqual(['bosch s', 'mann s', 'other s'])
  })
  it('a query in words puts stock first', () => {
    expect(orderSearchOrder('фільтр масляний s', rows).map(r => r.id)).toEqual(['bosch s', 'other s', 'mann s'])
  })
})
