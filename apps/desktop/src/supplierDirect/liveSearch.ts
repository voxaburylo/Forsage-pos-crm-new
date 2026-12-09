import { articleQuery } from '../supplierCopy/articleQuery'
import { PURCHASE_ROLES, type CopyOffer } from '../supplierCopy/priceCopySearch'
import type { PriceCopyStore, StoredWarehouse } from '../supplierCopy/priceCopyStore'
import { namedStock } from '../supplierCopy/stockNames'
import type { ProviderAccess } from './accessStore'
import { autotechnicsLogin, autotechnicsOffer, autotechnicsSearch, nextWorkdayDays, numberCode, SupplierError, tokenExpiresAt, type DirectOffer, type FetchImpl } from './autotechnics'
import { supplierRetail, type SupplierRetailSettings } from './retail'

/**
 * Живий пошук постачальника з ГОЛОВНОГО ПК, коли сервера немає (07.12.2026, пакет 181).
 *
 * Бланк замовлення питає номер → головний ПК сам питає Автотехнікс (його логіном, збереженим на цьому ПК), рахує ціну
 * продажу за сіткою каси й віддає разом із копією прайсів (Омега, GPL — з копії). Сервер робив те саме, але через Vercel.
 * Кеш пошуку живе 10 хвилин. DirectCatalog зберігає пропозиції та аналоги на цьому ПК.
 * Біда (немає інтернету, хибний пароль, Автотехнікс мовчить) пошук не ламає: тоді відповідає лише копія.
 */
export const LIVE_REPEAT_MS = 10 * 60_000
export const DIRECT_FALLBACK_CONNECTION = 'autotechnics-direct'

export interface DirectSearchDeps {
  access: () => { get(provider: 'autotechnics'): ProviderAccess | null } | null
  copy: () => Pick<PriceCopyStore, 'connections' | 'warehouses' | 'byNumber'> | null
  retailSettings: () => SupplierRetailSettings | null
  fetchImpl?: FetchImpl
  now?: () => number
  onOffers?: (needle: string, offers: DirectOffer[]) => void
  onEvent?: (event: string, details: Record<string, unknown>) => void
}

export interface DirectSearchState { last_ok_at: string | null; last_error: string | null; last_error_at: string | null }

export class DirectSupplierSearch {
  private generation = 0
  private token: { login: string; token: string; until: number } | null = null
  private recent = new Map<string, { at: number; offers: DirectOffer[] }>()
  private state: DirectSearchState = { last_ok_at: null, last_error: null, last_error_at: null }

  constructor(private readonly deps: DirectSearchDeps) {}

  private now() { return (this.deps.now ?? Date.now)() }

  status(): DirectSearchState { return { ...this.state } }

  /** Забути вхід і збережені відповіді (новий логін чи пароль). */
  reset(): void {
    this.generation++
    this.token = null
    this.recent.clear()
    this.state = { last_ok_at: null, last_error: null, last_error_at: null }
  }

  /** null — живого пошуку не було (немає доступу, номера чи часу); [] — Автотехнікс відповів, що нічого немає. */
  async search(query: string, role: string, timeoutMs: number): Promise<CopyOffer[] | null> {
    const access = this.deps.access()?.get('autotechnics')
    if (!access || !('login' in access)) return null
    // Перший варіант articleQuery — увесь запит разом; зі словом-виробником («ман W79» → «МАНW79») такого номера в
    // постачальника немає — не витрачаємо на нього запит, питаємо сам номер (як бланк: orderArticleLookup.ts).
    const { needles: all, brands } = articleQuery(query)
    // A short prefix can belong to the article itself (OX 123/1D, OC 90). Keep it for a direct lookup.
    const separateBrand = brands.length && !/^[a-z]{1,2}\s+\d/i.test(query.trim())
    const needles = (separateBrand && all.length > 1 ? all.slice(1) : all).slice(0, 2)
    if (!needles.length || timeoutMs < 1_000) return null
    const generation = this.generation
    const deadline = this.now() + timeoutMs
    let found: DirectOffer[] | null = null
    try {
      for (const needle of needles) {
        const cached = this.recent.get(needle)
        if (cached && cached.at > this.now() - LIVE_REPEAT_MS) { found = cached.offers; if (found.length) break; continue }
        // Другий варіант номера — лише якщо лишилось хоч 2 с.
        if (found !== null && deadline - this.now() < 2_000) break
        const items = await this.withToken(access, deadline, token => autotechnicsSearch(token, needle, this.deps.fetchImpl ?? fetch, Math.max(1_000, deadline - this.now())))
        if (generation !== this.generation) return null
        const offers = items.map(autotechnicsOffer).filter((offer): offer is DirectOffer => Boolean(offer))
        this.deps.onOffers?.(needle, offers)
        this.recent.set(needle, { at: this.now(), offers })
        found = offers
        if (offers.length) break
      }
      this.state.last_error = this.state.last_error_at = null
      this.state.last_ok_at = new Date(this.now()).toISOString()
    } catch (error) {
      if (generation !== this.generation) return null
      const message = error instanceof Error ? error.message : String(error)
      this.state.last_error = message.slice(0, 300)
      this.state.last_error_at = new Date(this.now()).toISOString()
      this.deps.onEvent?.('supplier-direct-search-failed', { provider: 'autotechnics', error: message.slice(0, 300) })
      if (found === null) return null
    }
    if (this.recent.size > 500) for (const [key, value] of this.recent) if (value.at < this.now() - LIVE_REPEAT_MS) this.recent.delete(key)
    return found === null ? null : this.toCopyOffers(found, needles, role)
  }

