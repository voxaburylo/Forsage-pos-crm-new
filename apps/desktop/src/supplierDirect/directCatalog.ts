import path from 'node:path'
import { PriceCopyStore } from '../supplierCopy/priceCopyStore'
import { formatCopyRows, searchCopy, PURCHASE_ROLES, type CopyOffer } from '../supplierCopy/priceCopySearch'
import { articleQuery } from '../supplierCopy/articleQuery'
import { numberCode, SupplierError, type DirectOffer } from './autotechnics'
import { type DirectProvider, type SupplierAccessStore } from './accessStore'
import { supplierRetail, type SupplierRetailSettings } from './retail'
import { downloadPrice, readPage } from './feeds'
import { ELIT_BATCH, elitByArticle, elitList, elitOffers } from './elit'
import { namesConflict } from './partKind'
import { crossRows, type OfferRow, type OfferCross } from './feedRows'
import { OMEGA_BASE } from './verify'

type Provider = DirectProvider
const names: Record<Provider, string> = { autotechnics: 'Автотехнікс', omega: 'Омега', gpl: 'GPL', elit: 'Еліт' }
interface State { message: string; error?: boolean }
interface Options {
  root: () => string | null
  card?: (needle: string) => { name: string; numbers: { number: string; brand: string | null }[]; item: { id: string; sku: string; name: string; qty_on_hand: number; retail_price: number } } | null
  access: () => SupplierAccessStore | null
  copy: () => PriceCopyStore | null
  retail: () => SupplierRetailSettings | null
  canRun: () => boolean
  fetchImpl?: typeof fetch
}
type Job = { page: number; pass: number; seen: number; written: number; total: number; omegaFromZero?: boolean }
type Cross = OfferCross & { sourceName: string }
type Feed = { name: string; connectionId?: string; store: PriceCopyStore; job: Job | null; session: { token?: string }; next: number; state: State; running: boolean }

/** Each verified account has its own local index. A cloud refresh cannot erase these prices. */
export class DirectCatalog {
  private stores = new Map<Provider, Feed>()
  private timer?: ReturnType<typeof setInterval>
  private recent = new Map<string, number>()
  private stopped = false
  private loaded = false
  private get fetch() { return this.options.fetchImpl ?? fetch }
  constructor(private options: Options) {}

  start() {
    try { this.refresh() } catch { /* retry when the database is ready */ }
    this.timer = setInterval(() => this.tick(), 5_000)
    this.timer.unref()
  }
  refresh() {
    if (this.stopped || !this.options.canRun() || !this.options.root()) return
    const access = this.options.access()
    if (!access) return
    this.loaded = false
    for (const status of access.status()) {
      const key = status.provider
      if (!status.saved || !status.saved_at || this.stores.has(key)) continue
      const root = path.join(this.options.root()!, 'cache', 'direct', key, String(Date.parse(status.saved_at)))
      const store = PriceCopyStore.open(root)
      const base = this.options.copy()
      const conn = base?.connections().find(c => c.provider === key)
      store.saveHead([{ id: key, name: conn?.name ?? names[key], provider: key, supplier_id: conn?.supplier_id ?? null, total: 0 }],
        (base?.warehouses() ?? []).filter(w => w.connection_id === conn?.id)
          .map(w => ({ c: key, w: w.code, n: w.name, city: w.city, d: w.days_to_ship, a: w.is_active })), 1)
      const at = Date.parse(store.fullAt() ?? '') || 0
      let job: Job | null = null
      try { job = JSON.parse(store.meta('direct-job') ?? 'null') } catch { /* start a fresh pass */ }
      this.stores.set(key, { name: conn?.name ?? names[key], connectionId: conn?.id, store, session: {}, job, next: job ? 0 : at + 86_400_000, running: false,
        state: { message: key === 'elit' ? (store.count() ? 'Збережено пропозицій з прямого пошуку: ' + store.count() : 'Прямий пошук за номером · збережених відповідей ще немає') : job ? 'Отримано ' + job.seen + ' із ' + job.total + ' рядків' :
          at ? store.meta('direct-summary') ?? 'Прайс оновлено ' + new Date(at).toLocaleString('uk-UA') : 'Вхід перевірено. Очікуємо прайс.' } })
    }
    this.loaded = true
  }
  changed(key: Provider) {
    this.loaded = false
    this.stores.get(key)?.store.close()
    this.stores.delete(key)
    this.recent.clear()
    try { this.refresh() } catch { /* Retry when the database is ready. */ }
  }
  close() {
    this.stopped = true
    clearInterval(this.timer)
    for (const feed of this.stores.values()) feed.store.close()
    this.stores.clear()
  }
  enabled() { return this.stores.size > 0 }
  has(key: Provider) { return this.stores.has(key) }
  status() { return Object.fromEntries([...this.stores].map(([key, feed]) => [key, feed.state])) }
  private current(key: Provider, feed: Feed) { return this.stores.get(key) === feed && this.options.canRun() && !this.stopped }

