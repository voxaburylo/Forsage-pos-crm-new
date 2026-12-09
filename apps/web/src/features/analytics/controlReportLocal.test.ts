import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { localControlInput, loadControlReport, previousPeriod } from './controlReportLocal'
import { activeStaffRows, type StaffProfitabilityItem } from './staffData'
import { ANALYTICS_GROUPS } from './analyticsNav'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('«Контроль» на касі (09.12.2026)', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  it('previous period is the same rule as on the server', () => {
    expect(previousPeriod('2026-12-01', '2026-12-09')).toEqual({ from: '2026-11-22', to: '2026-11-30' })
    expect(read('../../../../../server/src/services/controlReportService.ts')).toContain('return { from: iso(start - days * DAY), to: iso(start - DAY) }')
    expect(() => previousPeriod('2026-12-09', '2026-12-01')).toThrow()
  })
  it('passes Kyiv-midnight bounds of both periods to the till', () => {
    const input = localControlInput({ from: '2026-12-01', to: '2026-12-09', margin_pct: 10, stale_days: 90 })
    expect(input.current_range).toEqual({ from: '2026-11-30T22:00:00.000Z', to: '2026-12-09T21:59:59.999Z' })
    expect(input.previous_range.from).toBe('2026-11-21T22:00:00.000Z')
    expect(input).toMatchObject({ margin_pct: 10, stale_days: 90, low_days: 14 })
  })
  it('asks the main PC on the till and never the paused server', async () => {
    const controlReport = vi.fn(async () => ({ margin_pct: 10 }))
    vi.stubGlobal('window', { forsageDesktop: { runtime: 'electron', pos: { controlReport } } })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await loadControlReport({ from: '2026-12-01', to: '2026-12-09', margin_pct: 10, stale_days: 90 })
    expect(controlReport).toHaveBeenCalledOnce()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('shows each filter only where it changes the report', () => {
    const page = read('./ControlReportPage.tsx')
    expect(page).toContain("const PERIOD_TABS: readonly Tab[] = ['compare', 'staff', 'below', 'low']")
    expect(page).toContain("{tab === 'low' && <label>Низька націнка до")
    expect(page).toContain("{tab === 'stale' && <label>Без продажів")
    expect(page).toContain('<ReportSourceNote local={local} server={!local} />')
  })
})

describe('порядок в аналітиці (09.12.2026)', () => {
  it('hides staff without sales and without payroll', () => {
    const zero = { manager_id: 'z', manager_name: 'Тест', sales_revenue: 0, sales_cogs: 0, orders_revenue: 0, orders_cogs: 0, total_revenue: 0, total_cogs: 0,
      gross_profit: 0, salary_cost: 0, bonus_cost: 0, advance_cost: 0, penalty_cost: 0, total_payouts: 0, net_profit: 0 } satisfies StaffProfitabilityItem
    const paid = { ...zero, manager_id: 'p', salary_cost: 180000, net_profit: -180000 }
    const sold = { ...zero, manager_id: 's', sales_revenue: 100, total_revenue: 100, gross_profit: 100, net_profit: 100 }
    expect(activeStaffRows([zero, paid, sold]).map(row => row.manager_id)).toEqual(['p', 's'])
  })
  it('no «Нижче мінімуму» in the menu; the morning tile opens the running-out list', () => {
    expect(ANALYTICS_GROUPS.flatMap(group => group.links).map(link => link.label)).not.toContain('Нижче мінімуму')
    expect(read('../../components/MorningBrief.tsx')).toContain("navigate('/analytics/control?tab=running')")
    expect(read('./StaffAnalytics.tsx')).not.toContain('manager_id.slice(0, 8)')
  })
})
