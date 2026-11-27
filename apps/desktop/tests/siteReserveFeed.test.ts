import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { SITE_RESERVE_FULL_MS, SiteReserveFeed, readReserveTotals } from '../src/link/siteReserveFeed'
import { TillDeviceLink, type TillDeviceLinkDeps } from '../src/link/tillDeviceLink'

// 27.11.2026: бронь каси — на сайт (products.reserved.set): зміни одразу, повний список раз на 5 хв. Дані з літерою «s».
const A = '11111111-2222-4333-8444-00000000000a', B = '11111111-2222-4333-8444-00000000000b'

describe('site reserve feed', () => {
  it('sums active reserves per product; released, deleted and expired ones do not count', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'forsage-site-reserve-'))
    const db = new LocalDatabase(root)
    try {
      const product = db.prepare(`INSERT INTO products (id, tenant_id, sku, name, qty_on_hand, created_at, updated_at) VALUES (?, ?, ?, ?, 5, '2026-11-27', '2026-11-27')`)
      product.run(A, DEFAULT_TENANT_ID, 'SKU-A', 'Фільтр s')
      product.run(B, DEFAULT_TENANT_ID, 'SKU-B', 'Свічка s')
      const insert = db.prepare(`INSERT INTO stock_reserves (id, tenant_id, product_id, qty, expires_at, released_at, deleted_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, '2026-11-27', '2026-11-27')`)
      insert.run('r1 s', DEFAULT_TENANT_ID, A, 2, null, null, null)
      insert.run('r2 s', DEFAULT_TENANT_ID, A, 1.5, null, null, null)
      insert.run('r3 s', DEFAULT_TENANT_ID, B, 4, null, '2026-11-27T10:00:00Z', null)
      insert.run('r4 s', DEFAULT_TENANT_ID, B, 4, null, null, '2026-11-27T10:00:00Z')
      insert.run('r5 s', DEFAULT_TENANT_ID, B, 4, '2020-01-01T00:00:00Z', null, null)
      expect([...readReserveTotals(db)]).toEqual([[A, 3.5]])
    } finally {
      db.close()
      if (path.basename(root).startsWith('forsage-site-reserve-')) rmSync(root, { recursive: true, force: true })
    }
  })

  it('first the full list, then only changes (a released reserve goes as 0), the full list again after 5 minutes', () => {
    let totals = new Map([[A, 2]]), now = 0
    const feed = new SiteReserveFeed(() => totals, () => now)
    const first = feed.next()!
    expect(first).toEqual({ mode: 'full', items: [{ program_product_id: A, qty: 2 }] })
    // Не підтверджено — наступного разу знову повний список.
    expect(feed.next()!.mode).toBe('full')
    feed.accepted(feed.next()!)
    expect(feed.next()).toBeNull()
    totals = new Map([[B, 1]])
    const change = feed.next()!
    expect(change).toEqual({ mode: 'changes', items: [{ program_product_id: B, qty: 1 }, { program_product_id: A, qty: 0 }] })
    feed.accepted(change)
    expect(feed.next()).toBeNull()
    now += SITE_RESERVE_FULL_MS
    expect(feed.next()).toEqual({ mode: 'full', items: [{ program_product_id: B, qty: 1 }] })
  })

  it('goes with the till beat and is remembered only when the server says the site took it', async () => {
    const bodies: any[] = []
    let answer = 'retry'
    const feed = new SiteReserveFeed(() => new Map([[A, 1]]))
    const deps: TillDeviceLinkDeps = {
      fetch: async (url, init) => {
        if (!url.endsWith('/beat')) return { ok: true, status: 200, json: async () => ({ data: [] }) }
        bodies.push(JSON.parse(init.body))
        return { ok: true, status: 200, json: async () => ({ data: { site_reserves: answer } }) }
      },
      apiUrl: () => 'https://server.example', deviceId: () => '00000000-0000-4000-8000-000000000004',
      readKey: () => ({ token: 'k'.repeat(43), tenant_id: 't' }), writeKey: () => undefined,
      execute: async () => null, canRun: () => true, siteReserves: feed,
      setTimer: () => 1, clearTimer: () => undefined, sleep: async () => undefined,
    }
    const link = new TillDeviceLink(deps)
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
    link.start(); await settle()
    expect(bodies[0].site_reserves).toEqual({ mode: 'full', items: [{ program_product_id: A, qty: 1 }] })
    await link.wake()
    expect(bodies[1].site_reserves?.mode).toBe('full')
    answer = 'ok'
    await link.wake()
    await link.wake()
    expect(bodies.map(body => body.site_reserves?.mode ?? null)).toEqual(['full', 'full', 'full', null])
    link.stop()
  })
})
