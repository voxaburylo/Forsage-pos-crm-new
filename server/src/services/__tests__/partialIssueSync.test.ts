import { describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LocalDatabase } from '../../../../apps/desktop/src/db/localDatabase'
import { LocalOrderRepository } from '../../../../apps/desktop/src/repositories/orderRepository'
import { DEFAULT_TENANT_ID } from '../../../../apps/desktop/src/db/localTypes'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('../../db/supabase.js', () => ({ db: {} }))
vi.mock('../../db/pg.js', () => ({ pool: {}, runTransaction: (fn: any) => state.db.transaction((tx: any) => fn({
  query: async (sql: string, args: any[]) => {
    const result = await tx.query(sql, args)
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 }
  },
})) }))
import { applyOrderCompleted, applyOrderUpsert } from '../sync/orderHandlers.js'

describe('partial checkout SQLite to PostgreSQL', () => {
  it.each([false, true])('retains the discount and replays once, surplus=%s', async (surplus) => {
    const tenant = DEFAULT_TENANT_ID, customer=randomUUID(), product=randomUUID(), shift=randomUUID(), cashier=randomUUID()
    const root=mkdtempSync(path.join(tmpdir(),'forsage-partial-sync-'))
    const local=new LocalDatabase(root)
    const orders=new LocalOrderRepository(local)
    const pg=state.db=new PGlite()
    try {
      const now=new Date().toISOString()
      local.prepare("INSERT INTO customers(id,tenant_id,full_name,phone,created_at,updated_at) VALUES(?,?,'СТО','0670000000',?,?)").run(customer,tenant,now,now)
      local.prepare("INSERT INTO products(id,tenant_id,name,sku,qty_on_hand,purchase_price,retail_price,created_at,updated_at) VALUES(?,?,'Фільтр','QA',10,500,25000,?,?)").run(product,tenant,now,now)
      local.prepare("INSERT INTO shifts(id,tenant_id,cashier_id,status,opening_cash,opened_at,created_at,updated_at) VALUES(?,?,?,'open',0,?,?,?)").run(shift,tenant,cashier,now,now,now)
      const initial=orders.saveOrder({customer_id:customer,manager_id:cashier,initial_status:'new',items:[
        {id:randomUUID(),product_id:product,name:'Фільтр',source_type:'supplier',item_status:'arrived',qty:4,sell_price:25000,buy_price:500},
      ]})
      local.prepare('UPDATE customer_orders SET discount_amount=1001 WHERE id=?').run(initial.id)
      if (surplus) orders.addPayment(initial.id,{amount:60000,method:'card',shift_id:shift,user_id:cashier})
      const paid=surplus ? 60000 : 20000
      const request={updated_at:orders.getOrder(initial.id).updated_at,shift_id:shift,lines:[{id:initial.items[0].id,qty:2}]}
      const {plan}=orders.partialIssue(initial.id,cashier,{...request,action:'preview'})
      const {receipt}=orders.partialIssue(initial.id,cashier,{...request,action:'issue',operation_id:randomUUID(),token:plan.token,amount:surplus ? 0 : 20000,method:'card',on_debt:!surplus})
      const events=(local.prepare('SELECT * FROM sync_outbox ORDER BY rowid').all() as any[]).map(row=>({...row,payload:JSON.parse(row.payload_json)}))
      const first=events.find(e=>e.operation_type==='order.updated' && e.payload.partial_rest)
      const second=events.find(e=>e.aggregate_id===receipt!.rest_order_id)
      const last=events.find(e=>e.operation_type==='order.completed')
      await pg.exec(`
        CREATE TABLE customer_orders(id uuid PRIMARY KEY,tenant_id uuid,order_number integer,customer_id uuid,chat_id uuid,manager_id uuid,
          vehicle_info jsonb,status text,prepayment int,prepayment_method text,prepayment_is_fiscal boolean,total_amount int,total_paid int,
          discount_amount int,pickup_deadline_at timestamptz,pickup_cell text,comment text,source text,exchange_source_order_id uuid,
          created_at timestamptz,updated_at timestamptz,deleted_at timestamptz,sale_id uuid);
        CREATE TABLE customer_order_items(id uuid PRIMARY KEY,order_id uuid REFERENCES customer_orders,product_id uuid,sku text,name text,
          supplier_id uuid,source_type text,item_type text,item_status text,buy_price int,sell_price int,qty numeric,expected_date date,
          core_deposit_amount int,core_return_status text,created_at timestamptz);
        CREATE TABLE products(id uuid,tenant_id uuid,name text,sku text,qty_on_hand numeric,is_service boolean,purchase_price int,
          requires_core_return boolean,core_deposit_amount int,deleted_at timestamptz,updated_at timestamptz);
        CREATE TABLE sales(id uuid PRIMARY KEY,tenant_id uuid,sale_number text,customer_id uuid,cashier_id uuid,shift_id uuid,status text,
          subtotal int,discount int,total int,payment_method text,is_debt boolean,notes text,manager_id uuid,cash_amount int,card_amount int,
          transfer_amount int,is_fiscal boolean,completed_at timestamptz,created_at timestamptz,updated_at timestamptz,pickup_cell text,bonuses_spent int,debt_amount int);
        CREATE TABLE sale_items(id uuid PRIMARY KEY,tenant_id uuid,sale_id uuid,product_id uuid,qty numeric,unit_price int,discount int,
          total int,cost_price int,core_deposit_amount int,core_return_status text);
        CREATE TABLE customer_deposit_transactions(id uuid,tenant_id uuid,order_id uuid,amount int);
        CREATE TABLE shop_settings(tenant_id uuid,allow_negative_qty boolean);
        CREATE TABLE customers(id uuid,tenant_id uuid,debt_balance int,updated_at timestamptz);
        CREATE TABLE shifts(id uuid,tenant_id uuid);
        CREATE TABLE order_payments(tenant_id uuid,order_id uuid,method text,amount int);
        CREATE TABLE inventory_reserves(tenant_id uuid,order_id uuid,released_at timestamptz);
        CREATE TABLE order_activity_log(order_id uuid,user_id uuid,action text,details jsonb,created_at timestamptz);
      `)
      await pg.query("INSERT INTO customer_orders(id,tenant_id,status,customer_id,total_amount,discount_amount,total_paid) VALUES($1,$2,'ready',$3,100000,1001,$4)",[initial.id,tenant,customer,paid])
      await pg.query("INSERT INTO products VALUES($1,$2,'Фільтр','QA',10,false,500,false,0,NULL,NULL)",[product,tenant])
      await pg.query("INSERT INTO shifts VALUES($1,$2)",[shift,tenant])
      await pg.query("INSERT INTO customers VALUES($1,$2,0,NULL)",[customer,tenant])
      await pg.query("INSERT INTO order_payments VALUES($1,$2,'card',$3)",[tenant,initial.id,paid])
      if (surplus) await pg.query("INSERT INTO customer_deposit_transactions VALUES($1,$2,$3,$4)",[randomUUID(),tenant,initial.id,receipt!.moved_to_account])
      const altered=structuredClone(first)
      for (const other of [randomUUID(), null]) {
        await expect(applyOrderUpsert(tenant,cashier,{...first,payload:{...first.payload,customer_id:other,partial_rest:null}}))
          .rejects.toMatchObject({code:'PAID_ORDER_CUSTOMER_LOCKED'})
      }
      altered.payload.partial_rest.discount_amount++
      await expect(applyOrderUpsert(tenant,cashier,altered)).rejects.toThrow(/знижка/)
      for(const event of [first,first,second]) await applyOrderUpsert(tenant,cashier,event)
      await applyOrderCompleted(tenant,cashier,last)
      await applyOrderCompleted(tenant,cashier,last)
      expect((await pg.query('SELECT total_amount,discount_amount,total_paid FROM customer_orders ORDER BY discount_amount')).rows)
        .toEqual([{total_amount:50000,discount_amount:500,total_paid:0},{total_amount:50000,discount_amount:501,total_paid:surplus ? 49499 : 20000}])
      expect((await pg.query('SELECT total,discount,debt_amount FROM sales')).rows).toEqual([{total:49499,discount:501,debt_amount:surplus ? 0 : 29499}])
      expect((await pg.query('SELECT qty_on_hand::int AS qty FROM products')).rows).toEqual([{qty:8}])
      expect((await pg.query('SELECT debt_balance FROM customers')).rows).toEqual([{debt_balance:surplus ? 0 : 29499}])
    } finally {
      await pg.close()
      local.close()
      if(path.dirname(root)===tmpdir() && path.basename(root).startsWith('forsage-partial-sync-'))rmSync(root,{recursive:true,force:true})
    }
  })
})
