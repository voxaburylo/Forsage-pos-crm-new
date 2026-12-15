import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Layout } from './Layout'

const state = vi.hoisted(() => ({ role: 'owner', desktop: true, offline: false, orders: false }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: (selector?: (value: unknown) => unknown) => {
  const value = { offlineMode: state.offline, session: { user: { app_metadata: { role: state.role } } } }
  return selector ? selector(value) : value
} }))
vi.mock('@/lib/staffRights', () => ({ useStaffRights: () => ({ orders: state.orders }) }))
vi.mock('@/lib/desktopBridge', () => ({ isDesktopRuntime: () => state.desktop, desktopBridge: () => null }))
vi.mock('@/hooks/useViewScroll', () => ({ useViewScroll: () => null }))
vi.mock('./Sidebar', () => ({ Sidebar: () => null }))
vi.mock('./DataFreshness', () => ({ DataFreshness: () => null }))

const at = (path: string) => renderToStaticMarkup(<StaticRouter location={path}><Layout>Зміст</Layout></StaticRouter>)
beforeEach(() => { state.role = 'owner'; state.desktop = true; state.offline = false; state.orders = false })

describe('navigation around client orders', () => {
  it.each([true, false])('omits top tabs on the list, client order cards and warehouse queue (desktop %j)', desktop => {
    state.desktop = desktop
    for (const path of ['/orders', '/orders?tab=ready', '/orders/new', '/orders/123', '/orders/123/edit', '/orders/123/add', '/inventory/picking']) {
      expect(at(path), path).not.toContain('data-sub-nav-tabs')
    }
    // The full list renders its own header outside Layout.
    const list = readFileSync(new URL('../features/orders/OrdersPage.tsx', import.meta.url), 'utf8')
    expect(list).not.toContain('<SubNavTabs')
  })
  it('reuses the supplier orders menu for both legacy routes', () => {
    for (const path of ['/suppliers', '/supplier-order', '/suppliers/pos']) {
      const html = at(path)
      expect(html.match(/<select /g)).toHaveLength(1)
      expect(html).toContain('value="/supplier-order"')
      expect(html).toContain('value="/suppliers/pos"')
      if (path !== '/suppliers') expect(html).toContain(`value="${path}" selected=""`)
      expect(html).not.toContain('href="/orders"')
      expect(html).not.toContain('href="/inventory/picking"')
    }
  })
  it.each(['web', 'offline'])('links directly to the only available action in %s', mode => {
    state.desktop = mode !== 'web'
    state.offline = mode === 'offline'
    const html = at('/suppliers')
    expect(html).toContain('href="/supplier-order"')
    expect(html).not.toContain('/suppliers/pos')
    expect(html).not.toContain('<select')
  })
  it.each(['cashier', 'storekeeper'])('honours the orders permission of %s', role => {
    state.role = role
    expect(at('/suppliers')).not.toContain('/supplier-order')
    expect(at('/suppliers')).not.toContain('/suppliers/pos')
    state.orders = true
    expect(at('/suppliers')).toContain('/supplier-order')
    expect(at('/suppliers')).toContain('/suppliers/pos')
  })
})

describe('section tabs do not climb over the page header', () => {
  it('the strip itself carries no negative margins', () => {
    const html = at('/suppliers')
    const strip = html.match(/<div class="([^"]*)" data-sub-nav-tabs/)?.[1] ?? ''
    expect(strip).toContain('border-b')
    expect(strip.split(' ').filter(cls => /(^|:)-m[trblxy]?-/.test(cls))).toEqual([])
    expect(strip).not.toContain('mb-4')
  })

  it('inside the page work area the strip still reaches the edges and the header', () => {
    const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
    expect(css).toContain('.app-main > [data-sub-nav-tabs] { margin: -1rem -1rem 1rem; }')
    expect(css).toContain('.app-main > [data-sub-nav-tabs] { margin: -1.5rem -1.5rem 1rem; }')
  })
})
