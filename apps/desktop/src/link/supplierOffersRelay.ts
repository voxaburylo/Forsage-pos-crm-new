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
export const SUPPLIER_OFFERS_KINDS = ['search', 'crosses', 'details', 'by-barcode'] as const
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

export interface SupplierOffersRelayDeps {
  handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => void
  session: () => { id: string; role: string }
  isMainTill: () => boolean
  link: () => { available: () => boolean; assistant: (input: { method: string; path: string; role: string; staffId?: string }) => Promise<RelayAnswer> }
  copy?: () => SupplierPriceCopyReader | null
  now?: () => number
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

/** Скільки чекаємо сервер, перш ніж відповісти з копії (екран чекає 10 с — відповідь має встигнути раніше). */
export const LIVE_BUDGET_MS = 6_000
/** Після обриву зв'язку стільки часу відповідаємо одразу з копії, не чекаючи сервер на кожен запит. */
export const OFFLINE_HOLD_MS = 60_000

const TIMED_OUT = Symbol('timed-out')

/** null — цим шляхом піти не можна (не головний ПК або в нього ще немає ключа зв'язку): екран працює по-старому. */
export function registerSupplierOffersRelay(deps: SupplierOffersRelayDeps): void {
  const now = deps.now ?? Date.now
  let offlineUntil = 0
  deps.handle(SUPPLIER_OFFERS_CHANNEL, async (_event, input) => {
    const session = deps.session()
    const path = supplierOffersPath(input)
    if (!path) throw new Error('Некоректний запит до товарів постачальників')
    if (!deps.isMainTill() || !deps.link().available()) return null
    const live = () => deps.link().assistant({ method: 'GET', path, role: session.role, staffId: session.id })
    const request = input as { kind: string; q: string }
    // Без інтернету з копії відповідає лише пошук за номером; кроси, опис і штрихкод — як були (потрібен сервер).
    const fromCopy = (): RelayAnswer | null => {
      if (request.kind !== 'search') return null
      const found = deps.copy?.()?.search(request.q.trim(), session.role) ?? null
      return found ? { status: 200, content_type: 'application/json', text: JSON.stringify({ data: found.offers, copy: { at: found.at } }) } : null
    }
    if (request.kind !== 'search' || !deps.copy?.()) return live()
    if (now() < offlineUntil) { const copied = fromCopy(); if (copied) return copied }
    let timer: unknown = null
    const budget = new Promise<typeof TIMED_OUT>(resolve => { timer = (deps.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => resolve(TIMED_OUT), LIVE_BUDGET_MS) })
    const asked = live()
    // Якщо відповіли з копії раніше, пізня помилка сервера нікому не потрібна — але й «необробленою» лишатись не має.
    asked.catch(() => undefined)
    try {
      const answer = await Promise.race([asked, budget])
      if (answer === TIMED_OUT) {
        const copied = fromCopy()
        if (!copied) return await asked
        // Сервер мовчить (інтернет «є», але не працює): наступну хвилину не змушуємо чекати по 6 с на кожен номер.
        offlineUntil = now() + OFFLINE_HOLD_MS
        return copied
      }
      // Сервер відповів, але сам не зміг (5xx) — теж беремо копію; відмову (4xx) і звичайну відповідь віддаємо як є.
      if (answer.status >= 500) return fromCopy() ?? answer
      // 07.12.2026 (власник: «постачальників більше не видно»): Vercel призупинив сервер і на кожен запит відповідає 402
      // DEPLOYMENT_DISABLED. Це не відмова в правах, а «сервера немає» — відповідає копія, і хвилину сервер не чекаємо.
      if (answer.status === 402) {
        const copied = fromCopy()
        if (!copied) return answer
        offlineUntil = now() + OFFLINE_HOLD_MS
        return copied
      }
      offlineUntil = 0
      return answer
    } catch (error) {
      // Зв'язку немає: відповідаємо з копії й хвилину не чекаємо сервер на кожен запит.
      const copied = fromCopy()
      if (!copied) throw error
      offlineUntil = now() + OFFLINE_HOLD_MS
      return copied
    } finally { if (timer !== null) (deps.clearTimer ?? (clearTimeout as (handle: unknown) => void))(timer) }
  })
}
