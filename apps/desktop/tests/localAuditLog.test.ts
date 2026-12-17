import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { localAuditLog } from '../src/repositories/localAuditLog'
import { isLanProxyChannel } from '../src/lan/localNetwork'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'

// 17.12.2026 (слово власника «4. так як радиш»): «Журнал дій» без інтернету — з бази головного ПК.
describe('action log from the main PC database', () => {
  let root = ''
  let db: LocalDatabase
  const tenant = DEFAULT_TENANT_ID
  const add = (action: string, entity: string, entityId: string, after: unknown, at: string, user: string | null = null) =>
    db.prepare('INSERT INTO audit_log(event_id,tenant_id,device_id,user_id,action,entity_type,entity_id,before_json,after_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), tenant, 'dev', user, action, entity, entityId, null, JSON.stringify(after), at)

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-audit-log-'))
    db = new LocalDatabase(root)
  })
  afterEach(() => {
    db.close()
    if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-audit-log-')) rmSync(root, { recursive: true, force: true })
  })

  it('lists newest first with names, filters by type and day, pages', () => {
    const staff = randomUUID()
    const ts = '2026-12-17T08:00:00.000Z'
    db.prepare('INSERT INTO staff_users(id,tenant_id,full_name,role,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(staff, tenant, 'Олексій', 'cashier', 1, ts, ts)
    const product = randomUUID()
    db.prepare('INSERT INTO products(id,tenant_id,sku,name,qty_on_hand,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(product, tenant, 'A-1', 'Антифриз VAMP', 3, ts, ts)
    add('sale.completed', 'sale', randomUUID(), { sale_number: 'L-1', total: 11500 }, '2026-12-16T10:00:00.000Z', staff)
    add('catalog_agent.update', 'product', product, { name: 'Антифриз VAMP' }, '2026-12-17T09:00:00.000Z')
    add('return.created', 'customer_return', randomUUID(), { total: 500 }, '2026-12-17T10:00:00.000Z', staff)

    const all = localAuditLog(db)
    expect(all.pagination.total).toBe(3)
    expect(all.data.map(row => row.action)).toEqual(['return.created', 'catalog_agent.update', 'sale.completed'])
    expect(all.data[1].entity_label).toBe('Антифриз VAMP')
    expect(all.data[2]).toMatchObject({ user_name: 'Олексій', entity_label: 'L-1', new_value: { sale_number: 'L-1', total: 11500 } })
    expect(all.data[1].user_name).toBe('Система')

    expect(localAuditLog(db, { entity_type: 'return' }).data.map(row => row.action)).toEqual(['return.created'])
    expect(localAuditLog(db, { date_from: '2026-12-17', date_to: '2026-12-17' }).pagination.total).toBe(2)
    expect(localAuditLog(db, { date_to: '2026-12-16' }).data.map(row => row.action)).toEqual(['sale.completed'])
    const second = localAuditLog(db, { page: 2, per_page: 2 })
    expect(second.data).toHaveLength(1)
    expect(second.pagination).toMatchObject({ page: 2, total_pages: 2 })
  })

  it('the manager PC asks the main PC for it', () => {
    expect(isLanProxyChannel('desktop:audit:list')).toBe(true)
    expect(webRpcChannelAllowed('desktop:audit:list')).toBe(true)
  })
})
