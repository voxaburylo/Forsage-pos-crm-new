/**
 * Товари постачальників (Омега, GPL) для бланка замовлення — з ПК менеджера через головний ПК (30.11.2026).
 *
 * Слово власника: «додавали крос-номери, але в замовленні вони не працюють». Причина: замовлення оформлює менеджер
 * на ПК менеджера, а там немає ні входу в хмару, ні ключа зв'язку — запит до бази постачальників не мав чим піти,
 * і бланк мовчки показував «постачальників зараз не видно». Запит помічника ключем головного ПК
 * (`desktop:link:assistant`) через мережу свідомо закритий: він широкий (чат, сайт, ключі постачальників).
 *
 * Тому окрема вузька команда: лише ЧИТАННЯ трьох адрес — пошук за номером, кроси, опис. Вона не починається з
 * `desktop:link:`, тож ПК менеджера передає її головному ПК звичайним шляхом локальної мережі; головний ПК питає сервер
 * своїм ключем і з роллю того працівника, що працює на ПК менеджера (закупку сервер віддає лише тим, кому можна).
 * З вебу команда закрита (у вебі є свій вхід) — див. webRpcChannels.ts і tillRpcService.ts на сервері.
 */
export const SUPPLIER_OFFERS_CHANNEL = 'desktop:supplier-offers:get'
// 04.12.2026: by-barcode — заводський штрихкод з коробки → артикул постачальника (збірка замовлень сканером).
// 26.12.2026: barcode-price — той самий штрихкод у приході → товар Автотехнікса з ціною (supplierDirect/barcodePrice.ts).
export const SUPPLIER_OFFERS_KINDS = ['search', 'crosses', 'details', 'by-barcode', 'barcode-price'] as const
/** Види, на які головний ПК уміє відповісти сам, зі своїх прайсів. */
const LOCAL_KINDS: readonly string[] = ['by-barcode', 'crosses', 'barcode-price']
export type SupplierOffersKind = typeof SUPPLIER_OFFERS_KINDS[number]

/** Адреса на сервері для запиту; null — запит некоректний (чужий вид, порожній чи задовгий текст). */
export function supplierOffersPath(input: unknown): string | null {
  const value = input as { kind?: unknown; q?: unknown } | null
  if (!value || typeof value.kind !== 'string' || typeof value.q !== 'string') return null
  if (!(SUPPLIER_OFFERS_KINDS as readonly string[]).includes(value.kind)) return null
  const q = value.q.trim()
  if (!q || q.length > 80) return null
  // encodeURIComponent лишає ! ' ( ) * — кодуємо й їх, щоб адреса складалась лише з дозволених знаків.
  const encoded = encodeURIComponent(q).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())
  if (encoded.length > 240) return null
  return '/supplier-offers/' + value.kind + '?q=' + encoded
}

type RelayAnswer = { status: number; content_type: string; text: string }

/**
 * 04.12.2026 (власник: «номенклатура має підтягуватись без інтернету із завантаженого прайса»): копія прайсів на
 * головному ПК (supplierCopy/). search — пошук у копії за тим самим запитом; null — копії ще немає.
 */
export interface SupplierPriceCopyReader {
  search: (query: string, role: string) => { offers: unknown[]; at: string | null } | null
}

/**
 * 07.12.2026 (пакет 181, «програми повинні працювати напряму без версель»): живий пошук постачальника самим головним ПК
 * (supplierDirect/liveSearch.ts). null — доступу немає чи не встигли; [] — постачальник відповів, що нічого немає.
 */
export interface SupplierDirectReader {
  search: (query: string, role: string, timeoutMs: number) => Promise<Array<{ supplier: string; external_id: string }> | null>
}

