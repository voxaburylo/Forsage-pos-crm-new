import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { changeOrderSearch, compactSearchText, listSearchForTab, orderListScope, orderMatchesListSearch, orderSearchWords } from './orderListFilter'
import { searchScopeLabel } from './OrderListScope'

// 11.12.2026 (перевірка вкладки «Замовлення», незручності 8–11).
const order = {
  id: 'o1', order_number: 260, kp_number: null, comment: 'передзвонити s',
  customer: { full_name: 'Петренко Олег', phone: '380671234567', card_barcode: null },
  vehicle_info: { make: 'Renault', model: 'Megane', vin: 'VF1BR2' },
  items: [{ name: 'Колодки гальмівні передні s', sku: 'GDB1330' }, { name: 'Фільтр масляний s', sku: 'W75/3' }],
}
const found = (search: string) => orderMatchesListSearch(order, search.toLowerCase().trim())

it('finds the pickup cell with a customer even when supplier lines are still waiting',()=>{
  const packed={...order,pickup_cell:'К-17',status:'ordered'}
  expect(orderMatchesListSearch(packed,'олег к-17')).toBe(true)
  expect(orderMatchesListSearch(packed,'к-12')).toBe(false)
})

describe('order list search on the screen: the same rule as the till', () => {
  it('finds the note by any optional field or a handwritten position without a customer card',()=>{
    const draft={id:'d',status:'lead',items:[],vehicle_info:{vin:'TEST112',draft_contact:{name:'Андрій',phone:'000 123-45-67'},draft_list:['Шарова опора','Фільтр W75/3']}}
    for(const text of ['андрій шарова','+380001234567','000 123 45 67','test112 фільтр','w753']) {
      expect(orderMatchesListSearch(draft,text),text).toBe(true)
    }
    expect(orderMatchesListSearch({...draft,status:'ready'},'шарова')).toBe(false)
    expect(orderMatchesListSearch({...draft,customer_id:'other'},'андрій')).toBe(false)
  })
  it('finds unlinked draft contacts by name and normalized phone', () => {
    const draft = { ...order, customer: null, vehicle_info: {draft_note: {name: 'Андрій', phone: '+380 (67) 765-43-21'}} }
    expect(orderMatchesListSearch(draft, 'андрій фільтр')).toBe(true)
    expect(orderMatchesListSearch(draft, '067 765 43 21')).toBe(true)
    expect(orderMatchesListSearch(draft, 'петренко')).toBe(false)
    expect(orderMatchesListSearch({...draft, status: 'completed'}, 'андрій')).toBe(false)
  })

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
  it('drafts use their own visible search', () => {
    expect(listSearchForTab('drafts', false, 'петренко')).toBe('петренко')
    expect(listSearchForTab('all', false, 'петренко')).toBe('петренко')
    expect(listSearchForTab('ready', true, 'петренко')).toBeUndefined()
  })

  it('the hint names the previous view, even if that view was «Усі активні»', () => {
    expect(searchScopeLabel('петренко', 'ready')).toBe('До видачі')
    expect(searchScopeLabel('петренко', 'completed')).toBe('Виконані')
    expect(searchScopeLabel('петренко', 'all')).toBe('Усі замовлення')
    expect(searchScopeLabel('петренко', 'open')).toBe('Усі активні')
    expect(searchScopeLabel('петренко', 'drafts')).toBeNull()
    expect(searchScopeLabel('   ', 'ready')).toBeNull()
  })

  it('opens all orders and retains the optional active-only filter',()=>{
    const all=orderListScope('all',false,'','created_desc','')
    const open=orderListScope('open',false,'','created_desc','')
    expect(all.status).toBe(open.status+',completed,archived,canceled')
    expect(open.status).toBe('lead,quoted,new,in_progress,ordered,arrived,called,no_answer,ready')
  })
  it.each(['all','open','ready','active','completed','canceled'] as const)('search in %s includes historical orders before paging and omits both date bounds', tab => {
    const scope = orderListScope(tab,false,'  Петренко  ','created_asc','2026-11-16')
    expect(scope).toEqual({search:'Петренко',sort:'created_asc',status:'lead,quoted,new,in_progress,ordered,arrived,called,no_answer,ready,completed,archived,canceled'})
    const previous = orderListScope(tab,false,'  ','created_asc','2026-11-16')
    expect(previous.date_from).toBeTruthy()
    expect(previous.date_to).toBeTruthy()
    expect(previous.status===scope.status).toBe(tab==='all')
    expect(previous.search).toBeUndefined()
  })

  it('preserves separate scopes for drafts and chats', () => {
    expect(orderListScope('drafts',false,'Петренко','created_desc','')).toEqual({sort:'updated_desc',status:'lead,quoted',search:'Петренко'})
    expect(orderListScope('drafts',false,'','created_asc','2026-11-16')).toEqual({sort:'updated_desc',status:'lead,quoted'})
    expect(orderListScope('bots',true,'Петренко','created_desc','2026-11-16')).toEqual({})
  })

  it('keeps the pre-search page when editing a request or going to a second page', () => {
    const view={sort:'created_asc',tab:'ready',day:'2026-11-16',search:'',offset:100}
    const initial=changeOrderSearch(view,'Клієнт')
    expect(initial.offset).toBe(0)
    const next=changeOrderSearch({...initial,offset:50},'Клієнт Авто')
    expect(next.offset).toBe(0)
    expect(changeOrderSearch({...next,offset:150},'')).toMatchObject(view)
    expect(changeOrderSearch(view,'  ').offset).toBe(100)
  })

  it('the list and the drafts use them', () => {
    // 12.12.2026: таблицю списку винесено з OrdersPage.tsx в OrdersTable.tsx.
    const page = readFileSync(new URL('./OrdersPage.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./OrdersTable.tsx', import.meta.url), 'utf8')
    const drafts = readFileSync(new URL('./DraftsGrid.tsx', import.meta.url), 'utf8')
    expect(page).toContain('orderListScope(tab, chatMode, query, listSort, listDay)')
    expect(page).toContain('<OrderSearchScopeHint search={search} tab={statusTab} day={day} />')
    // Відступ всередині списку, щоб над закріпленим номером не було видно чужих рядків.
    expect(page).toMatch(/<div ref=\{pageTop\} className="[^"]*overflow-y-auto[^"]*" data-order-list-scroll/)
    expect(page).toContain('verifiedSearch={verifiedSearch}')
    expect(drafts).toContain('<div ref={pageTop} className="flex-1 p-4 md:p-6 overflow-y-auto')
  })
})
