import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID as tenant } from '../src/db/localTypes'
import { createDesktopApi } from '../src/desktopApi'
import { exportCopyPage } from '../src/lan/copyTables'
import { LanOrderQueue, LanUnavailableError, type OrderSender } from '../src/lan/orderQueue'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { LocalSyncRepository } from '../src/repositories/syncRepository'
import { isDesktopChannelAllowed, normalizeRemoteTenantArguments } from '../src/security/desktopAuthorization'

const manager = { id: randomUUID(), tenant_id: tenant, role: 'manager' as const }
const customer = randomUUID(), product = randomUUID(), now = new Date().toISOString()
const vin = 'TEST1234567890123'
const hints = { draft_list: ['Шарова, ліва', 'Стійка — перевірити номер', 'Шарова, ліва'], draft_checked: [0, 2] }
const draft = () => ({ operation_id: randomUUID(), source: 'mobile_draft', items: [], vehicle_info: hints })
const parts = () => [{ id: randomUUID(), name: 'Шарова', qty: 2, sell_price: 12000,
  buy_price: 9000, product_id: product, source_type: 'warehouse' }]
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value))
let root: string, db: LocalDatabase, orders: LocalOrderRepository

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'forsage-quick-draft-'))
  db = new LocalDatabase(path.join(root, 'till'))
  orders = new LocalOrderRepository(db)
  db.prepare('INSERT INTO customers(id,tenant_id,phone,full_name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(customer, tenant, '0000000000', 'Тестовий клієнт', now, now)
  db.prepare('INSERT INTO products(id,tenant_id,sku,name,purchase_price,retail_price,qty_on_hand,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(product, tenant, 'TEST-001', 'Шарова', 9000, 12000, 3, now, now)
})
afterEach(() => {
  db.close()
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('forsage-quick-draft-'))
    rmSync(root, { recursive: true, force: true })
})

function assertNoGoodsOrMoney() {
  for (const table of ['customer_order_items', 'stock_reserves', 'inventory_movements', 'order_payments', 'cash_operations', 'sales'])
    expect(db.prepare('SELECT 1 FROM ' + table).all(), table).toEqual([])
  expect(db.prepare('SELECT qty_on_hand FROM products').get()).toEqual({ qty_on_hand: 3 })
  expect(orders.listSupplierOrderLines()).toEqual([])
}

it.each([
  ['list only', { vehicle_info: hints }],
  ['VIN only', { vehicle_info: { vin } }],
  ['customer only', { vehicle_info: null, customer_id: customer }],
  ['comment only', { vehicle_info: null, comment: 'Зателефонувати завтра' }],
  ['all fields', { vehicle_info: { vin, make: 'Тест', ...hints }, customer_id: customer, comment: 'До п’ятниці' }],
] as const)('persists a quick draft with %s through restart and a repeated create', (_, fields) => {
  const input = { ...draft(), manager_id: manager.id, ...fields }
  const saved = orders.saveOrder(input)
  db.close()
  db = new LocalDatabase(path.join(root, 'till'))
  orders = new LocalOrderRepository(db)
  expect(orders.getSaveResult(input.operation_id, manager.id)).toEqual(saved)
  expect(orders.saveOrder(wire(input))).toEqual(saved)
  expect(orders.listOrders({ status: 'lead,quoted' })).toMatchObject([{
    id: saved.id, status: 'lead', source: 'mobile_draft', total_paid: 0, total_amount: 0, items: [], ...fields,
  }])
  expect(new LocalSyncRepository(db).listPending().map(row => row.operation_type)).toEqual(['order.created'])
  assertNoGoodsOrMoney()
})

it.each([
  ['name only', { name: 'Мар’яна' }],
  ['phone only', { phone: '0000000000' }], // Even an existing phone is not a selection of that card.
  ['both', { name: 'Олег', phone: '+38 (000) 123-45-67' }],
] as const)('keeps a free contact (%s) without creating, changing or linking a customer', (_, contact) => {
  const customers = () => db.prepare('SELECT * FROM customers ORDER BY id').all()
  const before = customers()
  const vehicle_info = { draft_contact: contact }
  const saved = orders.saveOrder({ ...draft(), manager_id: manager.id, vehicle_info })
  db.close()
  db = new LocalDatabase(path.join(root, 'till'))
  orders = new LocalOrderRepository(db)
  const restored = orders.getOrder(saved.id)
  expect(restored).toMatchObject({ status: 'lead', customer_id: null, customer: null, items: [] })
  expect(restored.vehicle_info).toEqual(vehicle_info)
  expect(orders.listOrders({ status: 'lead' })[0].vehicle_info).toEqual(vehicle_info)
  const [copy] = new LocalSyncRepository(db).listPending()
  expect(wire(copy.payload)).toMatchObject({ id: saved.id, customer_id: null, vehicle_info })
  expect(customers()).toEqual(before)
  assertNoGoodsOrMoney()
})

