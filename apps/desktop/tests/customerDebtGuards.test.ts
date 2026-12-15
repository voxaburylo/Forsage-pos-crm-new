import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { customerHistory } from '../src/repositories/customerHistory'
import { handOverRequest } from '../src/repositories/orders/handOverRequest'

describe('customer debt at the till', () => {
  let root = ''
  let db: LocalDatabase
  let orders: LocalOrderRepository
  let pos: LocalPosRepository
  let cashierId = ''
  let managerId = ''
  let shiftId = ''
  let customerId = ''

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'forsage-credit-208-'))
    db = new LocalDatabase(root)
    orders = new LocalOrderRepository(db)
    pos = new LocalPosRepository(db)
    cashierId = randomUUID(); managerId = randomUUID(); shiftId = randomUUID(); customerId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO shifts (id, tenant_id, cashier_id, status, opening_cash, opened_at, created_at, updated_at)
      VALUES (?, ?, ?, 'open', 0, ?, ?, ?)`).run(shiftId, DEFAULT_TENANT_ID, cashierId, now, now, now)
    db.prepare(`INSERT INTO customers (id, tenant_id, phone, full_name, debt_balance, created_at, updated_at)
      VALUES (?, ?, '0670000000', 'СТО Тест', 5000, ?, ?)`).run(customerId, DEFAULT_TENANT_ID, now, now)
  })

  afterEach(() => {
    db.close()
    if (path.dirname(root) === tmpdir() && path.basename(root).startsWith('forsage-credit-208-')) rmSync(root, { recursive: true, force: true })
  })

  function product(qty = 10) {
    const id = randomUUID(), now = new Date().toISOString()
    db.prepare(`INSERT INTO products (id, tenant_id, sku, name, purchase_price, retail_price, qty_on_hand, created_at, updated_at)
      VALUES (?, ?, ?, 'Фільтр', 200, 1000, ?, ?, ?)`).run(id, DEFAULT_TENANT_ID, 'F-' + id.slice(0, 6), qty, now, now)
    return id
  }


  function scenario(prices = [30000, 40000, 50000, 80000], qty = 1, discount = 0, arrived = 3) {
    const ids = prices.map(() => randomUUID())
    const row = orders.saveOrder({ manager_id: managerId, customer_id: customerId, initial_status:'new',
      items: prices.map((price,i) => ({id:ids[i], product_id:product(), name:'Фільтр '+i, source_type:'supplier',
        sell_price:price, buy_price:200, qty, item_status:i < arrived ? 'arrived' : 'ordered'})) })
    // У нових бланках знижка вже в ціні рядків. Загальна знижка зберігається в раніше оформлених замовленнях.
    if (discount) db.prepare('UPDATE customer_orders SET discount_amount=? WHERE id=?').run(discount,row.id)
    return { id:row.id as string, ids }
  }

  const tenant=DEFAULT_TENANT_ID
  const setLimit=(limit:number)=>db.prepare("INSERT OR REPLACE INTO app_meta(key,value_json,updated_at) VALUES('shop_settings',?,?)")
    .run(JSON.stringify({default_debt_limit_kopecks:limit}),new Date().toISOString())
  const approval=(amount:number,confirmed=true)=>({customerId,amount,...pos.getCustomer(customerId).debt_terms,confirmed})
  const balance=()=>pos.getCustomer(customerId).debt_balance
  const pay=(amount:number)=>pos.payDebt({customer_id:customerId,shift_id:shiftId,user_id:cashierId,method:'cash',amount,operation_id:randomUUID()})
  const history=(options={})=>customerHistory(db,tenant,customerId,'debt',options).data as any[]
  it('requires approval for credit on complete pickup, compares the precise amount and rejects changed debt',()=>{
    setLimit(50000)
    const a=scenario([65000])
    expect(()=>handOverRequest(orders,managerId,a.id)).toThrow(/ліміту/)
    const ok=approval(65000)
    expect(()=>handOverRequest(orders,managerId,a.id,undefined,{...ok,amount:64000})).toThrow(/змінилися/)
    pay(1000)
    expect(()=>handOverRequest(orders,managerId,a.id,undefined,ok)).toThrow(/змінилися/)
    expect(orders.getOrder(a.id).sale_id).toBeNull()
    const fresh=approval(65000)
    const sale=handOverRequest(orders,managerId,a.id,undefined,fresh)
    expect(handOverRequest(orders,managerId,a.id,undefined,fresh).data.sale_id).toBe(sale.data.sale_id)
    expect(balance()).toBe(69000)
  })
  it('rolls back a manager split when approval is missing or stale and preserves waiting goods',()=>{
    setLimit(20000)
    const a=scenario([35000,15000],1,0,1)
    const take=[a.ids[0]]
    expect(()=>handOverRequest(orders,managerId,a.id,take)).toThrow(/ліміту/)
    expect(()=>handOverRequest(orders,managerId,a.id,take,approval(0))).toThrow(/змінилися/)
    const prior=approval(35000)
    setLimit(19000)
    expect(()=>handOverRequest(orders,managerId,a.id,take,prior)).toThrow(/змінилися/)
    expect(db.prepare('SELECT COUNT(*) n FROM customer_orders').get()).toMatchObject({n:1})
    expect(orders.getOrder(a.id).items).toHaveLength(2)
    const r=handOverRequest(orders,managerId,a.id,take,approval(35000))
    expect(orders.getOrder(r.data.rest_order_id!).total_amount).toBe(15000)
    expect(balance()).toBe(40000)
  })
  it('validates the current limit and balance before regular sale too',()=>{
    setLimit(12000)
    const input={customer_id:customerId,shift_id:shiftId,cashier_id:cashierId,client_operation_id:randomUUID(),
      items:[{product_id:product(),qty:1,unit_price:10000}],payments:[{method:'debt' as const,amount:10000}]}
    expect(()=>pos.checkout(input)).toThrow(/ліміту/)
    expect(()=>pos.checkout({...input,debt_approval:approval(10000,false)})).toThrow(/ліміту/)
    const a=approval(10000)
    pay(2000)
    expect(()=>pos.checkout({...input,debt_approval:a})).toThrow(/змінилися/)
    const ok={...input,debt_approval:approval(10000)}
    expect(pos.checkout(ok).sale_id).toBe(pos.checkout(ok).sale_id)
    expect(balance()).toBe(13000)
  })
  it('shows only recorded movements for multiple orders, keeps unattributed payments separate and excludes other customers',()=>{
    setLimit(0)
    const a=scenario([65000]), b=scenario([35000])
    const first=handOverRequest(orders,managerId,a.id).data
    handOverRequest(orders,managerId,b.id)
    pay(20000)
    const line=pos.getSaleForReturn(first.sale_id).items[0]
    pos.createReturn({client_operation_id:randomUUID(),sale_id:first.sale_id,approved_by:cashierId,shift_id:shiftId,
      refund_method:'debt_reduction',stock_action:'return_to_stock',items:[{sale_item_id:line.id,product_id:line.product_id,quantity:1}]})
    const rows=history()
    expect(rows).toHaveLength(4)
    expect(rows.find(r=>r.event==='payment')).toMatchObject({amount:-20000,balance_after:85000,sale_id:null,order_number:null})
    expect(rows.find(r=>r.event==='return')).toMatchObject({amount:-65000,sale_id:first.sale_id,order_number:orders.getOrder(a.id).order_number})
    expect(rows.reduce((sum,r)=>sum+r.amount,5000)).toBe(balance())
    expect([...history({limit:2}),...history({limit:2,offset:2})]).toEqual(rows)
    expect(history({to:'2020-01-01T00:00:00.000Z'})).toEqual([])
    expect(customerHistory(db,tenant,randomUUID(),'debt').data).toEqual([])
    expect(customerHistory(db,randomUUID(),customerId,'debt').data).toEqual([])
  })
  it('does not count the cash portion of a return as debt reduction',()=>{
    db.prepare('UPDATE customers SET debt_balance=0 WHERE id=?').run(customerId)
    const a=scenario([65000])
    orders.addPayment(a.id,{user_id:cashierId,shift_id:shiftId,amount:30000,method:'cash'})
    const sale=handOverRequest(orders,managerId,a.id).data
    const line=pos.getSaleForReturn(sale.sale_id).items[0]
    pos.createReturn({client_operation_id:randomUUID(),sale_id:sale.sale_id,approved_by:cashierId,shift_id:shiftId,
      refund_method:'debt_reduction',stock_action:'return_to_stock',cash_remainder:30000,
      items:[{sale_item_id:line.id,product_id:line.product_id,quantity:1}]})
    expect(history().find(r=>r.event==='return').amount).toBe(-35000)
    expect(balance()).toBe(0)
  })
})
