import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { Sidebar } from './Sidebar'
import { isOpenRevision, subNavHidden } from './subNavVisibility'

vi.mock('@/stores/authStore', () => ({ useAuthStore: (selector?: (value: unknown) => unknown) => {
  const value = { offlineMode: false, session: { user: { app_metadata: { role: 'owner' } } } }
  return selector ? selector(value) : value
} }))
vi.mock('@/lib/auth', () => ({ signOut: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: {} }))
vi.mock('@/lib/desktopBridge', () => ({ isDesktopRuntime: () => true, desktopBridge: () => null }))

describe('the stock tab strip is not shown where it only confuses', () => {
  it('hides inside an open revision and on order picking, stays on the lists', () => {
    // Номери ревізій бувають будь-якими, зокрема з літерою «s» і словами, схожими на назви списків.
    for (const path of ['/inventory/5f0c2a1e-77aa-4c1e-9b1d-0a1b2c3d4e5f', '/inventory/session-17', '/inventory/reserves2', '/inventory/s']) {
      expect(isOpenRevision(path), path).toBe(true)
      expect(subNavHidden(path), path).toBe(true)
    }
    // 05.12.2026: «Збірка замовлень» — вкладка «Замовлень», смуга вкладок там є.
    expect(subNavHidden('/inventory/picking')).toBe(false)
    expect(isOpenRevision('/inventory/picking')).toBe(false)
    for (const path of ['/inventory', '/inventory/', '/inventory/movements', '/inventory/reserves', '/inventory/writeoffs',
      '/inventory/writeoffs/new', '/inventory/writeoffs/abc', '/internal', '/products', '/sales', '/suppliers/invoices/1']) {
      expect(subNavHidden(path), path).toBe(false)
    }
  })

  it('keeps «Інвентаризація» highlighted in the side menu on its «Для потреб магазину» tab', () => {
    const anchor = (location: string) => [...renderToStaticMarkup(<StaticRouter location={location}><Sidebar /></StaticRouter>).matchAll(/<a\b[^>]*>/g)]
      .map(match => match[0]).find(tag => tag.includes('href="/inventory"')) ?? ''
    for (const location of ['/internal', '/inventory', '/inventory/reserves', '/inventory/session-17']) {
      expect(anchor(location), location).toContain('aria-current="page"')
    }
    expect(anchor('/inventory/picking')).not.toContain('aria-current')
    expect(anchor('/products')).not.toContain('aria-current')
  })
})

describe('order pages (05.12.2026)', () => {
  it('the order form, card and add-on pages have no «Замовлення / Замовити постачальникам» tabs', async () => {
    const { subNavHidden } = await import('./subNavVisibility')
    expect(subNavHidden('/orders/new')).toBe(true)
    expect(subNavHidden('/orders/abc')).toBe(true)
    expect(subNavHidden('/orders')).toBe(false)
    expect(subNavHidden('/supplier-order')).toBe(false)
  })
})