  private write(key: Provider, feed: Feed, rows: Array<DirectOffer & Partial<OfferRow>>, pass: number) {
    const retail = supplierRetail(this.options.retail())
    feed.store.applyRows(rows.map(r => ({
      c: key, e: r.external_id, n: r.number, k: r.number_code, b: r.brand, t: r.name,
      bc: r.barcode ?? null, i: r.image_url ?? null, p: r.purchase_price, r: retail(r.purchase_price), s: r.stock, q: r.total_qty, pid: null,
    })), pass, true)
    feed.store.setMeta('direct-at', new Date().toISOString())
  }

  private tick() {
    if (this.stopped || !this.options.canRun()) return
    if (!this.loaded) try { this.refresh() } catch { /* keep other feeds working */ }
    for (const [key, feed] of this.stores) {
      if (key !== 'elit' && !feed.running && Date.now() >= feed.next) void this.step(key)
    }
  }

  async step(key: Exclude<Provider, 'elit'>) {
    const feed = this.stores.get(key)
    if (!feed || feed.running || !this.current(key, feed)) return
    feed.running = true
    try {
      const access = this.options.access()?.get(key)
      if (!access) return
      const store = feed.store
      // Save a new cursor only after the page was read and written successfully.
      const legacy = key === 'omega' && feed.job && !feed.job.omegaFromZero ? feed.job : null
      let repair = !!legacy && legacy.page === Math.ceil(legacy.total / 1000) && legacy.total - legacy.seen === 1000
      let job: Job = feed.job && (!legacy || repair) ? { ...feed.job } :
        { page: 1, pass: Date.now(), seen: 0, written: 0, total: 0 }
      if (key === 'omega') job.omegaFromZero = true
      if (key === 'autotechnics') {
        if (!('login' in access)) return
        feed.state = { message: 'Завантажуємо прайс Автотехнікса…' }
        job.written = await downloadPrice(access, rows => {
          if (!this.current(key, feed)) throw new Error('Змінено вхід')
          this.write(key, feed, rows, job.pass)
          feed.state = { message: 'Завантажуємо прайс · ' + (job.seen += rows.length) + ' позицій' }
        }, () => this.current(key, feed), this.fetch)
      } else {
        // Older installations stopped on the empty page after the last one. Recover just the missing first page.
        const page = await readPage(key, access, repair ? 1 : job.page, feed.session, this.fetch)
        if (!this.current(key, feed)) return
        if (repair && (job.total !== page.total || !page.rows.length ||
          page.rows.every(row => store.hasOffer(key, row.external_id)))) {
          // This is already the validated first page of a new pass. Continue with it instead of
          // discarding the page and waiting 15 minutes after a routine change in the supplier list.
          repair = false
          job = { page: 1, pass: Date.now(), seen: 0, written: 0, total: 0, omegaFromZero: true }
        }
        if (!page.rows.length) throw new Error('Неповна сторінка прайсу')
        this.write(key, feed, page.rows, job.pass)
        job.seen += page.size
        job.total = page.total
        job.written += page.rows.length
        if (!page.last && !repair) {
          job.page++
          feed.job = job
          store.setMeta('direct-job', JSON.stringify(job))
          feed.state = { message: 'Отримано ' + job.seen + ' із ' + page.total + ' рядків' }
          feed.next = Date.now() + 16_000
          return
        }
        if (job.seen < job.total || (key === 'omega' && job.seen !== job.total)) {
          feed.job = null
          store.setMeta('direct-job', 'null')
          throw new Error('Неповний прайс')
        }
      }
      if (!this.current(key, feed)) return
      feed.job = null
      store.setMeta('direct-job', 'null')
      // Compare with this account's previous full list only. The shared price copy counts rows differently
      // (09.12: 149 617 there against 110 307 real Autotechnics offers), so it rejected every complete first pass.
      // A broken first download is still caught by the stream and page checks above.
      const baseline = store.fullAt() ? store.count() : 0
      const unique = store.countSince(job.pass)
      if (!job.written || unique < Math.max(baseline, job.written) * 0.8) throw new Error('Неповний прайс')
      store.finishFull(key, job.pass, new Date().toISOString())
      const skipped = Math.max(0, job.seen - job.written)
      const repeats = Math.max(0, job.written - unique)
      const message = 'Прайс оновлено · ' + store.count() + ' позицій' +
        (skipped ? ' · пропущено рядків: ' + skipped : '') + (repeats ? ' · повторів: ' + repeats : '') +
        ' · ' + new Date().toLocaleString('uk-UA')
      store.setMeta('direct-summary', message)
      feed.state = { message }
      feed.next = Date.now() + 86_400_000
    } catch (error) {
      const detail = error instanceof Error && ['Неповна сторінка прайсу', 'Обірваний прайс', 'Неповний прайс', 'Прайс змінився'].includes(error.message)
        ? error.message : 'Не завершено завантаження'
      const progress = feed.job ? ' · ' + feed.job.seen + ' із ' + feed.job.total + ' рядків' : ''
      feed.state = { message: detail + progress + '. Збережені позиції доступні. Наступна спроба через 15 хв.', error: true }
      feed.next = Date.now() + 900_000
    } finally { feed.running = false }
  }

