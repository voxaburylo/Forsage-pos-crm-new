import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { LAN_ROUTE_HINT, LAN_ROUTE_NOTE, LanRouteNote } from './LanRouteNote'

// 04.12.2026: ПК менеджера не знайшов головний ПК у своїй мережі й працює через інтернет — людина має це бачити.
it('shows «через інтернет» only while the manager PC works through the internet', () => {
  expect(renderToStaticMarkup(<LanRouteNote viaInternet={false} />)).toBe('')
  expect(renderToStaticMarkup(<LanRouteNote viaInternet={undefined} />)).toBe('')
  const html = renderToStaticMarkup(<LanRouteNote viaInternet />)
  expect(html).toContain(LAN_ROUTE_NOTE)
  expect(html).toContain('data-lan-route="internet"')
  // Підказка каже, що зробити, і чесно — що оновлення цим шляхом не приходить.
  expect(LAN_ROUTE_HINT).toContain('нова версія програми так не приходить')
  expect(LAN_ROUTE_HINT).toContain('до тієї самої мережі, що й каса')
})

it('the build badge reads the route from the main process once a minute, only for the manager PC', () => {
  const badge = readFileSync(new URL('./BuildBadge.tsx', import.meta.url), 'utf8')
  expect(badge).toContain("setViaInternet(info.lan?.mode === 'client' && info.lan.viaInternet === true)")
  expect(badge).toContain('<LanRouteNote viaInternet={viaInternet} />')
  expect(badge).toContain('60_000')
})
