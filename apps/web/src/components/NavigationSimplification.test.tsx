import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Sidebar } from './Sidebar'
import { ANALYTICS_TABS, FINANCE_TABS, SubNavTabs } from './SubNavTabs'

const state = vi.hoisted(() => ({ role: 'owner', desktop: true, offlineMode: false }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: (selector?: (value: unknown) => unknown) => {
  const value = { offlineMode: state.offlineMode, session: { user: { app_metadata: { role: state.role } } } }
  return selector ? selector(value) : value
} }))
vi.mock('@/lib/auth', () => ({ signOut: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/desktopBridge', () => ({ isDesktopRuntime: () => state.desktop, desktopBridge: () => null }))

const sidebar = (location: string) => renderToStaticMarkup(<StaticRouter location={location}><Sidebar /></StaticRouter>)
const tabs = (items: typeof FINANCE_TABS, location = '/sales') => renderToStaticMarkup(
  <StaticRouter location={location}><SubNavTabs tabs={items} currentRole={state.role} /></StaticRouter>,
)
const anchor = (html: string, href: string) => [...html.matchAll(/<a\b[^>]*>/g)].map(match => match[0])
  .find(tag => tag.includes(`href="${href}"`)) ?? ''

describe('one destination per navigation choice', () => {
  beforeEach(() => { state.role = 'owner'; state.desktop = true; state.offlineMode = false })
  it.each(['/suppliers/invoices', '/suppliers/invoices/new', '/suppliers/invoices/invoice-1'])('only receiving is active at %s', location => {
    const html = sidebar(location)
    expect(anchor(html, '/suppliers/invoices')).toContain('aria-current="page"')
    expect(anchor(html, '/suppliers/invoices')).toContain('bg-yellow-50')
    expect(anchor(html, '/suppliers')).not.toContain('aria-current')
    expect(anchor(html, '/suppliers')).not.toContain('bg-yellow-50')
  })
  it('places debtors between customers and orders, with only the current choice active', () => {
    const href = '/customers?has_debt=true'
    const html = sidebar(href)
    expect(anchor(html, href)).toContain('aria-current="page"')
    expect(anchor(html, '/customers')).not.toContain('aria-current')
    expect(anchor(html, '/orders')).not.toContain('aria-current')
    expect(html.indexOf('href="/customers"')).toBeLessThan(html.indexOf(`href="${href}"`))
    expect(html.indexOf(`href="${href}"`)).toBeLessThan(html.indexOf('href="/orders"'))
    const customers = sidebar('/customers')
    expect(anchor(customers, '/customers')).toContain('aria-current="page"')
    expect(anchor(customers, href)).not.toContain('aria-current')
    const card = sidebar('/customers/customer-1')
    expect(anchor(card, '/customers')).toContain('aria-current="page"')
    expect(anchor(card, href)).not.toContain('aria-current')
  })
  it.each(['owner', 'admin', 'manager', 'cashier'])('shows debtors to %s in the web and on the till', role => {
    state.role = role
    expect(anchor(sidebar('/customers'), '/customers?has_debt=true')).not.toBe('')
    state.desktop = false
    expect(anchor(sidebar('/customers'), '/customers?has_debt=true')).not.toBe('')
  })
  it('does not expose the debtor section to a warehouse-only role', () => {
    state.role = 'storekeeper'
    expect(anchor(sidebar('/customers'), '/customers?has_debt=true')).toBe('')
  })
  it('keeps supplier details within suppliers, not receiving', () => {
    const html = sidebar('/suppliers/supplier-1')
    expect(anchor(html, '/suppliers')).toContain('aria-current="page"')
    expect(anchor(html, '/suppliers/invoices')).not.toContain('aria-current')
  })
  it.each(['/supplier-order', '/suppliers/pos', '/auto-purchase'])('keeps only suppliers selected at %s', location => {
    const html = sidebar(location)
    expect(anchor(html, '/suppliers')).toContain('aria-current="page"')
    expect(anchor(html, '/orders')).not.toContain('aria-current')
    expect(anchor(html, '/supplier-order')).toBe('')
    expect(anchor(html, '/suppliers/pos')).toBe('')
  })
  it.each(['cashier', 'storekeeper'])('retains a separate warehouse queue for %s', role => {
    state.role = role
    for (const path of ['/inventory/picking', '/inventory/picking/']) {
      const html = sidebar(path)
      expect(anchor(html, '/inventory/picking')).toContain('aria-current="page"')
      expect(anchor(html, '/orders')).not.toContain('aria-current')
      expect(anchor(html, '/inventory')).not.toContain('aria-current')
    }
  })
  it('shows a single destination for the order manager', () => {
    state.role = 'manager'
    const html = sidebar('/orders/abc')
    expect(anchor(html, '/orders')).toContain('aria-current="page"')
    expect(anchor(html, '/inventory/picking')).toBe('')
    expect(anchor(html, '/suppliers')).not.toContain('aria-current')
  })
  it('offers analytics as a direct link without an identically named expander', () => {
    const html = sidebar('/products')
    expect(anchor(html, '/analytics')).toContain('href="/analytics"')
    expect(html.match(/Аналітика/g)).toHaveLength(1)
  })
  // 27.11.2026, рішення власника «повна версія»: повернення й рух коштів у вебі відкриті — через головний ПК.
  it('shows the finance tabs in the web too: they work through the main PC', () => {
    state.desktop = false
    const html = tabs(FINANCE_TABS)
    expect(html).toContain('href="/returns"')
    expect(html).toContain('href="/cashflow"')
  })
  it('keeps all three local financial destinations with a precise journal label', () => {
    const html = tabs(FINANCE_TABS)
    expect(html).toContain('Журнал чеків')
    expect(html).toContain('href="/returns"')
    expect(html).toContain('href="/cashflow"')
  })
  it('retains manager report access without exposing payroll', () => {
    state.role = 'manager'; state.desktop = false
    const html = tabs(ANALYTICS_TABS, '/analytics/sales')
    expect(html).toContain('href="/analytics/statistics"')
    expect(html).toContain('Звіти про продажі')
    expect(html).not.toContain('/analytics/payroll')
  })
  // 03.12.2026 (власник): касиру «Бачить звіти» ввімкнено, доки власник не вимкне — тепер у нього дві вкладки.
  it('shows the cashier statistics and sales reports, never payroll', () => {
    state.role = 'cashier'
    const html = tabs(ANALYTICS_TABS, '/analytics/sales')
    expect(html).toContain('href="/analytics/statistics"')
    expect(html).toContain('Звіти про продажі')
    expect(html).not.toContain('/analytics/payroll')
  })
})
