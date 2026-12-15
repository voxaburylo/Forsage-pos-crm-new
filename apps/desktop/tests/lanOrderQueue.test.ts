import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { ACCEPT_CUSTOMER, acceptCustomer } from '../src/lan/offlineCustomers'
import { COPY_EXPORT_CHANNEL } from '../src/lan/copySync'
import { exportCopyPage } from '../src/lan/copyTables'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { LanOrderQueue, LanUnavailableError, type OrderSender } from '../src/lan/orderQueue'
import { LanOrderClient } from '../src/lan/orderClient'
import type { LanSession, LocalNetworkCoordinator } from '../src/lan/localNetwork'

describe('manager order-only offline workspace', () => {
  let roots: string[], client: LocalDatabase, hub: LocalDatabase, orders: LocalOrderRepository, queue: LanOrderQueue
  let connected: boolean, loseReply: boolean, productId: string, sent: number
  let session: LanSession, send: OrderSender
  beforeEach(() => {
    roots = [mkdtempSync(path.join(tmpdir(), 'forsage-lan-orders-client-')), mkdtempSync(path.join(tmpdir(), 'forsage-lan-orders-hub-'))]
    client = new LocalDatabase(roots[0]); hub = new LocalDatabase(roots[1]); orders = new LocalOrderRepository(hub)
    session = { id: randomUUID(), tenant_id: DEFAULT_TENANT_ID, role: 'manager' }
    productId = randomUUID(); connected = false; loseReply = false; sent = 0
    const now = new Date().toISOString()
    hub.prepare('INSERT INTO products(id,tenant_id,sku,name,retail_price,purchase_price,qty_on_hand,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(productId, DEFAULT_TENANT_ID, 'TEST-1', 'Тестова деталь', 15000, 10000, 10, now, now)
    send = async (channel, args, actor) => {
      if (!connected) throw new LanUnavailableError('Тест: ПК вимкнено')
      if (channel === 'desktop:orders:list') return orders.listOrders(args[0] as any)
      if (channel === 'desktop:orders:get') return orders.getOrder(String(args[0]), actor.tenant_id)
      if (channel !== 'desktop:orders:accept-offline') throw new Error('Unexpected channel ' + channel)
      sent++
      const result = orders.acceptOfflineOrder(args[0], actor)
      if (loseReply) { loseReply = false; throw new LanUnavailableError('Тест: відповідь загубилася') }
      return result
    }
    queue = new LanOrderQueue(client, send)
  })
  afterEach(() => {
    client.close(); hub.close()
    for (const root of roots) if (root.startsWith(tmpdir()) && path.basename(root).startsWith('forsage-lan-orders-')) rmSync(root, { recursive: true, force: true })
  })
  const payload = (product?: string) => ({ operation_id: randomUUID(), comment: 'Офлайн клієнт: +380501234567',
    items: [{ name: 'Тестова деталь', qty: 2, sell_price: 15000, buy_price: 10000, product_id: product, source_type: product ? 'warehouse' : 'supplier' }] })
  // 28.11.2026: чернетка не бронює; «Оформити замовлення» нового бланка надсилає initial_status 'new' (orderFormSave.ts).
  const registered = (product?: string) => ({ ...payload(product), initial_status: 'new' })
  const count = (db: LocalDatabase, table: string) => Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as any).n)

  function manager() {
    const remote: OrderSender = async (channel, args, actor) => {
      if (!connected) throw new LanUnavailableError('offline')
      if (channel === COPY_EXPORT_CHANNEL) return exportCopyPage(hub, actor.tenant_id, args[0], { withOrders: true })
      if (channel === 'desktop:pos:get-customer') return new LocalPosRepository(hub).getCustomer(String(args[0]),actor.tenant_id)
      if (channel === ACCEPT_CUSTOMER) {
        const result = acceptCustomer(hub, new LocalPosRepository(hub), actor, args[0] as any)
        if (loseReply) { loseReply = false; throw new LanUnavailableError('lost response') }
        return result
      }
      return send(channel, args, actor)
    }
    queue = new LanOrderQueue(client, remote)
    return new LanOrderClient({ getStatus: () => ({ mode: 'client', connected, hubAddress: 'test', accessKey: 'pair' }),
      invoke: remote, testConnection: async () => ({}) } as unknown as LocalNetworkCoordinator, queue, roots[0])
  }

  it('resumes a pending customer and order only for their author after another manager works', async () => {
    const pc = manager()
    const other = { ...session, id: randomUUID() }
    try {
      const card = await pc.invoke('desktop:pos:save-customer', [{ phone: '0501112255', full_name: 'QA' }], session) as any
      const body = { ...registered(productId), customer_id: card.data.id }
      const draft = await pc.invoke('desktop:orders:save', [body], session) as any
      const scope = pc.scope()
      expect(pc.status(session)).toMatchObject({ pending: 2, pending_customers: 1 })
      expect(queue.customerRows(scope, other)).toEqual([])
      expect(queue.getSaveResult(scope, other, body.operation_id)).toBeNull()
      await expect(queue.list(scope, other, {}, true)).rejects.toThrow('Відсутність замовлень не підтверджена')
      expect(() => pc.discard(other, draft.id)).toThrow()
      await expect(pc.retry(other, draft.id)).rejects.toThrow()
      connected = true
      await pc.flush(other)
      expect(await queue.list(scope, other)).toEqual([])
      expect(count(hub, 'customers')).toBe(0)
      expect(count(hub, 'customer_orders')).toBe(0)
      await pc.invoke('desktop:orders:save', [payload()], other)
      expect(orders.listOrders().map(row => row.manager_id)).toEqual([other.id])
      expect(pc.status(other).pending).toBe(0)
      expect(queue.hasPending()).toBe(true)
      await pc.flush(session)
      await pc.flush(session)
      expect(count(hub, 'customers')).toBe(1)
      expect(orders.listOrders().map(row => row.manager_id).sort()).toEqual([other.id, session.id].sort())
      expect(queue.hasPending()).toBe(false)
    } finally { await pc.close() }
  })

  it('keeps a later confirmation visible beside a nonempty cached page before the first full copy', async () => {
    connected = true
    const first = await queue.save('hub-A', session, payload())
    expect(await queue.list('hub-A', session)).toHaveLength(1)
    const second = await queue.save('hub-A', session, payload())
    connected = false
    const rows = await queue.list('hub-A', session)
    expect(rows.map(row => row.id).sort()).toEqual([first.id, second.id].sort())
    expect(rows.every(row => row.lan_sync.history_incomplete)).toBe(true)
  })

  it('retains an isolated cached page without applying its offset twice', async () => {
    for (let n = 0; n < 4; n++) orders.saveOrder({ ...payload(), manager_id: session.id })
    connected = true
    const query = { offset: 2, limit: 2 }
    const page = await queue.list('hub-A', session, query)
    expect(page).toHaveLength(2)
    connected = false
    const rows = await queue.list('hub-A', session, query)
    expect(rows.map(row => row.id).sort()).toEqual(page.map(row => row.id).sort())
  })

  it('takes a disconnected customer and order through a lost response, payment and handover exactly once', async () => {
    const pc = manager()
    try {
      connected = true
      await pc.refresh(session)
      connected = false
      const card = await pc.invoke('desktop:pos:save-customer', [{ phone: '0501112255', full_name: 'QA',
        vehicle: { brand: 'Skoda', model: 'Octavia' } }], session) as any
      await pc.invoke('desktop:orders:save', [{ ...registered(productId), customer_id: card.data.id }], session)
      expect(count(hub, 'customer_orders')).toBe(0)
      expect(count(hub, 'stock_reserves')).toBe(0)
      connected = true
      loseReply = true
      await pc.flush(session)
      await pc.flush(session)
      await pc.flush(session)
      expect(pc.status(session).pending).toBe(0)
      expect(count(hub, 'customers')).toBe(1)
      expect(count(hub, 'customer_orders')).toBe(1)
      const confirmed = orders.listOrders()[0]
      expect(confirmed).toMatchObject({ status: 'ready', total_amount: 30000 })
      expect(confirmed.customer_id).toBeTruthy()
      const shiftId = randomUUID(), now = new Date().toISOString()
      hub.prepare("INSERT INTO shifts (id,tenant_id,cashier_id,status,opening_cash,opened_at,created_at,updated_at) VALUES(?,?,?,'open',0,?,?,?)")
        .run(shiftId, DEFAULT_TENANT_ID, session.id, now, now, now)
      const actor = { user_id: session.id, shift_id: shiftId }
      const pay = { ...actor, payment_id: randomUUID(), amount: confirmed.total_amount, method: 'cash' as const }
      orders.addPayment(confirmed.id, pay)
      orders.addPayment(confirmed.id, pay)
      const issued = orders.completeOrder(confirmed.id, actor)
      expect(orders.completeOrder(confirmed.id, actor).data.sale_id).toBe(issued.data.sale_id)
      expect(count(hub, 'order_payments')).toBe(1)
      expect(count(hub, 'sales')).toBe(1)
      expect(hub.prepare('SELECT qty_on_hand FROM products WHERE id=?').get(productId)).toEqual({ qty_on_hand: 8 })
      expect(hub.prepare('SELECT COUNT(*) AS n FROM stock_reserves WHERE released_at IS NULL').get()).toEqual({ n: 0 })
    } finally { await pc.close() }
  })

  it('keeps a copied order linked to B across offline reopen, fresh session and second save', async () => {
    const pos = new LocalPosRepository(hub)
    const a = pos.saveCustomer({ phone: '0501112244', full_name: 'First' }).data
    const b = pos.saveCustomer({ phone: '0501112255', full_name: 'Second', vehicle: { brand: 'Brand', model: 'B' } }).data
    const order = orders.saveOrder({ ...payload(), manager_id: session.id, customer_id: a.id })
    const pc = manager()
    try {
      connected = true
      await pc.refresh(session)
      connected = false
      const actor = { ...session, id: randomUUID() }
      const call = (channel: string, ...args: any[]) => pc.invoke('desktop:' + channel, args, actor) as Promise<any>
      expect(await call('catalog:search-products', 'TEST-1')).toEqual(expect.arrayContaining([expect.objectContaining({ id: productId })]))
      expect(await call('pos:search-customers', { search: 'Second' })).toMatchObject([{ id: b.id }])
      expect((await call('pos:list-customers', { search: 'Second' })).data).toMatchObject([{ id: b.id }])
      expect(await call('pos:list-customer-vehicles', b.id)).toMatchObject([{ model: 'B' }])
      expect(await call('orders:list', { customer_id: a.id })).toMatchObject([{ id: order.id }])
      const saved = await call('orders:get', order.id)
      expect(saved.customer.id).toBe(a.id)
      await call('orders:save', { ...payload(), customer_id: b.id, expected_updated_at: saved.updated_at }, order.id)
      const edited = await call('orders:get', order.id)
      expect(edited.customer.id).toBe(b.id)
      await call('orders:save', { ...payload(), customer_id: edited.customer_id, expected_updated_at: edited.updated_at }, order.id)
      connected = true
      await pc.flush(actor)
      expect(orders.getOrder(order.id).customer_id).toBe(b.id)
      expect(pc.status(actor).pending).toBe(0)
    } finally { await pc.close() }
  })

  it('replays the customer before its order after restart, with a lost customer response', async () => {
    let pc = manager()
    try {
      const card = await pc.invoke('desktop:pos:save-customer', [{ phone: '0502223300', full_name: 'Offline', vehicle: { brand: 'Test', model: 'Model' } }], session) as any
      expect(card.meta.offline).toBe(true)
      const body = { ...registered(productId), customer_id: card.data.id }
      await pc.invoke('desktop:orders:save', [body], session)
      await pc.close()
      client.close()
      client = new LocalDatabase(roots[0])
      pc = manager()
      expect((await pc.invoke('desktop:pos:search-customers', [{ search: 'Offline' }], session) as any[])[0].id).toBe(card.data.id)
      connected = true
      loseReply = true
      await pc.flush(session)
      expect(count(hub, 'customer_orders')).toBe(0)
      await pc.flush(session)
      await pc.flush(session)
      expect(count(hub, 'customers')).toBe(1)
      expect(count(hub, 'customer_vehicles')).toBe(1)
      expect(count(hub, 'customer_orders')).toBe(1)
      expect(count(hub, 'stock_reserves')).toBe(1)
      expect(orders.listOrders()[0].customer.full_name).toBe('Offline')
      expect(pc.status(session).pending).toBe(0)
    } finally { await pc.close() }
  })

  it('retains pending drafts when the paired hub receives another IP, without mixing pairings', async () => {
    const status = { mode: 'client', connected: false, secureTransport: 1, hubAddress: 'first', accessKey: 'one' }
    const pc = new LanOrderClient({ getStatus: () => status } as unknown as LocalNetworkCoordinator, queue)
    const original = pc.scope()
    await pc.invoke('desktop:orders:save', [payload()], session)
    status.hubAddress = 'second'
    expect(pc.scope()).toBe(original)
    expect(pc.status(session).pending).toBe(1)
    status.accessKey = 'another'
    expect(pc.status(session).pending).toBe(0)
  })

  it('finds a pending order by vehicle and keeps the comment searchable after acknowledgement',async()=>{
    const pc=manager()
    try {
      const catalog = new LocalCatalogRepository(hub)
      const folder = catalog.createCategory('Деталі')
      const brand = catalog.createBrand('Тестова марка')
      hub.prepare('UPDATE products SET category_id = ?, brand_id = ? WHERE id = ?').run(folder.id, brand.id, productId)
      connected = true
      await pc.refresh(session)
      connected = false
      expect(await pc.invoke('desktop:catalog:list-categories', [], session)).toMatchObject([{ id: folder.id, product_count: 1 }])
      expect(await pc.invoke('desktop:catalog:list-brands', [], session)).toMatchObject([{ id: brand.id }])
      await pc.invoke('desktop:orders:save',[{...registered(productId),comment:'QA-comment',vehicle_info:{make:'Skoda',model:'Octavia',vin:'TMBJG7NE7J0123456',cars:[{key:'car-2',vin:'WVWZZZ1KZ8W000123',car:'VW Golf 2008',item_ids:[]}]}}],session)
      for(const online of [false,true]){
        connected=online
        if(online)await pc.flush(session)
        for(const search of ['TMBJG7','skoda','Octavia','QA-comment','WVWZZZ1K','golf 2008'])expect(await pc.invoke('desktop:orders:list',[{search}],session)).toHaveLength(1)
      }
    }finally{await pc.close()}
  })
  it.each(['correct','link','discard'] as const)('resolves rejected phones explicitly with %s',async action=>{
    const pc=manager()
    try{
      const pos=new LocalPosRepository(hub)
      const original=pos.saveCustomer({phone:'0502223355',full_name:'Original'}).data
      const card=await pc.invoke('desktop:pos:save-customer',[{phone:'0502223355',full_name:'Other'}],session) as any
      const draft=await pc.invoke('desktop:orders:save',[{...registered(productId),customer_id:card.data.id}],session) as any
      connected=true;await pc.flush(session)
      expect(pc.status(session)).toMatchObject({pending:2,blocked:1,customer_conflicts:[{editable:true,orders:1}]})
      await expect(pc.resolveCustomer(session,{id:card.data.id,action:'discard'})).rejects.toThrow(/замовленнях/)
      if(action==='discard') pc.discard(session,draft.id)
      await pc.resolveCustomer(session,{id:card.data.id,action,targetId:original.id,phone:'0502223356'})
      expect(pc.status(session).pending).toBe(0)
      expect(count(hub,'customers')).toBe(action==='correct'?2:1)
      expect(count(hub,'customer_orders')).toBe(action==='discard'?0:1)
      if(action==='link')expect(orders.listOrders()[0].customer_id).toBe(original.id)
    }finally{await pc.close()}
  })
  it('keeps an order pending when a different name already owns the new phone on the hub', async () => {
    const pc = manager()
    try {
      const pos = new LocalPosRepository(hub)
      pos.saveCustomer({ phone: '+380502223355', full_name: 'Person A' })
      const card = await pc.invoke('desktop:pos:save-customer', [{ phone: '0502223355', full_name: 'Person B' }], session) as any
      await pc.invoke('desktop:orders:save', [{ ...registered(productId), customer_id: card.data.id }], session)
      connected = true
      await pc.flush(session)
      expect(pc.status(session)).toMatchObject({ pending: 2, blocked: 1 })
      expect(count(hub, 'customer_orders')).toBe(0)
      expect(count(hub, 'customers')).toBe(1)
      expect(count(hub, 'stock_reserves')).toBe(0)
    } finally { await pc.close() }
  })

  it('preserves the originating chat when a manager reconnects', async () => {
    const pc = manager()
    try {
      const chat_id = randomUUID()
      await pc.invoke('desktop:orders:save', [{ ...payload(), source: 'messenger', chat_id }], session)
      connected = true
      await pc.flush(session)
      expect(orders.listOrders({ chat_id })).toHaveLength(1)
      expect(orders.listOrders({ chat_id: randomUUID() })).toHaveLength(0)
    } finally { await pc.close() }
  })

  it('keeps confirmed orders visible when the connection drops before the next copy, including paging and status changes', async () => {
    const pc = manager()
    try {
      const prior = orders.saveOrder({ ...payload(), comment: 'before' })
      connected = true
      await pc.refresh(session)
      connected = false
      const base = await pc.invoke('desktop:orders:get', [prior.id], session) as any
      await pc.invoke('desktop:orders:save', [{ ...payload(), comment: 'after', expected_updated_at: base.updated_at }, base.id], session)
      for (let i = 0; i < 3; i++) await pc.invoke('desktop:orders:save', [{ ...registered(productId), comment: 'new-' + i }], session)
      connected = true
      await pc.flush(session)
      expect(pc.status(session).pending).toBe(0)
      connected = false
      const list = (filter: any) => pc.invoke('desktop:orders:list', [filter], session) as Promise<any[]>
      expect(await list({ search: 'before' })).toHaveLength(0)
      expect((await list({ search: 'after' }))[0].id).toBe(prior.id)
      const paged = [...await list({ limit: 2 }), ...await list({ limit: 2, offset: 2 })]
      expect(new Set(paged.map(row => row.id)).size).toBe(4)
      expect(paged.map(row => row.id)).toEqual(orders.listOrders().map(row => row.id))
      expect(paged.every(row => row.lan_sync.state === 'cached')).toBe(true)
      expect(await list({ status: 'lead' })).toHaveLength(1)
      expect(await list({ search: 'new-' })).toHaveLength(3)
    } finally { await pc.close() }
  })

  it('recovers the last confirmed order by id and search even before the first full copy', async () => {
    connected = true
    const order = await queue.save('hub-A', session, { ...payload(), comment: 'check-no-copy' })
    connected = false
    const rows = await queue.list('hub-A', session, { search: 'check-no-copy' })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: order.id, lan_sync: { state: 'cached', history_incomplete: true } })
    expect((await queue.get('hub-A', session, order.id)).id).toBe(order.id)
  })

  it('matches pasted Ukrainian phones before and after transfer without matching digits in a part name as phone', async () => {
    const pc = manager()
    try {
      connected = true
      await pc.refresh(session)
      connected = false
      const card = await pc.invoke('desktop:pos:save-customer', [{ full_name: 'QA', phone: '+38 (050) 222-33-55' }], session) as any
      await pc.invoke('desktop:orders:save', [{ ...payload(), customer_id: card.data.id }], session)
      for (const online of [false, true]) {
        connected = online
        if (online) await pc.flush(session)
        for (const search of ['0502223355', '+38 050 222 33 55', '222-33-55']) {
          expect(await pc.invoke('desktop:orders:list', [{ search }], session)).toHaveLength(1)
        }
        expect(await pc.invoke('desktop:orders:list', [{ search: 'part-2223355' }], session)).toHaveLength(0)
      }
    } finally { await pc.close() }
  })

  it('finds the same unlinked draft contact before and after transfer, even if the first reply was lost', async () => {
    const pc = manager()
    try {
      connected = true
      await pc.refresh(session)
      connected = false
      const vehicle_info = { vin: 'VF1BR2', draft_note: { name: 'Гнатюк Ірина', phone: '093 123 77 66' } }
      const body = { operation_id: randomUUID(), source: 'mobile_draft', vehicle_info, items: [] }
      await pc.invoke('desktop:orders:save', [body], session)
      for (const online of [false, true]) {
        connected = online
        if (online) {
          loseReply = true
          await pc.flush(session)
          await pc.flush(session)
        }
        for (const search of ['Ірина VF1', '+38 (093) 123-77-66']) {
          const rows = await pc.invoke('desktop:orders:list', [{ search, status: 'lead,quoted', limit: 1 }], session)
          expect(rows).toMatchObject([{ status: 'lead', vehicle_info, items: [] }])
        }
      }
      expect(count(hub, 'customer_orders')).toBe(1)
      expect(count(hub, 'customers')).toBe(0)
    } finally { await pc.close() }
  })

  it('rejects a duplicate line id before it blocks the offline queue', () => {
    const row = { ...payload().items[0], id: randomUUID() }
    expect(() => queue.enqueue('hub-A', session, { ...payload(), items: [row, row] })).toThrow(/повторюється/)
    expect(queue.hasPending()).toBe(false)
  })

  it('registers a previously saved draft only after the hub confirms the explicit action, exactly once after a lost response', async () => {
    const pc = manager()
    try {
      const initial = await pc.invoke('desktop:orders:save', [payload(productId)], session) as any
      await pc.invoke('desktop:orders:save', [{ ...payload(productId), expected_updated_at: initial.updated_at, register_on_delivery: true }, initial.id], session)
      expect(count(hub, 'stock_reserves')).toBe(0)
      connected = true
      loseReply = true
      await pc.flush(session)
      await pc.flush(session)
      await pc.flush(session)
      expect(orders.listOrders().map(row => row.status)).toEqual(['ready'])
      expect(count(hub, 'stock_reserves')).toBe(1)
      expect(pc.status(session).pending).toBe(0)
    } finally { await pc.close() }
  })

  it('uses the copied warehouse deposit when the manager form only sends the product id', async () => {
    const pc = manager()
    try {
      hub.prepare('UPDATE products SET requires_core_return=1,core_deposit_amount=5000 WHERE id=?').run(productId)
      connected = true
      await pc.refresh(session)
      connected = false
      const first = await pc.invoke('desktop:orders:save', [payload(productId)], session) as any
      expect(first.total_amount).toBe(40000)
      expect(first.items[0].core_deposit_amount).toBe(5000)
      connected = true
      await pc.flush(session)
      expect(orders.listOrders()[0].total_amount).toBe(first.total_amount)
    } finally { await pc.close() }
  })

  it('does not report an uncached scoped history as empty while the hub is offline', async () => {
    await expect(queue.list('hub-A', session, { customer_id: 'never-cached' })).rejects.toThrow(/зв’язку/)
    await expect(queue.list('hub-A', session, { chat_id: 'never-cached' })).rejects.toThrow(/зв’язку/)
  })
  it('retains offline drafts but marks missing hub history as incomplete', async () => {
    const first = await queue.save('hub-A', session, { ...payload(), chat_id: 'chat-A' })
    await queue.save('hub-A', session, { ...payload(), chat_id: 'chat-B' })
    const rows = await queue.list('hub-A', session, { chat_id: 'chat-A' })
    expect(rows.map(row => row.id)).toEqual([first.id])
    expect(rows[0].lan_sync).toMatchObject({ state: 'pending', history_incomplete: true })
  })
  it('keeps a scoped cached history with stale markers without leaking across users', async () => {
    const saved = orders.saveOrder({ ...payload(), manager_id: session.id, chat_id: 'chat-A' })
    orders.saveOrder({ ...payload(), manager_id: session.id, chat_id: 'chat-B' })
    connected = true
    expect((await queue.list('hub-A', session, { chat_id: 'chat-A' })).map(row => row.id)).toEqual([saved.id])
    connected = false
    const cached = await queue.list('hub-A', session, { chat_id: 'chat-A' })
    expect(cached.map(row => row.id)).toEqual([saved.id])
    expect(cached[0].lan_sync.state).toBe('cached')
    await expect(queue.list('hub-A', { ...session, id: randomUUID() }, { chat_id: 'chat-A' })).rejects.toThrow(/зв’язку/)
  })

  it('persists offline orders without touching either stock, money, reservations or cloud queue', async () => {
    const beforeOutbox = count(client, 'sync_outbox')
    const saved = await queue.save('hub-A', session, registered(productId))
    expect(saved.lan_sync.state).toBe('pending')
    expect(saved.id).toMatch(/^lan-/)
    for (const table of ['customer_orders', 'customer_order_items', 'stock_reserves', 'inventory_movements', 'sales', 'order_payments']) expect(count(client, table)).toBe(0)
    expect(count(client, 'sync_outbox')).toBe(beforeOutbox)
    expect(count(hub, 'customer_orders')).toBe(0)
    expect((await queue.list('hub-A', session)).map(row => row.id)).toEqual([saved.id])
    client.close(); client = new LocalDatabase(roots[0]); queue = new LanOrderQueue(client, send)
    expect((await queue.get('hub-A', session, saved.id)).items[0].qty).toBe(2)
    connected = true
    await queue.flush('hub-A', session)
    expect(count(hub, 'customer_orders')).toBe(1)
    expect(count(hub, 'stock_reserves')).toBe(1)
    expect((hub.prepare('SELECT qty_on_hand FROM products WHERE id=?').get(productId) as any).qty_on_hand).toBe(10)
    expect((await queue.get('hub-A', session, saved.id)).lan_sync).toBeUndefined()
  })
  it('recovers form save acknowledgments locally, including edits, without re-enqueueing', async () => {
    const create=payload(), first=await queue.save('hub-A',session,create)
    expect(queue.getSaveResult('hub-A',session,create.operation_id).id).toBe(first.id)
    const update={...payload(),expected_updated_at:first.updated_at,items:[{...first.items[0],qty:3}]}
    const edited=await queue.save('hub-A',session,update,first.id)
    expect(queue.hasPending()).toBe(true)
    client.close();client=new LocalDatabase(roots[0]);queue=new LanOrderQueue(client,send)
    expect(queue.getSaveResult('hub-A',session,update.operation_id,first.id).items[0].qty).toBe(3)
    expect(queue.getSaveResult('hub-A',{...session,id:randomUUID()},update.operation_id,first.id)).toBeNull()
    expect((await queue.save('hub-A',session,update,first.id)).updated_at).toBe(edited.updated_at)
    await expect(queue.save('hub-A',session,{...update,comment:'Changed'},first.id)).rejects.toThrow(/інші дані/)
    connected=true;await queue.flush('hub-A',session)
    expect(sent).toBe(2);expect(count(hub,'customer_orders')).toBe(1)
    expect(queue.getSaveResult('hub-A',session,update.operation_id,first.id).items[0].qty).toBe(3)
    expect(queue.hasPending()).toBe(false)
  })
  it('replays a lost acknowledgment after restart, without a second order or reservation', async () => {
    connected = true; loseReply = true
    const body = registered(productId), saved = await queue.save('hub-A', session, body)
    expect(saved.lan_sync.state).toBe('pending')
    expect(count(hub, 'customer_orders')).toBe(1)
    client.close(); client = new LocalDatabase(roots[0]); queue = new LanOrderQueue(client, send)
    const repeated = await queue.save('hub-A', session, body)
    expect(repeated.lan_sync).toBeUndefined()
    expect(sent).toBe(2)
    expect(count(hub, 'customer_orders')).toBe(1)
    expect(count(hub, 'stock_reserves')).toBe(1)
  })
  it('a draft saved offline reaches the hub as a draft and reserves nothing until registered', async () => {
    const saved = await queue.save('hub-A', session, payload(productId))
    expect(saved.status).toBe('lead')
    connected = true; await queue.flush('hub-A', session)
    expect(count(hub, 'customer_orders')).toBe(1)
    expect(count(hub, 'stock_reserves')).toBe(0)
    expect((hub.prepare('SELECT status FROM customer_orders').get() as any).status).toBe('lead')
  })
  it('a registered order waiting offline shows as registered', async () => {
    expect((await queue.save('hub-A', session, registered(productId))).status).toBe('new')
  })
  it('includes the returnable core deposit in the offline total and keeps the same total after delivery', async () => {
    const body = payload()
    const input = { ...body, items: [{ ...body.items[0], core_deposit_amount: 5000 }] }
    const draft = await queue.save('hub-A', session, input)
    expect(draft.total_amount).toBe(40000)
    connected = true; await queue.flush('hub-A', session)
    expect((await queue.get('hub-A', session, draft.id)).total_amount).toBe(40000)
    expect(count(hub, 'order_payments')).toBe(0)
  })
  it('rejects an overflowing aggregate or invalid amount without persisting a partial offline order', () => {
    const body = payload()
    for (const amount of [Infinity, NaN, true, ' ']) {
      expect(() => queue.enqueue('hub-A', session, { ...body, items: [{ ...body.items[0], sell_price: amount }] })).toThrow()
    }
    expect(() => queue.enqueue('hub-A', session, { ...body, items: [1,2].map(() => ({ ...body.items[0], qty: 1, sell_price: 1500000000 })) })).toThrow('Сума замовлення')
    expect(queue.hasPending()).toBe(false)
    expect(count(hub, 'customer_orders')).toBe(0)
  })
  it('preserves multiple offline edits in sequence with server versions from acknowledgments', async () => {
    const first = await queue.save('hub-A', session, payload())
    const second = await queue.save('hub-A', session, { ...payload(), comment: 'Друга правка', expected_updated_at: first.updated_at }, first.id)
    const third = await queue.save('hub-A', session, { ...payload(), comment: 'Третя правка', expected_updated_at: second.updated_at }, second.id)
    expect(third.comment).toBe('Третя правка')
    connected = true
    await queue.flush('hub-A', session)
    expect(count(hub, 'customer_orders')).toBe(1)
    expect((await queue.get('hub-A', session, first.id)).comment).toBe('Третя правка')
  })
  it('blocks conflicting changes and retains the manager copy', async () => {
    connected = true
    const serverOrder = orders.saveOrder({ ...payload(), manager_id: session.id })
    const cached = await queue.get('hub-A', session, serverOrder.id)
    connected = false
    const pending = await queue.save('hub-A', session, { ...payload(), comment: 'Мої правки', expected_updated_at: cached.updated_at }, cached.id)
    orders.saveOrder({ ...payload(), comment: 'Правки касира' }, cached.id)
    connected = true
    await queue.flush('hub-A', session)
    const blocked = await queue.get('hub-A', session, pending.id)
    expect(blocked.lan_sync.state).toBe('blocked')
    expect(blocked.comment).toBe('Мої правки')
    const other = { ...session, id: randomUUID() }
    expect(queue.status('hub-A', other)).toMatchObject({ pending: 0, blocked: 0 })
    expect((await queue.get('hub-A', other, cached.id)).comment).toBe('Правки касира')
    await queue.flush('hub-A', other)
    expect(queue.status('hub-A', session)).toMatchObject({ pending: 1, blocked: 1 })
    expect((await queue.get('hub-A', session, pending.id)).comment).toBe('Мої правки')
    expect(orders.getOrder(cached.id).comment).toBe('Правки касира')
    queue.discard('hub-A', session, pending.id)
    expect(orders.getOrder(cached.id).comment).toBe('Правки касира')
  })
  it('retains changes when the hub cannot reserve the requested quantity', async () => {
    const body = registered(productId); body.items[0].qty = 20
    const saved = await queue.save('hub-A', session, body)
    connected = true; await queue.flush('hub-A', session)
    expect((await queue.get('hub-A', session, saved.id)).lan_sync.state).toBe('blocked')
    expect(count(hub, 'customer_orders')).toBe(0)
    expect(count(hub, 'stock_reserves')).toBe(0)
  })
  it('never accepts payments, exchanges, status changes or another tenant into the queue', () => {
    for (const changes of [{ prepayment: 1 }, { prepayment_method: 'cash' }, { exchange_source_order_id: 'other' }, { tenant_id: 'other' }]) {
      expect(() => queue.enqueue('hub-A', session, { ...payload(), ...changes })).toThrow()
    }
    const body = payload()
    expect(() => queue.enqueue('hub-A', session, { ...body, items: [{ ...body.items[0], item_status: 'arrived' }] })).toThrow()
    expect(() => queue.enqueue('hub-A', { ...session, role: 'cashier' }, body)).toThrow()
    expect(queue.hasPending()).toBe(false)
  })
  it('isolates drafts and cached records by employee, tenant and hub', async () => {
    const saved = await queue.save('hub-A', session, payload())
    for (const [scope, actor] of [['hub-B', session], ['hub-A', { ...session, id: randomUUID() }], ['hub-A', { ...session, tenant_id: 'other' }]] as const) {
      await expect(queue.list(scope, actor)).rejects.toThrow(/зв’язку/)
      await expect(queue.get(scope, actor, saved.id)).rejects.toThrow()
    }
  })
  it('does not silently overwrite an edit made in another local window', async () => {
    const first = await queue.save('hub-A', session, payload())
    await queue.save('hub-A', session, { ...payload(), expected_updated_at: first.updated_at }, first.id)
    await expect(queue.save('hub-A', session, { ...payload(), expected_updated_at: first.updated_at }, first.id)).rejects.toThrow('вже змінено')
  })
  it('paginates pending and hub rows without skipping products or duplicating edited orders', async () => {
    for (let i = 0; i < 6; i++) orders.saveOrder({ ...payload(), manager_id: session.id, comment: 'hub-' + i })
    for (let i = 0; i < 3; i++) await queue.save('hub-A', session, payload())
    connected = true
    const all: string[] = []
    for (let offset = 0; offset < 9; offset += 2) all.push(...(await queue.list('hub-A', session, { offset, limit: 2 })).map(row => row.id))
    expect(all).toHaveLength(9); expect(new Set(all).size).toBe(9)
  })
  it('does not allow deleting an order with an unknown delivery result', async () => {
    const draft = await queue.save('hub-A', session, payload())
    expect(() => queue.discard('hub-A', session, draft.id)).toThrow('невідомий')
  })
  it('rejects a changed replay payload on the hub', () => {
    const input = { operation_id: randomUUID(), input: payload() }
    orders.acceptOfflineOrder(input, session)
    expect(() => orders.acceptOfflineOrder({ ...input, input: { ...input.input, comment: 'changed' } }, session)).toThrow('інші дані')
    expect(count(hub, 'customer_orders')).toBe(1)
  })
  it('does not overwrite a newer hub edit after an old acknowledgment was lost', async () => {
    connected = true; loseReply = true
    const first = await queue.save('hub-A', session, payload())
    const server = orders.listOrders()[0]
    orders.saveOrder({ ...payload(), comment: 'Нове на касі' }, server.id)
    connected = false
    await queue.save('hub-A', session, { ...payload(), comment: 'Моя друга правка', expected_updated_at: first.updated_at }, first.id)
    connected = true; await queue.flush('hub-A', session)
    const blocked = await queue.get('hub-A', session, first.id)
    expect(blocked.lan_sync.state).toBe('blocked')
    expect(blocked.comment).toBe('Моя друга правка')
    expect(orders.getOrder(server.id).comment).toBe('Нове на касі')
    await queue.retry('hub-A', session, first.id)
    expect((await queue.get('hub-A', session, first.id)).lan_sync.state).toBe('blocked')
    expect(orders.getOrder(server.id).comment).toBe('Нове на касі')
  })
  it('retains a concurrent local edit while the previous revision is in flight', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const delayed = new LanOrderQueue(client, async (channel, args, actor) => { await gate; return send(channel, args, actor) })
    const first = delayed.enqueue('hub-A', session, payload())
    connected = true
    const flying = delayed.flush('hub-A', session)
    const next = delayed.enqueue('hub-A', session, { ...payload(), comment: 'Поки передавалось', expected_updated_at: first.updated_at }, first.id)
    expect(next.comment).toBe('Поки передавалось')
    release(); await flying
    expect(orders.listOrders()[0].comment).toBe('Поки передавалось')
    expect(count(hub, 'customer_orders')).toBe(1)
  })
  it('checks exact create replay content locally and preserves the original', async () => {
    const body = payload(), first = await queue.save('hub-A', session, body)
    await expect(queue.save('hub-A', session, { ...body, comment: 'different' })).rejects.toThrow('інші дані')
    expect((await queue.get('hub-A', session, first.id)).comment).toBe(body.comment)
  })
  it('allows later editing from a freshly fetched version rather than a stale acknowledged snapshot', async () => {
    connected = true
    const first = await queue.save('hub-A', session, payload())
    orders.saveOrder({ ...payload(), comment: 'Hub edit' }, first.id)
    const current = await queue.get('hub-A', session, first.id)
    const saved = await queue.save('hub-A', session, { ...payload(), comment: 'Fresh edit', expected_updated_at: current.updated_at }, current.id)
    expect(saved.lan_sync).toBeUndefined()
    expect(orders.getOrder(first.id).comment).toBe('Fresh edit')
  })
  it('has no offline fallback for revision, receiving, cash, stock or staff mutations', async () => {
    const invoke = vi.fn().mockRejectedValue(new LanUnavailableError('Немає зв’язку'))
    const network = { getStatus: () => ({ hubAddress: 'hub-A', accessKey: 'key', mode: 'client' }), invoke } as unknown as LocalNetworkCoordinator
    const gateway = new LanOrderClient(network, queue)
    for (const channel of ['desktop:inventory:complete', 'desktop:supply:post-invoice', 'desktop:pos:checkout', 'desktop:catalog:save-product', 'desktop:staff:update-user']) {
      await expect(gateway.invoke(channel, [{}], session)).rejects.toThrow('Немає зв’язку')
    }
    expect(invoke).toHaveBeenCalledTimes(5)
    expect(queue.hasPending()).toBe(false)
    expect(count(client, 'sync_outbox')).toBe(0)
  })
  it('keeps exchanges and cashier saves online-only without breaking the existing online routes', async () => {
    const invoke = vi.fn().mockResolvedValue({ id: 'hub-order' })
    const network = { getStatus: () => ({ hubAddress: 'hub-A', accessKey: 'key', mode: 'client' }), invoke } as unknown as LocalNetworkCoordinator
    const gateway = new LanOrderClient(network, queue)
    const exchange = { ...payload(), exchange_source_order_id: 'source-order' }
    await expect(gateway.invoke('desktop:orders:save', [exchange], session)).resolves.toEqual({ id: 'hub-order' })
    await expect(gateway.invoke('desktop:orders:save', [payload()], { ...session, role: 'cashier' })).resolves.toEqual({ id: 'hub-order' })
    invoke.mockRejectedValue(new LanUnavailableError('Немає зв’язку'))
    await expect(gateway.invoke('desktop:orders:save', [exchange], session)).rejects.toThrow('Немає зв’язку')
    expect(queue.hasPending()).toBe(false)
  })
})