it('preserves 200 rows and their ticks in RPC, LAN copy and an edit made before the create acknowledgment', async () => {
  const api = createDesktopApi({ invoke: async (channel, ...args) => {
    expect(channel).toBe('desktop:orders:save')
    expect(webRpcChannelAllowed(channel)).toBe(true)
    expect(isDesktopChannelAllowed(channel, manager.role)).toBe(true)
    const [body, id] = normalizeRemoteTenantArguments(channel, wire(args))
    return wire(orders.saveOrder({ ...body as object, manager_id: manager.id }, id as string | undefined))
  } }).orders
  const info = { vin, draft_list: Array.from({ length: 200 }, (_, i) => String(i).padEnd(500, 'ї')),
    draft_checked: Array.from({ length: 200 }, (_, i) => i) }
  const sync = new LocalSyncRepository(db)
  type Receipt = { id: string; updated_at: string }
  const saved = await api.save({ ...draft(), customer_id: customer, vehicle_info: info, comment: 'Окрема примітка' }) as Receipt
  const [first] = sync.listPending()
  expect(wire(first.payload).vehicle_info).toEqual(info)
  const page = exportCopyPage(db, tenant, { table: 'customer_orders' }, { withOrders: true })
  expect(JSON.parse(String(page.rows[0][page.columns.indexOf('vehicle_info_json')]))).toEqual(info)
  const edit = { ...draft(), expected_updated_at: saved.updated_at, vehicle_info: { ...info, draft_checked: [0, 199] } }
  const edited = await api.save(edit, saved.id) as Receipt
  expect(await api.save(edit, saved.id)).toEqual(edited)
  await expect(api.save({ ...edit, operation_id: randomUUID() }, saved.id)).rejects.toThrow(/вже змінено/)
  sync.applyPushResults([{ sequence: first.sequence, operation_id: first.operation_id, status: 'synced' }])
  expect(db.prepare('SELECT dirty_at FROM customer_orders').get()).toEqual({ dirty_at: edited.updated_at })
  const pending = sync.listPending()
  expect(pending).toHaveLength(1)
  expect(wire(pending[0].payload)).toMatchObject({ id: saved.id, items: [], comment: 'Окрема примітка',
    customer_id: customer, vehicle_info: edit.vehicle_info })
  expect(pending[0].operation_type).toBe('order.updated')
  sync.applyPushResults(pending.map(row => ({ ...row, status: 'synced' as const })))
  expect(sync.listPending()).toEqual([])
  expect(orders.getOrder(saved.id)).toEqual(edited)
  assertNoGoodsOrMoney()
})

it('finds the same registered order after restart by manual name, phone and VIN without linking a card', () => {
  const contact = { name: 'Сергій Тест', phone: '+38 (050) 456-78-90' }
  const vehicle_info = { vin, draft_contact: contact, draft_list: hints.draft_list }
  const note = orders.saveOrder({ ...draft(), vehicle_info, manager_id: manager.id })
  orders.saveOrder({ operation_id: randomUUID(), expected_updated_at: note.updated_at, customer_id: null,
    items: parts(), vehicle_info, manager_id: manager.id }, note.id)
  orders.updateOrderStatus(note.id, 'new')
  db.close()
  db = new LocalDatabase(path.join(root, 'till'))
  orders = new LocalOrderRepository(db)
  const saved = orders.getOrder(note.id)
  expect(saved).toMatchObject({ id: note.id, status: 'ready', customer: null, customer_id: null, vehicle_info })
  for (const search of ['сергій', '0504567890', vin]) {
    expect(orders.listOrders({ search })).toMatchObject([{ id: note.id, vehicle_info }])
  }
  expect(orders.listOrders()).toHaveLength(1)
})