export interface SupplierOffersRelayDeps {
  handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => void
  session: () => { id: string; role: string }
  isMainTill: () => boolean
  link: () => { available: () => boolean; assistant: (input: { method: string; path: string; role: string; staffId?: string }) => Promise<RelayAnswer> }
  copy?: () => SupplierPriceCopyReader | null
  direct?: () => SupplierDirectReader | null
  preferLocal?: () => boolean
  localLookup?: (kind: string, query: string, role: string, staffId: string) => Promise<unknown>
  now?: () => number
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

/** Скільки чекаємо сервер, перш ніж відповісти з копії (екран чекає 10 с — відповідь має встигнути раніше). */
export const LIVE_BUDGET_MS = 6_000
/** Уся відповідь (сервер + живий пошук головного ПК) — не довше цього, щоб екран із 10 с встиг її отримати. */
export const ANSWER_BUDGET_MS = 9_000
/** Живий пошук самого головного ПК — не довше (як і в сервера: вхід + пошук Автотехнікса за 7 с). */
export const DIRECT_BUDGET_MS = 7_000
/** Після обриву зв'язку стільки часу відповідаємо одразу з копії, не чекаючи сервер на кожен запит. */
export const OFFLINE_HOLD_MS = 60_000

const TIMED_OUT = Symbol('timed-out')

/** Копія + живі рядки: живий замінює той самий рядок копії (постачальник + код), нові — додаються; найбільше 30, як у сервера. */
export function mergeLiveOffers(copy: readonly unknown[], live: ReadonlyArray<{ supplier: string; external_id: string }>): unknown[] {
  const key = (offer: unknown) => { const row = offer as { supplier?: unknown; external_id?: unknown } | null; return String(row?.supplier ?? '') + '|' + String(row?.external_id ?? '') }
  const fresh = new Map(live.map(offer => [key(offer), offer]))
  const inCopy = new Set(copy.map(key))
  return [...copy.map(offer => fresh.get(key(offer)) ?? offer), ...live.filter(offer => !inCopy.has(key(offer)))].slice(0, 30)
}

/** null — цим шляхом піти не можна (не головний ПК; без ключа звʼязку — нічого не знайшлось у копії): екран працює по-старому. */
export function registerSupplierOffersRelay(deps: SupplierOffersRelayDeps): void {
  const now = deps.now ?? Date.now
  let offlineUntil = 0
  deps.handle(SUPPLIER_OFFERS_CHANNEL, async (_event, input) => {
    const session = deps.session()
    const path = supplierOffersPath(input)
    if (!path) throw new Error('Некоректний запит до товарів постачальників')
    if (!deps.isMainTill()) return null
    const live = () => deps.link().assistant({ method: 'GET', path, role: session.role, staffId: session.id })
    const request = input as { kind: string; q: string }
    const startedAt = now()
    // Картки, кроси та штрихкоди можна отримати з локальних прайсів.
    // 07.12.2026 (пакет 181): до копії додається живий пошук самого головного ПК (Автотехнікс його доступом) — у межах
    // часу, що лишився від 9 с (сервер міг уже з'їсти 6 с, поки мовчав).
    let hasHits = false
    const lookup = async (): Promise<RelayAnswer | null> => {
      if (request.kind !== 'search') {
        if (!deps.localLookup || !LOCAL_KINDS.includes(request.kind)) return null
        const data = await deps.localLookup(request.kind, request.q.trim(), session.role, session.id).catch(() => null)
        const result = data as { crosses?: unknown[]; articles?: unknown[]; offers?: unknown[] } | null
        hasHits = Boolean((request.kind === 'crosses' ? result?.crosses : request.kind === 'barcode-price' ? result?.offers : result?.articles)?.length)
        return data ? { status: 200, content_type: 'application/json', text: JSON.stringify({ data }) } : null
      }
      const found = deps.copy?.()?.search(request.q.trim(), session.role) ?? null
      const budget = Math.min(DIRECT_BUDGET_MS, ANSWER_BUDGET_MS - (now() - startedAt))
      const search = (deps.direct?.()?.search(request.q.trim(), session.role, budget) ?? Promise.resolve(null)).catch(() => null)
      // Give direct APIs a short head start. A late response still updates the local catalogue.
      let timeout: ReturnType<typeof setTimeout> | undefined
      const fresh = deps.preferLocal?.() && found?.offers.length
        ? await Promise.race([search, new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), 950) })])
        : await search
      clearTimeout(timeout)
      if (!found && !fresh) return null
      const offers = fresh ? mergeLiveOffers(found?.offers ?? [], fresh) : found!.offers
      hasHits = offers.length > 0
      return { status: 200, content_type: 'application/json', text: JSON.stringify({ data: offers, copy: { at: found?.at ?? null } }) }
    }
    // 07.12.2026 (перевірка на копії каси на прохання власника «чи приходять артикули від усіх постачальників»): без ключа
    // зв'язку з сервером (ще не виданий або сервер його відхилив) копію прайсів раніше не питали зовсім — бланк писав
    // «Постачальників зараз не видно», хоча копія лежала на диску. Сервер цим шляхом не спитати, але копія й живий пошук є.
    // Retain an empty result for offline use without repeating direct lookups on timeout.
    let local: Promise<RelayAnswer | null> | undefined
    const fromCopy = () => local ??= lookup()
    if (deps.preferLocal?.() && request.kind !== 'details') {
      const result = await fromCopy()
      if (hasHits) return result
    }
    if (!deps.link().available()) return fromCopy()
    if (request.kind === 'search' ? (!deps.copy?.() && !deps.direct?.()) :
        (!deps.localLookup || !LOCAL_KINDS.includes(request.kind))) return live()
    if (now() < offlineUntil) { const copied = await fromCopy(); if (copied) return copied }
    let timer: unknown = null
    const budget = new Promise<typeof TIMED_OUT>(resolve => { timer = (deps.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => resolve(TIMED_OUT), Math.max(0, Math.min(LIVE_BUDGET_MS, ANSWER_BUDGET_MS - (now() - startedAt)))) })
    const asked = live()
    // Якщо відповіли з копії раніше, пізня помилка сервера нікому не потрібна — але й «необробленою» лишатись не має.
    asked.catch(() => undefined)
    try {
      const answer = await Promise.race([asked, budget])
      if (answer === TIMED_OUT) {
        const copied = await fromCopy()
        if (!copied) return await asked
        // Сервер мовчить (інтернет «є», але не працює): наступну хвилину не змушуємо чекати по 6 с на кожен номер.
        offlineUntil = now() + OFFLINE_HOLD_MS
        return copied
      }
      // Сервер відповів, але сам не зміг (5xx) — теж беремо копію; відмову (4xx) і звичайну відповідь віддаємо як є.
      if (answer.status >= 500) return (await fromCopy()) ?? answer
      // 07.12.2026 (власник: «постачальників більше не видно»): Vercel призупинив сервер і на кожен запит відповідає 402
      // DEPLOYMENT_DISABLED. Це не відмова в правах, а «сервера немає» — відповідає копія, і хвилину сервер не чекаємо.
      if (answer.status === 402) {
        const copied = await fromCopy()
        if (!copied) return answer
        offlineUntil = now() + OFFLINE_HOLD_MS
        return copied
      }
      offlineUntil = 0
      return answer
    } catch (error) {
      // Зв'язку немає: відповідаємо з копії й хвилину не чекаємо сервер на кожен запит.
      const copied = await fromCopy()
      if (!copied) throw error
      offlineUntil = now() + OFFLINE_HOLD_MS
      return copied
    } finally { if (timer !== null) (deps.clearTimer ?? (clearTimeout as (handle: unknown) => void))(timer) }
  })
}