  private async withToken<T>(access: { login: string; password: string }, deadline: number, run: (token: string) => Promise<T>): Promise<T> {
    const generation = this.generation
    const fetchImpl = this.deps.fetchImpl ?? fetch
    const fresh = async () => {
      const token = await autotechnicsLogin(access, fetchImpl, Math.max(1_000, deadline - this.now()))
      if (generation !== this.generation) throw new Error('Змінено вхід')
      this.token = { login: access.login, token, until: tokenExpiresAt(token, this.now()) }
      return token
    }
    const current = this.token && this.token.login === access.login && this.token.until > this.now() ? this.token.token : await fresh()
    try { return await run(current) } catch (error) {
      // Вхід прострочився раніше, ніж обіцяв: один раз заходимо знову, якщо ще є час.
      if (!(error instanceof SupplierError) || error.status !== 401 || deadline - this.now() < 1_000) throw error
      this.token = null
      return run(await fresh())
    }
  }

  private toCopyOffers(offers: readonly DirectOffer[], needles: readonly string[], role: string): CopyOffer[] {
    const copy = this.deps.copy()
    const connection = copy?.connections().find(row => row.provider === 'autotechnics')
    const connectionId = connection?.id ?? DIRECT_FALLBACK_CONNECTION
    const warehouses = (copy?.warehouses() ?? []).filter(row => row.connection_id === connectionId)
    const byKey = new Map<string, StoredWarehouse>()
    for (const warehouse of warehouses) {
      byKey.set(numberCode(warehouse.code), warehouse)
      if (warehouse.name) byKey.set(numberCode(warehouse.name), warehouse)
    }
    // Наша картка й фото — з копії, якщо цей самий рядок Автотехнікса там є (привʼязку до карток робить сервер).
    const known = new Map<string, { product_id: string | null; image_url: string | null }>()
    for (const needle of needles) for (const row of copy?.byNumber(needle, 60) ?? []) if (row.connection_id === connectionId) known.set(row.external_id, row)
    const retail = supplierRetail(this.deps.retailSettings())
    const days = nextWorkdayDays(this.now())
    const withPurchase = PURCHASE_ROLES.includes(role)
    const at = new Date(this.now()).toISOString()
    return offers.slice(0, 30).map(offer => {
      // Строк Автотехнікса залежить від дня тижня — рахуємо тут, а не беремо вчорашній із копії.
      const stock = namedStock(offer.stock, code => {
        const warehouse = byKey.get(numberCode(code))
        return { name: warehouse?.name ?? code, city: warehouse?.city ?? null, days_to_ship: days, is_active: warehouse ? warehouse.is_active : true }
      })
      const ours = known.get(offer.external_id)
      return { supplier: connection?.name ?? 'Автотехнікс', supplier_id: connection?.supplier_id ?? null, external_id: offer.external_id, number: offer.number, brand: offer.brand,
        name: offer.name, image_url: ours?.image_url ?? null, retail_price: retail(offer.purchase_price), ...(withPurchase ? { purchase_price: offer.purchase_price } : {}),
        total_qty: stock.reduce((sum, line) => sum + line.qty, 0), product_id: ours?.product_id ?? null, stock, updated_at: at, description: null, category_name: null, live: true as const }
    })
  }
}
