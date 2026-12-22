import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('../../db/supabase.js', () => ({ db: {} }))
vi.mock('../../db/pg.js', () => ({ pool: {}, runTransaction: (fn: any) => state.db.transaction((tx: any) => fn({
  query: async (sql: string, args: any[]) => {
    const result = await tx.query(sql, args)
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 }
  },
})) }))
import { applyCustomerMerged } from '../sync/customerMerge.js'
import { isSyncOperationAllowed } from '../sync/operationsCatalog.js'

// 22.12.2026 (слово власника «роби»): каса об'єднала дві картки одного клієнта — сервер повторює це у своїй копії.
const tenant = randomUUID(), other = randomUUID(), primary = randomUUID(), duplicate = randomUUID(), stranger = randomUUID()
const carKept = randomUUID(), carDropped = randomUUID(), sale = randomUUID(), order = randomUUID()
const operation = (payload: Record<string, unknown>) => ({
  operation_id: randomUUID(), tenant_id: tenant, device_id: 'till', aggregate_type: 'customer', aggregate_id: primary,
  operation_type: 'customer.merged', payload, created_at: '2026-12-22T10:00:00.000Z',
}) as any
const payload = { primary_id: primary, duplicate_id: duplicate, debt_balance: 30000, bonus_balance: 1500, deposit_balance: 7000,
  email: 'a@b.c', card_barcode: '2900000000017', moved_vehicle_ids: [carKept], dropped_vehicle_ids: [carDropped] }

beforeEach(async () => {
  state.db = new PGlite()
  await state.db.exec(`
    CREATE TABLE customers(id uuid PRIMARY KEY, tenant_id uuid, email text, card_barcode text, debt_balance bigint DEFAULT 0,
      deposit_balance bigint DEFAULT 0, bonus_balance bigint DEFAULT 0, updated_at timestamptz, deleted_at timestamptz);
    CREATE TABLE customer_cars(id uuid PRIMARY KEY, tenant_id uuid, customer_id uuid, updated_at timestamptz, deleted_at timestamptz);
    CREATE TABLE sales(id uuid PRIMARY KEY, tenant_id uuid, customer_id uuid);
    CREATE TABLE customer_orders(id uuid PRIMARY KEY, tenant_id uuid, customer_id uuid);
    CREATE TABLE bonus_transactions(id uuid PRIMARY KEY, tenant_id uuid, customer_id uuid, amount bigint);
    CREATE VIEW customer_sales AS SELECT * FROM sales;
    INSERT INTO customers(id, tenant_id, debt_balance, bonus_balance, deposit_balance, card_barcode) VALUES
      ('${primary}','${tenant}',10000,500,0,NULL), ('${duplicate}','${tenant}',20000,1000,7000,'2900000000017'),
      ('${stranger}','${other}',111,222,333,NULL);
    INSERT INTO customer_cars(id, tenant_id, customer_id) VALUES ('${carKept}','${tenant}','${duplicate}'), ('${carDropped}','${tenant}','${duplicate}');
    INSERT INTO sales VALUES ('${sale}','${tenant}','${duplicate}'), ('${randomUUID()}','${other}','${duplicate}');
    INSERT INTO customer_orders VALUES ('${order}','${tenant}','${duplicate}');
    INSERT INTO bonus_transactions VALUES ('${randomUUID()}','${tenant}','${duplicate}',1000);`)
})
afterEach(async () => state.db.close())
const one = async (sql: string, args: unknown[] = []) => (await state.db.query(sql, args)).rows[0]

describe('customer merge made on the till', () => {
  it('moves everything to the main card, copies the till balances and deletes the duplicate', async () => {
    await applyCustomerMerged(tenant, operation(payload))
    const main = await one('SELECT * FROM customers WHERE id = $1', [primary])
    expect([main.debt_balance, main.bonus_balance, main.deposit_balance].map(Number)).toEqual([30000, 1500, 7000])
    expect(main).toMatchObject({ email: 'a@b.c', card_barcode: '2900000000017', deleted_at: null })
    const gone = await one('SELECT * FROM customers WHERE id = $1', [duplicate])
    expect([gone.debt_balance, gone.bonus_balance, gone.deposit_balance].map(Number)).toEqual([0, 0, 0])
    expect(gone.card_barcode).toBeNull()
    expect(gone.deleted_at).not.toBeNull()
    expect((await one('SELECT customer_id FROM sales WHERE id = $1', [sale])).customer_id).toBe(primary)
    expect((await one('SELECT customer_id FROM customer_orders WHERE id = $1', [order])).customer_id).toBe(primary)
    expect(Number((await one('SELECT count(*) AS n FROM bonus_transactions WHERE customer_id = $1', [primary])).n)).toBe(1)
    expect(await one('SELECT customer_id, deleted_at FROM customer_cars WHERE id = $1', [carKept])).toMatchObject({ customer_id: primary, deleted_at: null })
    expect((await one('SELECT deleted_at FROM customer_cars WHERE id = $1', [carDropped])).deleted_at).not.toBeNull()
    // Чужий магазин не зачеплено.
    expect(Number((await one('SELECT count(*) AS n FROM sales WHERE tenant_id = $1 AND customer_id = $2', [other, duplicate])).n)).toBe(1)
    expect(Number((await one('SELECT debt_balance FROM customers WHERE id = $1', [stranger])).debt_balance)).toBe(111)
  })

  it('a repeated delivery changes nothing', async () => {
    await applyCustomerMerged(tenant, operation(payload))
    await state.db.query('UPDATE customers SET debt_balance = 5 WHERE id = $1', [primary])
    await applyCustomerMerged(tenant, operation(payload))
    expect(Number((await one('SELECT debt_balance FROM customers WHERE id = $1', [primary])).debt_balance)).toBe(5)
  })

  it('refuses broken data and a missing main card, changing nothing', async () => {
    await expect(applyCustomerMerged(tenant, operation({ ...payload, duplicate_id: primary }))).rejects.toThrow('Некоректні дані')
    await expect(applyCustomerMerged(tenant, operation({ ...payload, debt_balance: -1 }))).rejects.toThrow('Некоректний залишок')
    await state.db.query('UPDATE customers SET deleted_at = now() WHERE id = $1', [primary])
    await expect(applyCustomerMerged(tenant, operation(payload))).rejects.toThrow('Основної картки')
    expect((await one('SELECT deleted_at FROM customers WHERE id = $1', [duplicate])).deleted_at).toBeNull()
  })

  it('only the owner and the administrator may send it', () => {
    expect(isSyncOperationAllowed('owner', 'customer.merged')).toBe(true)
    expect(isSyncOperationAllowed('admin', 'customer.merged')).toBe(true)
    for (const role of ['manager', 'cashier', 'storekeeper'] as const) expect(isSyncOperationAllowed(role, 'customer.merged')).toBe(false)
  })
})
