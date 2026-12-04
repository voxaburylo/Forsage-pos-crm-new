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

export interface SupplierOffersRelayDeps {
  handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => void
  session: () => { id: string; role: string }
  isMainTill: () => boolean
  link: () => { available: () => boolean; assistant: (input: { method: string; path: string; role: string; staffId?: string }) => Promise<{ status: number; content_type: string; text: string }> }
}

/** null — цим шляхом піти не можна (не головний ПК або в нього ще немає ключа зв'язку): екран працює по-старому. */
export function registerSupplierOffersRelay(deps: SupplierOffersRelayDeps): void {
  deps.handle(SUPPLIER_OFFERS_CHANNEL, async (_event, input) => {
    const session = deps.session()
    const path = supplierOffersPath(input)
    if (!path) throw new Error('Некоректний запит до товарів постачальників')
    if (!deps.isMainTill() || !deps.link().available()) return null
    return deps.link().assistant({ method: 'GET', path, role: session.role, staffId: session.id })
  })
}
