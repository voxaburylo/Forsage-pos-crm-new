import { beforeEach, describe, expect, it, vi } from 'vitest'

const pgMock = vi.hoisted(() => ({ runTransaction: vi.fn() }))

vi.mock('../../db/pg.js', () => ({ runTransaction: pgMock.runTransaction }))

import { markOrderItemsArrived } from '../orderBulkArrivalService.js'

type Row = { id: string; order_id: string; product_id: string | null }
function installTransaction(rows: Row[], arrived: Row[] = rows) {
  let updated = false
  let parentTouched = false
  const query = vi.fn(async (sqlValue: string) => {
    const sql = String(sqlValue).replace(/\s+/g, ' ').trim()
    if (sql.startsWith('SELECT i.id')) return { rowCount: rows.length, rows }
    if (sql.startsWith('UPDATE customer_order_items')) {
      updated = true
      return { rowCount: arrived.length, rows: arrived }
    }
    if (sql.startsWith('UPDATE customer_orders')) {
      parentTouched = true
      return { rowCount: new Set(rows.map((row) => row.order_id)).size, rows: [] }
    }
    throw new Error(`Unexpected SQL: ${sql}`)
  })
  pgMock.runTransaction.mockImplementation(async (callback: (client: { query: typeof query }) => unknown) =>
    callback({ query }),
  )
  return { query, wasUpdated: () => updated, wasParentTouched: () => parentTouched }
}

describe('markOrderItemsArrived tenant isolation', () => {
  beforeEach(() => vi.clearAllMocks())

  it('updates all positions only after tenant ownership was verified', async () => {
    const rows = [
      { id: '11111111-1111-4111-8111-111111111111', order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', product_id: null },
      { id: '22222222-2222-4222-8222-222222222222', order_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', product_id: null },
    ]
    const transaction = installTransaction(rows)

    await expect(markOrderItemsArrived({
      tenant_id: '33333333-3333-4333-8333-333333333333',
      item_ids: rows.map((row) => row.id),
    })).resolves.toEqual(rows)
    expect(transaction.wasUpdated()).toBe(true)
    expect(transaction.wasParentTouched()).toBe(true)
  })

  // 11.12.2026: масове «Приїхало» дивиться на стан позиції — видане, скасоване й закрите замовлення пропускає.
  it('only waiting or ordered lines of open orders arrive; the rest are skipped without an error', async () => {
    const rows = [
      { id: '11111111-1111-4111-8111-111111111111', order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', product_id: null },
      { id: '22222222-2222-4222-8222-222222222222', order_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', product_id: null },
    ]
    const transaction = installTransaction(rows, [rows[0]])
    await expect(markOrderItemsArrived({ tenant_id: '33333333-3333-4333-8333-333333333333', item_ids: rows.map((row) => row.id) }))
      .resolves.toEqual([rows[0]])
    const update = transaction.query.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' ')).find((sql) => sql.includes('UPDATE customer_order_items'))
    expect(update).toContain("i.item_status IN ('pending', 'ordered')")
    expect(update).toContain("o.status NOT IN ('completed', 'canceled', 'archived')")
    expect(transaction.wasParentTouched()).toBe(true)
  })

  it('nothing to accept: empty result and no order is touched', async () => {
    const rows = [{ id: '11111111-1111-4111-8111-111111111111', order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', product_id: null }]
    const transaction = installTransaction(rows, [])
    await expect(markOrderItemsArrived({ tenant_id: '33333333-3333-4333-8333-333333333333', item_ids: [rows[0].id] })).resolves.toEqual([])
    expect(transaction.wasParentTouched()).toBe(false)
  })

  it('rejects a mixed-tenant or missing id before the update', async () => {
    const transaction = installTransaction([
      { id: '11111111-1111-4111-8111-111111111111', order_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', product_id: null },
    ])

    await expect(markOrderItemsArrived({
      tenant_id: '33333333-3333-4333-8333-333333333333',
      item_ids: [
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
      ],
    })).rejects.toMatchObject({ code: 'ORDER_ITEMS_NOT_FOUND', status: 404 })
    expect(transaction.wasUpdated()).toBe(false)
  })
})
