import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { attentionTiles } from './AttentionTiles'
import { CollapsibleSection, rememberCollapsed, sectionCollapsed } from './CollapsibleSection'
import { orderAnalyticsSheets, orderPeriodRange, sourceLabel, STAGE_LINKS, type OrderAnalyticsReport } from './orderAnalyticsModel'

// 12.12.2026 (слово власника «виконуй все по аналітиці»): «Що потребує уваги», блоки, що згортаються, звіт «Замовлення».
describe('orders analytics on the screen', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('periods are Kyiv dates: today, the last 7 days, this month, own dates in any order', () => {
    const now = new Date('2026-12-12T20:30:00.000Z') // 22:30 у Києві
    expect(orderPeriodRange('today', { from: '', to: '' }, now)).toEqual({ from: '2026-12-12', to: '2026-12-12' })
    expect(orderPeriodRange('week', { from: '', to: '' }, now)).toEqual({ from: '2026-12-06', to: '2026-12-12' })
    expect(orderPeriodRange('month', { from: '', to: '' }, now)).toEqual({ from: '2026-12-01', to: '2026-12-12' })
    expect(orderPeriodRange('custom', { from: '2026-12-10', to: '2026-12-01' }, now)).toEqual({ from: '2026-12-01', to: '2026-12-10' })
    expect(orderPeriodRange('custom', { from: '2026-11-05', to: '' }, now)).toEqual({ from: '2026-11-05', to: '2026-11-05' })
  })

  it('attention: only what waits, each tile opens its list; shifts only for the owner', () => {
    const orders = { ready: { orders: 2, sum: 340000 }, to_order: { orders: 1, lines: 3 }, ordered: { orders: 4, lines: 6, late_lines: 2 }, negative_products: 5, open_shifts: 1 }
    const tiles = attentionTiles(orders, { debt: { count: 3, total: 120000 }, overdueCount: 0, lowStock: null, canSeeShifts: true })
    expect(tiles.map(tile => [tile.key, tile.to])).toEqual([
      ['ready', '/orders?tab=ready'], ['to_order', '/supplier-order'], ['ordered', '/orders?tab=active'],
      ['debt', '/customers?has_debt=true'], ['negative', '/analytics/recount'], ['shifts', '/shifts'],
    ])
    expect(tiles.find(tile => tile.key === 'ordered')).toMatchObject({ value: '6 поз.', tone: 'red', note: 'з них після очікуваної дати: 2' })
    expect(tiles.find(tile => tile.key === 'ready')?.value).toBe('2 замовлення')
    expect(attentionTiles(orders, { debt: { count: 0, total: 0 }, overdueCount: 0, lowStock: null, canSeeShifts: false }).some(tile => tile.key === 'shifts')).toBe(false)
    // Без головного ПК — лише те, що знає «Огляд».
    expect(attentionTiles(null, { debt: { count: 1, total: 5000 }, overdueCount: 2, lowStock: 4, canSeeShifts: true }).map(tile => tile.key)).toEqual(['overdue', 'debt', 'low'])
    expect(attentionTiles(null, { debt: { count: 0, total: 0 }, overdueCount: 0, lowStock: null, canSeeShifts: true })).toEqual([])
  })

  it('a block remembers that it was collapsed and keeps its summary in the header', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value) }, removeItem: (key: string) => { store.delete(key) } })
    const html = () => renderToStaticMarkup(<CollapsibleSection id="t" title="По днях" summary="3 дн."><p>таблиця</p></CollapsibleSection>)
    expect(html()).toContain('таблиця')
    rememberCollapsed('t', true)
    expect(sectionCollapsed('t')).toBe(true)
    expect(html()).not.toContain('таблиця')
    expect(html()).toContain('3 дн.')
    expect(html()).toContain('aria-expanded="false"')
    rememberCollapsed('t', false)
    expect(sectionCollapsed('t')).toBe(false)
  })

  it('Excel: one sheet per table, hryvnias as numbers; no profit column for a manager', () => {
    const report: OrderAnalyticsReport = {
      period: { from: '2026-12-01', to: '2026-12-12' },
      summary: { created: 2, created_sum: 340000, drafts: 1, drafts_sum: 10000, handed: 1, handed_sum: 50000, handed_profit: null, profit_unknown_lines: 0,
        canceled: 0, canceled_sum: 0, prepayments: 1, prepayments_sum: 20000 },
      stages: [{ stage: 'ready', orders: 1, sum: 45000 }],
      days: [{ day: '2026-12-12', created: 2, created_sum: 340000, handed: 1, handed_sum: 50000 }],
      suppliers: [{ supplier: 'Автотехнікс', lines: 1, qty: 3, buy_sum: 390600, waiting: 1 }],
      managers: [{ manager: 'Олена', orders: 2, sum: 340000, handed: 1, handed_sum: 50000, profit: null }],
      sources: [{ source: 'telegram_bot', orders: 1, sum: 5000 }],
    }
    const sheets = orderAnalyticsSheets(report)
    expect(sheets.map(sheet => sheet.name)).toEqual(['Підсумок', 'Стан зараз', 'По днях', 'Постачальники', 'Менеджери', 'Джерела'])
    expect(sheets[0].rows.map(row => row['Показник'])).not.toContain('Прибуток з виданого')
    expect(sheets[3].rows[0]).toEqual({ Постачальник: 'Автотехнікс', Позицій: 1, Кількість: 3, 'Закупка, грн': 3906, 'Ще не приїхало': 1, 'Везе, днів (середнє)': '', 'Виміряно позицій': '' })
    // 17.12.2026: строк доставки з історії станів головного ПК.
    const timed = orderAnalyticsSheets({ ...report, suppliers: [{ ...report.suppliers[0], days: 1.5, timed: 2 }] })[3].rows[0]
    expect(timed['Везе, днів (середнє)']).toBe(1.5)
    expect(timed['Виміряно позицій']).toBe(2)
    expect(Object.keys(sheets[4].rows[0])).not.toContain('Прибуток, грн')
    expect(sheets[5].rows[0]['Джерело']).toBe('Telegram')
    expect(sourceLabel('walk_in')).toBe('Магазин')
    expect(STAGE_LINKS.to_order).toBe('/supplier-order')
  })

  it('the overview is wired: tiles on top, the old warning cards are gone, the orders report is in the menu and routes', () => {
    const page = readFileSync(new URL('../../pages/DashboardPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('<AttentionTiles')
    expect(page).toContain('<CollapsibleSection id="overview-sales"')
    expect(page).not.toContain('Bottom row')
    const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain('path="/analytics/orders"')
  })
})
