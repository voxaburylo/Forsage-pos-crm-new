import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'

/**
 * 04.12.2026, слово власника: «артикули також підставляти від постачальників усіх. Якщо цей штрихкод належить номеру
 * SACHS — артикул у нас саксівський; внутрішні коди нам не потрібні, ми ними не користуємося».
 *
 * Головний ПК раз на добу забирає з сервера для НАШИХ карток, привʼязаних до товарів постачальників, артикул
 * виробника й заводський штрихкод (server/src/services/supplierCardCodes.ts) і записує їх звичайним збереженням картки.
 *
 * Що міняємо:
 *  - ВНУТРІШНІЙ артикул (4–6 цифр, як «78335», або «AUTO-…») чи порожній → артикул виробника («JBJ146»).
 *    Старий цифровий артикул лишається крос-номером картки — пошук за ним працює й далі;
 *  - ВНУТРІШНІЙ штрихкод програми (2 і ще 12 цифр, з наклейок) чи порожній → заводський код.
 * Справжній артикул чи заводський код, що вже стоїть у картці, не чіпаємо. У товару лише один штрихкод (правило
 * власника від 03.12): код, який тримає інша картка, програма не дасть записати — таку картку пропускаємо.
 */
export const CARD_CODES_DONE_KEY = 'forsage:supplier-card-codes:done-at'
export const CARD_CODES_AFTER_KEY = 'forsage:supplier-card-codes:after'
export const OLD_SKU_SOURCE = 'Старий артикул програми'
const DAY_MS = 24 * 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CardCodes { program_product_id: string; number: string | null; brand: string | null; barcode: string | null }
export interface CardCodesPage { cards: CardCodes[]; next_after: string | null }
export interface CardNow { sku: string | null; barcode: string | null }
export interface CardCodeChange { sku?: string; barcode?: string; oldSku?: string }

const key = (value: unknown) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')

/** Внутрішній артикул програми: порожній, 4–6 цифр або «AUTO-…». */
export function isInternalSku(sku: unknown): boolean {
  const value = String(sku ?? '').trim()
  return !value || /^[0-9]{4,6}$/.test(value) || /^AUTO-/i.test(value)
}
/** Внутрішній штрихкод програми (наклейки): порожній або 2 і ще 12 цифр. */
export function isInternalBarcode(barcode: unknown): boolean {
  const value = String(barcode ?? '').trim()
  return !value || /^2[0-9]{12}$/.test(value)
}
/** Заводський код: 8–14 цифр і не внутрішній магазинний (EAN-13 на «2»). */
export function isFactoryBarcode(barcode: unknown): boolean {
  const value = String(barcode ?? '').trim()
  return /^[0-9]{8,14}$/.test(value) && !/^2[0-9]{12}$/.test(value)
}

/** Що записати в картку; null — нічого. */
export function cardCodeChange(card: CardNow, offer: { number: string | null; barcode: string | null }): CardCodeChange | null {
  const change: CardCodeChange = {}
  const number = String(offer.number ?? '').trim()
  if (number && number.length <= 64 && key(number).length >= 3 && isInternalSku(card.sku) && key(number) !== key(card.sku)) {
    change.sku = number
    const old = String(card.sku ?? '').trim()
    if (/^[0-9]{4,6}$/.test(old)) change.oldSku = old
  }
  const barcode = String(offer.barcode ?? '').trim()
  if (isFactoryBarcode(barcode) && isInternalBarcode(card.barcode) && barcode !== String(card.barcode ?? '').trim()) change.barcode = barcode
  return change.sku || change.barcode ? change : null
}

export interface CardCodeImportDeps {
  list: (after: string | null) => Promise<unknown>
  card: (id: string) => Promise<CardNow | null>
  save: (id: string, patch: { sku?: string; barcode?: string }) => Promise<unknown>
  keepOldSku: (id: string, oldSku: string) => Promise<unknown>
  read: (name: string) => string | null
  write: (name: string, value: string | null) => void
  now: () => number
}
export interface CardCodeImportResult { checked: number; skus: number; barcodes: number; failed: number; finished: boolean; skipped: boolean }

