import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../db/pg.js', () => ({ pool: { query: async () => ({ rows: [], rowCount: 0 }) } }))
import { AppError } from '../../middleware/errorHandler.js'
import { SITE_ACTIONS } from '../siteGatewayService.js'
import { forwardSiteReserves, reserveCalls, resetSiteReserveThrottle } from '../siteReserves.js'

// 27.11.2026: бронь каси — на сайт (products.reserved.set; до 1000 позицій за виклик; повний список не частіше разу на хвилину).
const id = (n: number) => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`

beforeEach(() => resetSiteReserveThrottle())

describe('site reserves', () => {
  it('is an allowed site action', () => {
    expect(SITE_ACTIONS['products.reserved.set']).toBe(true)
  })

  it('splits by 1000; the full list replaces everything with its first part only', () => {
    const items = Array.from({ length: 2001 }, (_, n) => ({ program_product_id: id(n), qty: 1 }))
    const calls = reserveCalls({ mode: 'full', items })
    expect(calls.map(call => [call.replace_all, call.items.length])).toEqual([[true, 1000], [false, 1000], [false, 1]])
    expect(reserveCalls({ mode: 'changes', items: items.slice(0, 3) }).map(call => call.replace_all)).toEqual([false])
    // Порожній повний список — знімає всі броні на сайті.
    expect(reserveCalls({ mode: 'full', items: [] })).toEqual([{ replace_all: true, items: [] }])
  })

  it('forwards changes at once and the full list at most once a minute', async () => {
    const sent: Array<Record<string, unknown>> = []
    const gateway = async (_action: string, params: Record<string, unknown>) => { sent.push(params) }
    let now = 1_000_000
    const deps = { gateway, now: () => now }
    expect(await forwardSiteReserves('t', { mode: 'full', items: [{ program_product_id: id(1), qty: 2.5 }] }, deps)).toBe('ok')
    expect(await forwardSiteReserves('t', { mode: 'full', items: [] }, deps)).toBe('retry')
    expect(await forwardSiteReserves('t', { mode: 'changes', items: [{ program_product_id: id(1), qty: 0 }] }, deps)).toBe('ok')
    now += 61_000
    expect(await forwardSiteReserves('t', { mode: 'full', items: [] }, deps)).toBe('ok')
    expect(sent).toEqual([
      { replace_all: true, items: [{ program_product_id: id(1), qty: 2.5 }] },
      { replace_all: false, items: [{ program_product_id: id(1), qty: 0 }] },
      { replace_all: true, items: [] },
    ])
  })

  it('never breaks the till beat: bad input, site not set up, site down', async () => {
    expect(await forwardSiteReserves('t', { mode: 'full', items: [{ program_product_id: 's', qty: 1 }] })).toBe('skipped')
    expect(await forwardSiteReserves('t', { mode: 'changes', items: [{ program_product_id: id(1), qty: 1 }] },
      { gateway: async () => { throw new AppError('SITE_GATEWAY_NOT_CONFIGURED', 'немає ключа s', 503) } })).toBe('skipped')
    expect(await forwardSiteReserves('t', { mode: 'changes', items: [{ program_product_id: id(1), qty: 1 }] },
      { gateway: async () => { throw new Error('site s down') } })).toBe('retry')
  })
})