it('keeps the deposit and VIN on the same order, clears the hints and reserves only on registration', () => {
  const shift = randomUUID()
  db.prepare("INSERT INTO shifts(id,tenant_id,cashier_id,status,opening_cash,opened_at,created_at,updated_at) VALUES(?,?,?,'open',0,?,?,?)")
    .run(shift, tenant, manager.id, now, now, now)
  const original = orders.saveOrder({ ...draft(), manager_id: manager.id, customer_id: customer,
    comment: 'Дзвінок', vehicle_info: { vin, ...hints } })
  const paid = orders.addPayment(original.id, { user_id: manager.id, shift_id: shift, amount: 3000, method: 'cash' }).order
  expect(paid).toMatchObject({ status: 'lead', total_paid: 3000 })
  const body = { operation_id: randomUUID(), expected_updated_at: paid.updated_at, items: parts(), vehicle_info: { vin } }
  expect(() => orders.saveOrder({ ...body, customer_id: null }, original.id)).toThrow(/прибрати клієнта/)
  const filled = orders.saveOrder(body, original.id)
  expect(filled.vehicle_info).toEqual({ vin })
  expect(db.prepare('SELECT 1 FROM stock_reserves').all()).toEqual([])
  const registered = orders.updateOrderStatus(original.id, 'new')
  expect(registered).toMatchObject({ id: original.id, order_number: original.order_number, status: 'ready',
    customer_id: customer, total_amount: 24000, total_paid: 3000, comment: 'Дзвінок' })
  expect(orders.saveOrder(body, original.id)).toEqual(registered)
  expect(orders.listOrders()).toHaveLength(1)
  expect(orders.listPayments(original.id)).toHaveLength(1)
  expect(db.prepare('SELECT order_id,qty FROM stock_reserves').all()).toEqual([{ order_id: original.id, qty: 2 }])
  const copies = new LocalSyncRepository(db).listPending().filter(op => op.operation_type === 'order.updated')
  expect(copies.length).toBeGreaterThan(0)
  for (const copy of copies) expect(copy.payload.vehicle_info).toEqual({ vin })
})

it('delivers an anonymous offline list and registers it once despite lost replies to both writes', async () => {
  let client = new LocalDatabase(path.join(root, 'manager'))
  let loseReply = true
  const send: OrderSender = async (channel, args, session) => {
    expect(channel).toBe('desktop:orders:accept-offline')
    const result = orders.acceptOfflineOrder(wire(args[0]), session)
    if (loseReply) {
      loseReply = false
      throw new LanUnavailableError('Lost reply')
    }
    return wire(result)
  }
  try {
    const hub = 'test-hub', input = draft()
    let queue = new LanOrderQueue(client, send)
    const local = queue.enqueue(hub, manager, input)
    expect(local.lan_sync.state).toBe('pending')
    expect(queue.getSaveResult(hub, { ...manager, id: randomUUID() }, input.operation_id)).toBeNull()
    expect(orders.listOrders()).toEqual([])
    expect(client.prepare('SELECT 1 FROM sync_outbox').all()).toEqual([])
    await queue.flush(hub, manager)
    expect(queue.hasPending()).toBe(true)
    const [saved] = orders.listOrders()
    expect(saved.vehicle_info).toEqual(hints)
    assertNoGoodsOrMoney()
    client.close()
    client = new LocalDatabase(path.join(root, 'manager'))
    queue = new LanOrderQueue(client, send)
    await queue.flush(hub, manager)
    expect(queue.hasPending()).toBe(false)
    const restored = queue.getSaveResult(hub, manager, input.operation_id)
    expect(restored.id).toBe(saved.id)
    expect(restored.vehicle_info).toEqual(hints)
    queue.enqueue(hub, manager, { operation_id: randomUUID(), expected_updated_at: restored.updated_at,
      items: parts(), vehicle_info: null, register_on_delivery: true }, saved.id)
    assertNoGoodsOrMoney()
    loseReply = true
    await queue.flush(hub, manager)
    expect(queue.hasPending()).toBe(true)
    await queue.flush(hub, manager)
    expect(queue.hasPending()).toBe(false)
    expect(orders.listOrders()).toMatchObject([{ id: saved.id, order_number: saved.order_number, status: 'ready',
      vehicle_info: null, total_amount: 24000 }])
    expect(db.prepare('SELECT order_id,qty FROM stock_reserves').all()).toEqual([{ order_id: saved.id, qty: 2 }])
    expect(db.prepare("SELECT 1 FROM sync_outbox WHERE operation_type='order.created'").all()).toHaveLength(1)
  } finally { client.close() }
})
