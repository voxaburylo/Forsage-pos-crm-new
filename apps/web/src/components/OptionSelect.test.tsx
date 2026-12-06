import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OptionSelect, optionText } from './OptionSelect'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// 05.12.2026, власник: «всі місця, де потрібно робити вибір, — випадаючим меню».
describe('choice lists instead of button rows', () => {
  it('shows the count next to the name only when there is one', () => {
    expect(optionText({ label: 'До видачі', count: 3 })).toBe('До видачі (3)')
    expect(optionText({ label: 'Чернетки', count: 0 })).toBe('Чернетки')
    const html = renderToStaticMarkup(<OptionSelect value="b" label="Що показати" data-test-select
      onChange={() => undefined} options={[{ id: 'a', label: 'Перше' }, { id: 'b', label: 'Друге', count: 2 }]} />)
    expect(html).toContain('aria-label="Що показати"')
    expect(html).toContain('data-test-select')
    expect(html).toContain('>Друге (2)</option>')
  })

  it('the approved screens use the list', () => {
    for (const file of ['../features/orders/OrderStatusTabs.tsx', '../features/orders/OrdersPage.tsx', '../pages/DashboardPage.tsx',
      '../features/suppliers/SupplierPOsPage.tsx', '../features/site/SiteSimpleTabs.tsx', '../features/settings/LanSettingsCard.tsx',
      '../features/analytics/ControlReportPage.tsx']) expect(read(file), file).toContain('<OptionSelect ')
    // 06.12.2026, власник (скрин з iPhone): у «Сайті» випадний список сторінок прибрано — кнопки розділів і на телефоні.
    expect(read('../features/site/SitePage.tsx')).not.toContain('<OptionSelect ')
    expect(read('../features/site/SitePage.tsx')).toContain('<div className="space-y-1" data-site-nav>')
    // На ПК «Контроль» лишається вкладками; список — лише на телефоні.
    expect(read('../features/analytics/ControlReportPage.tsx')).toContain('mb-3 sm:hidden')
    expect(read('./AnalyticsNav.tsx')).toContain('py-2 sm:hidden')
    expect(read('./AnalyticsNav.tsx')).toContain('py-2 max-sm:hidden')
  })
})