export function cleanCardCodesPage(raw: unknown): CardCodesPage {
  const value = (raw ?? {}) as Partial<CardCodesPage>
  const cards = (Array.isArray(value.cards) ? value.cards : []).filter((card): card is CardCodes =>
    Boolean(card) && typeof card.program_product_id === 'string' && UUID.test(card.program_product_id))
    .map(card => ({ program_product_id: card.program_product_id, number: typeof card.number === 'string' ? card.number : null,
      brand: typeof card.brand === 'string' ? card.brand : null, barcode: typeof card.barcode === 'string' ? card.barcode : null }))
  const next = typeof value.next_after === 'string' && UUID.test(value.next_after) ? value.next_after : null
  return { cards, next_after: next }
}

/**
 * Один прохід: до maxPages порцій. Довгий список іде кількома годинними проходами (курсор памʼятається), повний
 * прохід — не частіше разу на добу. Збій однієї картки не зупиняє інші: наступна доба повторить.
 */
export async function importSupplierCardCodes(deps: CardCodeImportDeps, maxPages = 10): Promise<CardCodeImportResult> {
  const result: CardCodeImportResult = { checked: 0, skus: 0, barcodes: 0, failed: 0, finished: false, skipped: false }
  let after = deps.read(CARD_CODES_AFTER_KEY)
  if (after && !UUID.test(after)) after = null
  const doneAt = Date.parse(deps.read(CARD_CODES_DONE_KEY) ?? '')
  if (!after && Number.isFinite(doneAt) && deps.now() - doneAt < DAY_MS) return { ...result, skipped: true }
  for (let page = 0; page < maxPages; page += 1) {
    const { cards, next_after } = cleanCardCodesPage(await deps.list(after))
    for (const offer of cards) {
      result.checked += 1
      try {
        const card = await deps.card(offer.program_product_id)
        const change = card ? cardCodeChange(card, offer) : null
        if (!change) continue
        // Окремо: штрихкод може бути зайнятий іншою карткою, а артикул — ні (і навпаки).
        if (change.barcode) { try { await deps.save(offer.program_product_id, { barcode: change.barcode }); result.barcodes += 1 } catch { result.failed += 1 } }
        if (change.sku) {
          try {
            await deps.save(offer.program_product_id, { sku: change.sku }); result.skus += 1
            if (change.oldSku) await deps.keepOldSku(offer.program_product_id, change.oldSku).catch(() => undefined)
          } catch { result.failed += 1 }
        }
      } catch { result.failed += 1 }
    }
    if (!next_after) {
      deps.write(CARD_CODES_AFTER_KEY, null)
      deps.write(CARD_CODES_DONE_KEY, new Date(deps.now()).toISOString())
      result.finished = true
      return result
    }
    after = next_after
    deps.write(CARD_CODES_AFTER_KEY, after)
  }
  return result
}

export function canImportSupplierCardCodes(): boolean {
  const bridge = desktopBridge()
  return isDesktopRuntime() && Boolean(bridge?.link?.assistant && bridge.catalog?.findById && bridge.catalog?.saveProduct && bridge.catalog?.changeCrossNumbers)
}

/** Прохід справжніми засобами програми на головному ПК. */
export async function runSupplierCardCodeImport(): Promise<CardCodeImportResult | null> {
  const bridge = desktopBridge()
  const send = bridge?.link?.assistant, catalog = bridge?.catalog
  if (!canImportSupplierCardCodes() || !send || !catalog?.findById) return null
  const { productApi } = await import('./productApi')
  return importSupplierCardCodes({
    list: async after => {
      const answer = await send({ method: 'GET', path: '/supplier-card-codes' + (after ? '?after=' + after : '') })
      if (!answer) throw new Error('Звʼязок головного ПК не налаштовано')
      const parsed = JSON.parse(answer.text) as { data?: unknown; error?: { message?: string } }
      if (answer.status !== 200) throw new Error(parsed?.error?.message || 'Сервер не віддав артикули (код ' + answer.status + ')')
      return parsed.data
    },
    card: async id => {
      const product = await catalog.findById!(id) as { sku?: string | null; barcode?: string | null } | null
      return product ? { sku: product.sku ?? null, barcode: product.barcode ?? null } : null
    },
    save: (id, patch) => productApi.update(id, patch),
    keepOldSku: (id, oldSku) => productApi.addCrossNumbers(id, [{ number: oldSku, brand: null }], OLD_SKU_SOURCE),
    read: name => { try { return localStorage.getItem(name) } catch { return null } },
    write: (name, value) => { try { if (value == null) localStorage.removeItem(name); else localStorage.setItem(name, value) } catch { /* наступний прохід повторить */ } },
    now: () => Date.now(),
  })
}
