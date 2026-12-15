import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { SubNavTabs } from './SubNavTabs'

vi.mock('@/stores/authStore', () => ({ useAuthStore: (selector?: (value: unknown) => unknown) => {
  const value = { offlineMode: false, session: { user: { app_metadata: { role: 'owner' } } } }
  return selector ? selector(value) : value
} }))
vi.mock('@/lib/staffRights', () => ({ useStaffRights: () => ({}) }))
vi.mock('@/lib/desktopBridge', () => ({ isDesktopRuntime: () => true, desktopBridge: () => null }))
vi.mock('@/lib/navigationAccess', () => ({ navigationAllowed: () => true }))

// 07.12.2026 (фото власника з ПК менеджера: «верхні кнопки обрізані»): у «Замовленнях» смуга вкладок стоїть одразу під
// власною шапкою сторінки. Від'ємні відступи (-mt-6), розраховані на робочу область з p-6, насували її на шапку, і низ
// кнопок «Фото VIN / техпаспорта» та «Нове замовлення» ховався під вкладками.
describe('section tabs do not climb over the page header', () => {
  const tabs = [
    { label: 'Замовлення', to: '/orders' },
    { label: 'Збірка замовлень', to: '/inventory/picking' },
    { label: 'Замовити постачальникам', to: '/orders/suppliers' },
  ]

  it('keeps picking inside orders without hiding the dedicated warehouse route', () => {
    const at = (path:string) => renderToStaticMarkup(<StaticRouter location={path}><SubNavTabs tabs={tabs} currentRole="owner" /></StaticRouter>)
    expect(at('/orders')).not.toContain('Збірка замовлень')
    expect(at('/orders')).toContain('Замовити постачальникам')
    expect(at('/inventory/picking')).toContain('Збірка замовлень')
  })

  it('the strip itself carries no negative margins', () => {
    const html = renderToStaticMarkup(<StaticRouter location="/orders"><SubNavTabs tabs={tabs} currentRole="owner" /></StaticRouter>)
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