  local(query: string, role: string, original: CopyOffer[]): CopyOffer[] {
    const keyOf = (row: CopyOffer) => row.supplier + '|' + row.external_id
    const found = new Map(original.map(row => [keyOf(row), row]))
    for (const [provider, feed] of this.stores) {
      const at = feed.store.meta('direct-at') ?? feed.store.fullAt()
      if (!at) continue
      const withPurchase = PURCHASE_ROLES.includes(role)
      const fresh = searchCopy(feed.store, query, withPurchase, at)
      const returned = new Set(fresh.map(keyOf))
      const complete = provider !== 'elit' && !!feed.store.fullAt()
      const changed = []
      for (const old of original) {
        if (old.supplier !== feed.name || returned.has(keyOf(old))) continue
        // Some suppliers change the article but retain their item ID. Never revive stock from the older list.
        const current = feed.store.byExternalId(provider, old.external_id)
        if (current || complete) found.delete(keyOf(old))
        if (current && !namesConflict(old.name, current.name)) changed.push({ ...current,
          product_id: old.product_id, image_url: current.image_url ?? old.image_url })
      }
      for (const row of [...fresh, ...formatCopyRows(feed.store, changed, withPurchase, at)]) {
        const prior = found.get(keyOf(row))
        const compatible = prior && !namesConflict(prior.name, row.name) ? prior : undefined
        found.set(keyOf(row), { ...row, product_id: compatible?.product_id ?? row.product_id, image_url: row.image_url ?? compatible?.image_url ?? null })
      }
    }
    const keys = articleQuery(query).needles
    return [...found.values()].sort((a, b) => Number(keys.includes(numberCode(b.number))) - Number(keys.includes(numberCode(a.number))) ||
      Number(b.total_qty > 0) - Number(a.total_qty > 0)).slice(0, 30)
  }

  /** Рядки прайсів із цим заводським штрихкодом (із закупкою — назовні її віддає лише barcodePrice за правом). */
  barcodeRows(value: string) {
    const barcode = value.replace(/[\s-]/g, '')
    if (!/^\d{8,14}$/.test(barcode)) return []
    const rows = this.options.copy()?.barcodeMatches(barcode) ?? []
    for (const [key, feed] of this.stores) {
      const fresh = feed.store.barcodeMatches(barcode)
      const complete = key !== 'elit' && !!feed.store.fullAt()
      for (let i = rows.length - 1; i >= 0; i--) {
        const old = rows[i]
        if (feed.connectionId ? old.connection_id !== feed.connectionId : old.supplier !== feed.name) continue
        const match = fresh.find(row => row.external_id === old.external_id)
        if (match && !namesConflict(old.name, match.name)) match.product_id ??= old.product_id
        if (match || complete || feed.store.hasOffer(key, old.external_id)) rows.splice(i, 1)
      }
      rows.push(...fresh)
    }
    return rows
  }

