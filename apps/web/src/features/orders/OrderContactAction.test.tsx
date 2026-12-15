import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { canRecordOrderContact, contactOutcomeLabel, OrderContactAction } from './OrderContactAction'

const render = (status: string, lan_sync?: unknown, disabled = false) =>
  renderToStaticMarkup(<OrderContactAction order={{ status, lan_sync }} disabled={disabled} onChange={() => {}} />)

describe('order arrival contact outcome', () => {
  it.each(['arrived', 'ready', 'called', 'no_answer'])('offers both results in %s', status => {
    const html = render(status)
    expect(html).toContain('Результат дзвінка клієнту про прибуття')
    expect(html).toContain('value="called"')
    expect(html).toContain('value="no_answer"')
    expect(html).toContain('Дозвін')
    expect(html).toContain('Недозвін')
  })

  it('shows the persisted result and permits a retry after a missed call', () => {
    expect(render('called')).toMatch(/<option value="called" selected="">Дозвін/)
    expect(render('no_answer')).toMatch(/<option value="no_answer" selected="">Недозвін/)
    expect(contactOutcomeLabel('called')).toContain('повідомлено')
    expect(contactOutcomeLabel('no_answer')).toContain('передзвонити')
  })

  it.each(['lead', 'quoted', 'new', 'in_progress', 'ordered', 'completed', 'canceled', 'archived'])('does not change %s', status => {
    expect(canRecordOrderContact({ status })).toBe(false)
    expect(render(status)).toBe('')
  })

  it('hides pending LAN orders and disables the control during a write', () => {
    expect(render('ready', { state: 'pending' })).toBe('')
    expect(render('ready', undefined, true)).toMatch(/<select[^>]*disabled=""/)
  })
})
