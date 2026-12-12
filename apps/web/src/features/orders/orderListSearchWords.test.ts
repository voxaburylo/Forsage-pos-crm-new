import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { compactSearchText, listSearchForTab, orderMatchesListSearch, orderSearchWords } from './orderListFilter'
import { searchScopeLabel } from './OrderListScope'

// 11.12.2026 (перевірка вкладки «Замовлення», незручності 8–11).
const order = {
  id: 'o1', order_number: 260, kp_number: null, comment: 'передзвонити s',
  customer: { full_name: 'Петренко Олег', phone: '380671234567', card_barcode: null },
  vehicle_info: { make: 'Renault', model: 'Megane', vin: 'VF1BR2' },
  items: [{ name: 'Колодки гальмівні передні s', sku: 'GDB1330' }, { name: 'Фільтр масляний s', sku: 'W75/3' }],
}
const found = (search: string) => orderMatchesListSearch(order, search.toLowerCase().trim())

describe('order list search on the screen: the same rule as the till', () => {
  it('the words', () => {
    expect(orderSearchWords('  олег   петренко ')).toEqual(['олег', 'петренко'])
    expect(orderSearchWords('067 123 45 67')).toEqual(['067 123 45 67'])
    expect(orderSearchWords('#260')).toEqual(['260'])
    expect(orderSearchWords('№260')).toEqual(['260'])
    expect(orderSearchWords('a b c d e f g h')).toHaveLength(6)
    expect(compactSearchText('W75/3 s')).toBe('w753s')
  })

  it('finds what the solid-text search missed', () => {
    for (const search of ['Олег Петренко', 'GDB 1330', 'gdb-1330', 'W753', '#260', '№260', 'Петренко Megane', 'колодки фільтр', 'VF1BR2 олег']) {
      expect(found(search), search).toBe(true)
    }
  })

  it('what worked before still works; every word must be found', () => {
    for (const search of ['Петренко', 'GDB1330', 'W75/3', 'megane', '067 123 45 67', '260', 'передзвонити s']) expect(found(search), search).toBe(true)
    expect(found('Петренко свічка')).toBe(false)
    expect(found('іваненко')).toBe(false)
  })

  it('the rule is the same in the till module', () => {
    const till = readFileSync(new URL('../../../../desktop/src/repositories/orders/orderListSearch.ts', import.meta.url), 'utf8')
    expect(till).toContain('export const ORDER_SEARCH_MAX_WORDS = 6')
    expect(till).toContain("word.startsWith('#') || word.startsWith('№')")
    expect(till).toContain('compact.length >= 3')
  })
})

describe('order list: drafts without a stale search, the scope hint, a new page from the top', () => {
  it('drafts are read without the search typed in the list', () => {
    expect(listSearchForTab('drafts', false, 'петренко')).toBeUndefined()
    expect(listSearchForTab('all', false, 'петренко')).toBe('петренко')
    expect(listSearchForTab('ready', true, 'петренко')).toBeUndefined()
  })

  it('the hint appears only while searching outside «Усі активні»', () => {
    expect(searchScopeLabel('петренко', 'ready')).toBe('До видачі')
    expect(searchScopeLabel('петренко', 'completed')).toBe('Виконані')
    expect(searchScopeLabel('петренко', 'all')).toBeNull()
    expect(searchScopeLabel('   ', 'ready')).toBeNull()
  })

  it('the list and the drafts use them', () => {
    // 12.12.2026: таблицю списку винесено з OrdersPage.tsx в OrdersTable.tsx.
    const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./OrdersTable.tsx', import.meta.url), 'utf8')
    const drafts = readFileSync(new URL('./DraftsGrid.tsx', import.meta.url), 'utf8')
    expect(page).toContain('search: listSearchForTab(tab, chatMode, serverSearch)')
    expect(page).toContain("<OrderSearchScopeHint search={search} tab={statusTab} onAll={() => onStatusTab('all')} />")
    expect(page).toContain('<div ref={pageTop} className="flex-1 p-4 md:p-6 overflow-y-auto')
    expect(drafts).toContain('<div ref={pageTop} className="flex-1 p-4 md:p-6 overflow-y-auto')
  })
})