  barcode(value: string) {
    const barcode = value.replace(/[\s-]/g, '')
    const rows = this.barcodeRows(value)
    const articles = [...new Map(rows.map(({ supplier, number_code, number, brand, name }) =>
      [supplier + '|' + number_code + '|' + brand, { supplier, number_code, number, brand, name }])).values()]
    return rows.length ? { barcode, articles, product_ids: [...new Set(rows.map(r => r.product_id).filter(Boolean))] } : null
  }
  remember(needle: string, offers: DirectOffer[]) {
    const feed = this.stores.get('autotechnics')
    if (!feed || !this.current('autotechnics', feed) || !offers.length) return
    this.write('autotechnics', feed, offers, Date.now())
    const sources = offers.filter(row => row.number_code === needle)
    if (sources.some(row => namesConflict(sources[0].name, row.name))) return
    const crosses: Cross[] = []
    for (const source of sources) {
      for (const row of offers) {
        if (row.number_code === needle || namesConflict(source.name, row.name)) continue
        crosses.push({ code: row.number, code_key: row.number_code, brand: row.brand ?? '', sourceName: source.name,
          replacement_type: 'аналог (Автотехнікс)' })
      }
    }
    if (!sources.length && needle.length >= 5 && /\d/.test(needle)) {
      for (const row of offers) {
        if (namesConflict(offers[0].name, row.name)) continue
        crosses.push({ code: row.number, code_key: row.number_code, brand: row.brand ?? '', sourceName: row.name,
          replacement_type: 'за запитом (Автотехнікс)' })
      }
    }
    if (sources.length || crosses.length) feed.store.setMeta('cross:' + needle, JSON.stringify(crosses.slice(0, 300)))
  }

  async elit(query: string, role: string, timeout: number): Promise<CopyOffer[]> {
    const feed = this.stores.get('elit')
    const { needles, brands } = articleQuery(query)
    const key = (brands.length && needles.length > 1 && !/^[a-z]{1,2}\s+\d/i.test(query.trim()) ? needles[1] : needles[0])
    if (!feed || !key) return []
    // eConnector can require its original spacing (e.g. «317 428») for getItem.
    // Only use the spelling from this supplier's exact match, never a prefix.
    let known: string | undefined
    if (feed.connectionId) {
      try {
        known = this.options.copy()?.byNumber(key, 30)
          .find(row => row.connection_id === feed.connectionId && numberCode(row.number) === key)?.number
      } catch { /* A broken shared copy must not block direct lookup. */ }
    }
    const numbers = [...new Set([known ?? query.trim(), query.trim(), key])]
    const ids = await this.askElit(feed, numbers, 'elit:' + key, timeout, true)
    if (!ids?.size || !this.current('elit', feed)) return []
    return searchCopy(feed.store, query, PURCHASE_ROLES.includes(role), new Date().toISOString())
      .filter(row => ids.has(row.external_id)).map(row => ({ ...row, live: true }))
  }

  private async askElit(feed: Feed, numbers: string[], key: string, timeout: number, single: boolean) {
    if (!this.current('elit', feed) || timeout < 500 || (this.recent.get('elit-error') ?? 0) > Date.now() - 60_000) return
    if ((this.recent.get(key) ?? 0) > Date.now() - 600_000) return new Set<string>()
    const access = this.options.access()?.get('elit')
    if (!access || !('login' in access)) return
    if (this.recent.size > 500) for (const [id, time] of this.recent) if (time < Date.now() - 600_000) this.recent.delete(id)
    this.recent.set(key, Date.now())
    try {
      const answer = single ? await elitByArticle(access, numbers, this.fetch, timeout) : await elitList(access, numbers, this.fetch, timeout)
      if (!this.current('elit', feed)) return
      const parsed = elitOffers(answer)
      if (!single) parsed.offers = parsed.offers.filter(row => numbers.includes(row.number_code))
      if (parsed.foreign && !parsed.offers.length) throw new SupplierError('Еліт не віддав ціни в гривнях.', 422)
      if (parsed.offers.length) this.write('elit', feed, parsed.offers, Date.now())
      feed.state = { message: 'Еліт відповів · знайдено ' + parsed.offers.length + ' · ' + new Date().toLocaleString('uk-UA') }
      return new Set(parsed.offers.map(row => row.external_id))
    } catch (error) {
      if (!this.current('elit', feed)) return
      const message = error instanceof SupplierError ? error.message : 'Не вдалося оновити ціни Еліта.'
      feed.state = { message: message + ' Використовуємо локальні дані.', error: true }
      this.recent.set('elit-error', Date.now())
      this.recent.delete(key)
    }
  }

