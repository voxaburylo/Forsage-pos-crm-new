import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LanCopyStore } from '../src/lan/copyStore'
import { COPY_TABLES, exportCopyPage, type CopyPage } from '../src/lan/copyTables'

// 21.12.2026 (перевірка агентами, пункт 6): перезапис копії замовлень на ПК менеджера не дописує історію станів позицій.
describe('manager PC order copy does not grow the item status history', () => {
  let roots: string[], hub: LocalDatabase, store: LanCopyStore
  const pull = (): CopyPage[] => {
    const pages: CopyPage[] = []
    for (const spec of COPY_TABLES.filter(candidate => candidate.group === 'orders')) {
      let after = ''
      for (;;) {
        const page = exportCopyPage(hub, DEFAULT_TENANT_ID, { table: spec.table, after }, { withOrders: true })
        pages.push(page)
        if (page.next === null) break
        after = page.next
      }
    }
    return pages
  }
  beforeEach(() => {
    roots = [mkdtempSync(path.join(tmpdir(), 'forsage-copy-history-hub-')), mkdtempSync(path.join(tmpdir(), 'forsage-copy-history-pc-'))]
    hub = new LocalDatabase(roots[0])
    store = new LanCopyStore(roots[1])
    const now = new Date().toISOString()
    hub.prepare('INSERT INTO customer_orders(id,tenant_id,status,created_at,updated_at) VALUES(?,?,?,?,?)').run('o', DEFAULT_TENANT_ID, 'ordered', now, now)
    for (const id of ['i1', 'i2']) hub.prepare('INSERT INTO customer_order_items(id,tenant_id,order_id,name,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id, DEFAULT_TENANT_ID, 'o', 'Колодки ' + id, now, now)
  })
  afterEach(() => { store.close(); hub.close(); for (const root of roots) rmSync(root, { recursive: true, force: true }) })

  it('three copies in a row leave the copy history as it was', () => {
    expect(hub.prepare('SELECT count(*) n FROM order_item_status_history').get()).toEqual({ n: 2 })
    for (const at of ['2026-12-21T10:00:00.000Z', '2026-12-21T10:02:00.000Z', '2026-12-21T10:04:00.000Z']) store.replaceGroup('orders', pull(), at)
    const copy = new LocalDatabase(roots[1])
    try {
      expect(copy.prepare('SELECT count(*) n FROM customer_order_items').get()).toEqual({ n: 2 })
      expect(copy.prepare('SELECT count(*) n FROM order_item_status_history').get()).toEqual({ n: 0 })
    } finally { copy.close() }
  })
})
