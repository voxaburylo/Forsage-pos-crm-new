import type { LanSession } from './localNetwork'
import type { LanCopyStore } from './copyStore'

/**
 * 08.12.2026: що ПК менеджера відповідає сам, коли головного ПК не чути (копія — copyStore.ts). Лише читання для
 * бланка замовлення: пошук товару, картка товару, клієнт і його авто. Відповідь — той самий код, що й на головному ПК,
 * над копією. Залишок і резерв — «станом на» час копії; остаточно їх перевіряє головний ПК, коли замовлення до нього дійде.
 */
const CATALOG_CHANNELS = new Set([
  'desktop:catalog:search-products', 'desktop:catalog:find-by-id', 'desktop:catalog:find-by-barcode',
  'desktop:catalog:find-by-sku', 'desktop:catalog:list-products', 'desktop:catalog:list-categories', 'desktop:catalog:list-brands',
])
const CUSTOMER_CHANNELS = new Set([
  'desktop:pos:search-customers', 'desktop:pos:list-customers', 'desktop:pos:get-customer', 'desktop:pos:list-customer-vehicles', 'desktop:pos:find-customer-by-barcode',
])
/** Невеликі відповіді, які бланк читає при відкритті: зберігаємо останню, без звʼязку віддаємо її. */
const REMEMBERED_CHANNELS = new Set(['desktop:catalog:get-settings', 'desktop:supply:list-suppliers'])

export function isCopyReadChannel(channel: string): boolean {
  return CATALOG_CHANNELS.has(channel) || CUSTOMER_CHANNELS.has(channel) || REMEMBERED_CHANNELS.has(channel)
}

/** Налаштування видно по-різному різним ролям — тож і памʼятаємо окремо для кожної ролі. */
export function rememberedKey(channel: string, args: unknown[], session: LanSession): string | null {
  if (!REMEMBERED_CHANNELS.has(channel)) return null
  return `${channel}:${session.tenant_id}:${session.role}:${JSON.stringify(args ?? [])}`
}

/** undefined — копія цього не знає (тоді працівник бачить звичайне «немає звʼязку з головним ПК»). */
export function readFromCopy(store: LanCopyStore, channel: string, args: unknown[], session: LanSession): unknown {
  const tenant = session.tenant_id
  const remembered = rememberedKey(channel, args, session)
  if (remembered) return store.answer(remembered)?.value
  if (CATALOG_CHANNELS.has(channel)) {
    if (!store.has('catalog')) return undefined
    const catalog = store.catalog()
    if (channel === 'desktop:catalog:list-categories') return catalog.listCategories(tenant)
    if (channel === 'desktop:catalog:list-brands') return catalog.listBrands(tenant)
    if (channel === 'desktop:catalog:search-products') return catalog.searchProducts(String(args[0] ?? ''), tenant, Number(args[1]) || undefined)
    if (channel === 'desktop:catalog:find-by-id') return catalog.findById(String(args[0] ?? ''), tenant)
    if (channel === 'desktop:catalog:find-by-barcode') return catalog.findByBarcode(String(args[0] ?? ''), tenant)
    if (channel === 'desktop:catalog:find-by-sku') return catalog.findBySku(String(args[0] ?? ''), tenant)
    if (channel === 'desktop:catalog:list-products') return catalog.listProducts((args[0] ?? {}) as never, tenant)
  }
  if (CUSTOMER_CHANNELS.has(channel)) {
    if (!store.has('orders')) return undefined
    const pos = store.pos()
    if (channel === 'desktop:pos:search-customers') return pos.searchCustomers({ ...((args[0] ?? {}) as object), tenant_id: tenant })
    if (channel === 'desktop:pos:list-customers') return pos.listCustomers({ ...((args[0] ?? {}) as object), tenant_id: tenant })
    if (channel === 'desktop:pos:get-customer') return pos.getCustomer(String(args[0] ?? ''), tenant)
    if (channel === 'desktop:pos:list-customer-vehicles') return pos.listCustomerVehicles(String(args[0] ?? ''), tenant)
    if (channel === 'desktop:pos:find-customer-by-barcode') return pos.findCustomerByBarcode(String(args[0] ?? ''), tenant)
  }
  return undefined
}