  private async elitCrosses(rows: Cross[], needle: string, name?: string) {
    const feed = this.stores.get('elit')
    if (!feed) return
    const numbers = [...new Set(rows.filter(row => row.code_key !== needle && row.code_key.length >= 3 && row.code_key.length <= 80 &&
      (!name || !namesConflict(name, row.sourceName))).map(row => row.code_key))]
    const deadline = Date.now() + 2400
    for (let i = 0; i < Math.min(numbers.length, 2 * ELIT_BATCH); i += ELIT_BATCH) {
      const batch = numbers.slice(i, i + ELIT_BATCH)
      const key = 'elit-cross:' + [...batch].sort().join('|')
      if (!await this.askElit(feed, batch, key, deadline - Date.now(), false)) break
    }
  }

  private async omega(needle: string, rows: CopyOffer[]) {
    const feed = this.stores.get('omega')
    const access = feed && this.options.access()?.get('omega')
    if (!feed || !access || !('key' in access)) return
    const matches = rows.filter(r => numberCode(r.number) === needle && r.supplier === feed.name && /^-?\d{1,15}$/.test(r.external_id))
    if (matches.length !== 1) return
    const source = matches[0]
    const now = Date.now()
    if (Number(feed.store.meta('checked:' + needle)) > now - 86400_000) return
    if ((this.recent.get('omega') ?? 0) > now - 40_000) return 'pending'
    this.recent.set('omega', now)
    try {
      const response = await this.fetch(OMEGA_BASE + '/product/getAllCrosses', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000), headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Key: access.key, ProductId: Number(source.external_id) }),
      })
      if (!response.ok) return 'failed'
      const body = await response.json() as { Success?: boolean; Data?: unknown }
      if (!Array.isArray(body.Data) || body.Success === false || !this.current('omega', feed)) return 'failed'
      const list = crossRows(body.Data).map(c => ({ ...c, sourceName: source.name, replacement_type: c.replacement_type ? 'Омега · ' + c.replacement_type : 'Омега' }))
      feed.store.setMeta('cross:' + needle, JSON.stringify(list))
      feed.store.setMeta('checked:' + needle, String(now))
    } catch { return 'failed' } // Keep previously verified crosses while offline.
  }

  async crosses(query: string, role: string, read: (q: string, role: string) => CopyOffer[]) {
    const { needles, brands } = articleQuery(query)
    const original = read(query, role)
    const needle = needles.find(candidate => original.some(row => numberCode(row.number) === candidate))
      ?? (brands.length && needles.length > 1 ? needles[1] : needles[0]) ?? numberCode(query)
    if (needle.length < 3) return null
    const omega = await this.omega(needle, original)
    const card = this.options.card?.(needle)
    const rows: Cross[] = (card?.numbers ?? []).map(n => ({ code: n.number, code_key: numberCode(n.number), brand: n.brand ?? '',
      replacement_type: 'З картки товару', sourceName: card!.name }))
    for (const feed of this.stores.values()) {
      const value = feed.store.meta('cross:' + needle)
      if (value) try { rows.unshift(...JSON.parse(value) as Cross[]) } catch { /* a broken entry cannot hide the rest */ }
    }
    await this.elitCrosses(rows, needle, card?.name).catch(() => undefined)
    const seen = new Set<string>()
    const crosses = []
    for (const row of rows) {
      const id = row.code_key + '|' + numberCode(row.brand)
      if (seen.has(id) || row.code_key === needle || row.code_key.length < 3 || (card && namesConflict(card.name, row.sourceName))) continue
      seen.add(id)
      const exact = read(row.code, role).filter(o => numberCode(o.number) === row.code_key)
      const supplier = exact.filter(o => o.total_qty > 0 && !namesConflict(row.sourceName, o.name) &&
        (!row.brand || !o.brand || numberCode(o.brand) === numberCode(row.brand)))
      const ours = this.options.card?.(row.code_key)
      if (!supplier.length && exact.length && exact.every(o => namesConflict(row.sourceName, o.name))) continue
      const local = ours && !namesConflict(row.sourceName, ours.name) ? [ours.item] : []
      crosses.push({ code: row.code, brand: row.brand, replacement_type: row.replacement_type, ours: local,
        supplier: supplier.map(item => item.live ? item : { ...item, copy_at: item.updated_at ?? '' }) })
      if (crosses.length >= 150) break
    }
    crosses.sort((a, b) => Number(b.ours.some(p => p.qty_on_hand > 0)) - Number(a.ours.some(p => p.qty_on_hand > 0)) ||
      Number(b.supplier.length > 0) - Number(a.supplier.length > 0))
    return { query, crosses, pending: omega === 'pending' || (!crosses.length && !this.enabled()),
      ...(omega === 'failed' ? { incomplete: true } : {}) }
  }
}
