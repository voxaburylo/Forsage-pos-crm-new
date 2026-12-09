import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalDatabase } from '../src/db/localDatabase'
import { DEFAULT_TENANT_ID } from '../src/db/localTypes'
import { LocalCatalogRepository } from '../src/repositories/catalogRepository'
import { LocalPosRepository } from '../src/repositories/posRepository'
import { LocalOrderRepository } from '../src/repositories/orderRepository'
import { isCopyReadChannel, readFromCopy } from '../src/lan/copyReader'
import { LanCopyStore } from '../src/lan/copyStore'
import { COPY_TABLES, exportCopyPage, type CopyGroup, type CopyPage } from '../src/lan/copyTables'
import type { LanSession } from '../src/lan/localNetwork'

/**
 * 09.12.2026: копія товарів, категорій, клієнтів і авто на ПК менеджера (власник 08.12: «якщо звʼязок із головним пропав,
 * база має зберігатися теж; головний усе одно лишається головним»). Перевіряємо, що без головного ПК бланк замовлення
 * знаходить товар і клієнта в копії тим самим кодом, що й головний ПК, а записати через копію нічого не можна.
 */
describe('manager PC answers order-form lookups from its copy of the main PC', () => {
  let roots: string[], hub: LocalDatabase, store: LanCopyStore
  let session: LanSession, productId: string, removedId: string, customerId: string
  const at = '2026-12-09T10:00:00.000Z'

  const pull = (group: CopyGroup, withOrders = true): CopyPage[] => {
    const pages: CopyPage[] = []
    for (const spec of COPY_TABLES.filter(candidate => candidate.group === group)) {
      let after = ''
      for (;;) {
        const page = exportCopyPage(hub, DEFAULT_TENANT_ID, { table: spec.table, after }, { withOrders })
        pages.push(page)
        if (page.next === null) break
        after = page.next
      }
    }
    return pages
  }
  const read = (channel: string, ...args: unknown[]) => readFromCopy(store, channel, args, session)

  beforeEach(() => {
    roots = [mkdtempSync(path.join(tmpdir(), 'forsage-lan-copy-hub-')), mkdtempSync(path.join(tmpdir(), 'forsage-lan-copy-pc-'))]
    hub = new LocalDatabase(roots[0])
    store = new LanCopyStore(roots[1])
    session = { id: randomUUID(), tenant_id: DEFAULT_TENANT_ID, role: 'manager' }
    const catalog = new LocalCatalogRepository(hub), pos = new LocalPosRepository(hub)
    const category = catalog.createCategory('Фільтри')
    productId = randomUUID(); removedId = randomUUID()
    catalog.saveProduct({ id: productId, sku: '77282', name: 'Фільтр масляний MANN W67/1 s', barcode: '4011558700507', category_id: category.id,
      retail_price: 36500, purchase_price: 24000, qty_on_hand: 4, cross_numbers: ['OC 195', '4899-14300'] })
    catalog.saveProduct({ id: removedId, sku: '99001', name: 'Видалена картка s', retail_price: 100, qty_on_hand: 0 })
    catalog.deleteProduct(removedId)
    customerId = pos.saveCustomer({ phone: '0501112233', full_name: 'Петренко Іван s' }).data.id
    pos.saveCustomerVehicle(customerId, { make: 'Daewoo', model: 'Lanos', year: 2008, vin: 'Y6DTF69YD8W123456' })
  })
  afterEach(() => {
    store.close(); hub.close()
    for (const root of roots) rmSync(root, { recursive: true, force: true })
  })

  it('knows nothing until the first full copy arrives, group by group', () => {
    expect(read('desktop:catalog:search-products', '77282')).toBeUndefined()
    expect(read('desktop:pos:search-customers', { search: 'Петренко' })).toBeUndefined()
    store.replaceGroup('catalog', pull('catalog'), at)
    expect(store.stamps()).toEqual({ catalog: at })
    expect((read('desktop:catalog:search-products', '77282') as any[])[0].id).toBe(productId)
    // Клієнти приходять із групою замовлень — поки її немає, копія чесно каже «не знаю».
    expect(read('desktop:pos:search-customers', { search: 'Петренко' })).toBeUndefined()
  })

  it('finds the product by article, name, barcode and cross number exactly as the main PC does', () => {
    store.replaceGroup('catalog', pull('catalog'), at)
    const onHub = new LocalCatalogRepository(hub)
    for (const query of ['77282', 'W67/1', 'масляний mann', 'OC195', '4899-14300']) {
      const copy = (read('desktop:catalog:search-products', query) as any[]).map(row => row.id)
      expect(copy, query).toEqual(onHub.searchProducts(query).map(row => row.id))
      expect(copy, query).toContain(productId)
    }
    expect((read('desktop:catalog:find-by-barcode', '4011558700507') as any).id).toBe(productId)
    expect((read('desktop:catalog:find-by-sku', '77282') as any).id).toBe(productId)
    const card = read('desktop:catalog:find-by-id', productId) as any
    expect(card).toMatchObject({ sku: '77282', retail_price: 36500, purchase_price: 24000, qty_on_hand: 4 })
    expect((read('desktop:catalog:list-categories') as any[]).map(row => row.name)).toEqual(['Фільтри'])
  })

  it('does not carry deleted cards and replaces the whole group on the next copy', () => {
    store.replaceGroup('catalog', pull('catalog'), at)
    expect(read('desktop:catalog:find-by-id', removedId)).toBeFalsy()
    expect(read('desktop:catalog:search-products', '99001')).toEqual([])
    new LocalCatalogRepository(hub).deleteProduct(productId)
    store.replaceGroup('catalog', pull('catalog'), '2026-12-09T10:15:00.000Z')
    expect(read('desktop:catalog:search-products', '77282')).toEqual([])
    expect(store.stamps().catalog).toBe('2026-12-09T10:15:00.000Z')
  })

  it('finds the customer and the vehicle from the copy', () => {
    store.replaceGroup('orders', pull('orders'), at)
    expect((read('desktop:pos:search-customers', { search: 'Петренко' }) as any[])[0].id).toBe(customerId)
    expect((read('desktop:pos:search-customers', { search: '0501112233' }) as any[])[0].id).toBe(customerId)
    expect((read('desktop:pos:get-customer', customerId) as any).full_name).toBe('Петренко Іван s')
    const vehicles = read('desktop:pos:list-customer-vehicles', customerId) as any[]
    expect(vehicles).toHaveLength(1)
    expect(vehicles[0]).toMatchObject({ brand: 'Daewoo', model: 'Lanos', vin: 'Y6DTF69YD8W123456' })
  })

  it('a role without the right to see orders gets customers and the catalog, but not a single order row', () => {
    new LocalOrderRepository(hub).saveOrder({ operation_id: randomUUID(), customer_id: customerId, initial_status: 'new', comment: 'copy-scope',
      items: [{ name: 'Фільтр масляний MANN W67/1 s', qty: 1, sell_price: 36500, buy_price: 24000, product_id: productId, source_type: 'warehouse' }] } as never)
    const rows = (pages: CopyPage[], table: string) => pages.filter(page => page.table === table).reduce((count, page) => count + page.rows.length, 0)
    const full = pull('orders', true)
    expect(rows(full, 'customer_orders')).toBe(1)
    expect(rows(full, 'customer_order_items')).toBe(1)
    const withheld = pull('orders', false)
    for (const table of ['customer_orders', 'customer_order_items', 'order_payments']) expect(rows(withheld, table), table).toBe(0)
    expect(rows(withheld, 'customers')).toBe(1)
    expect(rows(pull('catalog', false), 'products')).toBe(1)
  })

  it('refuses a half copy and a table from another group, keeping the previous copy', () => {
    store.replaceGroup('catalog', pull('catalog'), at)
    const half = pull('catalog').filter(page => page.table !== 'product_cross_numbers')
    expect(() => store.replaceGroup('catalog', half, '2026-12-09T11:00:00.000Z')).toThrow('Неповна копія')
    expect(() => store.replaceGroup('catalog', [...pull('catalog'), ...pull('orders')], '2026-12-09T11:00:00.000Z')).toThrow('не належить')
    expect(store.stamps().catalog).toBe(at)
    expect((read('desktop:catalog:search-products', 'OC195') as any[])[0].id).toBe(productId)
    expect(() => exportCopyPage(hub, DEFAULT_TENANT_ID, { table: 'staff_users' }, { withOrders: true })).toThrow('не копіюють')
  })

  it('answers only lookups: nothing that writes money, stock or cards is served from the copy', () => {
    for (const channel of ['desktop:catalog:save-product', 'desktop:catalog:apply-batch', 'desktop:catalog:delete-product', 'desktop:pos:save-customer',
      'desktop:pos:complete-sale', 'desktop:orders:add-payment', 'desktop:orders:change-status', 'desktop:inventory:adjust', 'desktop:lan-copy:export']) {
      expect(isCopyReadChannel(channel), channel).toBe(false)
      expect(read(channel, {}), channel).toBeUndefined()
    }
  })
})
