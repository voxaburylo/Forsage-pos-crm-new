import { randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'
import { DEFAULT_TENANT_ID, type LocalProductUpsert } from '../db/localTypes'
import { LocalCatalogRepository } from './catalogRepository'
import { LocalSupplyRepository } from './supplyRepository'
import { assertDocumentRevision, requireDocumentRevision } from './documentRevision'
import { idempotentMutation } from './idempotentMutation'
import { captureSupplyWriteState } from './supplyWriteSafety'
import { checkedSupplyMoney, checkedUnitPrice, normalizeSupplyItem, checkedAiSupplyUnit } from './supplyValidation'
import { AiInvoiceMatcher, invoiceBrand, rememberConfirmedSku, rememberInvoiceProductName, rememberUnitEquivalence } from './aiInvoiceIdentity'
import { receivingLineReason } from '../diagnostics/receivingReasons'
import { linkedRowRenameMessage, linkedRowRenamesCard } from './receivingRenameGuard'

export interface ReceivingProductBase {
  name: string; sku: string; barcode: string | null; category_id: string | null
  storage_bin: string | null; retail_price: number; photo_url: string | null
}
export interface ReceivingLine {
  client_key: string; product_id?: string; is_new?: boolean
  product_name: string; sku: string; barcode?: string | null; unit?: string
  qty: number; purchase_price: number; retail_price: number; total?: number
  category_id?: string | null; storage_bin?: string | null; photo_url?: string | null
  product_base?: ReceivingProductBase
  manual_retail?: { product_id: string | null; price: number }
  ai_review?: { source: Record<string, unknown>; choice?: string }
  ai_category_name?: string
}
export interface ReceivingCommitInput {
  repeat_confirmation?: string
  operation_id: string; invoice_id: string; expected_revision?: string
  tenant_id?: string; user_id?: string | null; supplier_id: string
  invoice_number?: string | null; notes?: string | null; items: ReceivingLine[]
  payments: Array<{ amount: number; payment_method: 'cash' | 'card' | 'transfer'
    fund_source: 'cashbox' | 'owner_funds' | 'bank_account' | 'business_card' | 'supplier_advance'
    shift_id?: string | null; note?: string | null }>
}
const clean = (value: unknown) => String(value ?? '').trim()
const nullable = (value: unknown) => clean(value) || null
const skuKey = (value: unknown) => clean(value).normalize('NFKC').toLocaleUpperCase('uk-UA')
const nameKey = (value: unknown) => clean(value).normalize('NFKC').toLocaleLowerCase('uk-UA').replace(/\s+/g, ' ')
const barcodeKey = (value: unknown) => clean(value).replace(/[\s\-._/]+/g, '')
const fields = ['name', 'sku', 'barcode', 'category_id', 'storage_bin', 'retail_price', 'photo_url'] as const
/** Зрозуміла причина конфлікту картки: яке поле, що в картці зараз і що в накладній. */
export function receivingCardConflictMessage(field: string, current: unknown, desired: unknown): string {
  const labels: Record<string, string> = { name: 'назва', sku: 'артикул', barcode: 'штрихкод', category_id: 'папка',
    storage_bin: 'комірка', photo_url: 'фото', retail_price: 'ціна продажу' }
  const show = (value: unknown) => value === null || value === undefined || value === '' ? 'порожньо' : String(value)
  return `Картка товару змінилася, поки накладна була відкрита: ${labels[field] ?? field} в картці зараз «${show(current)}», `
    + `у накладній «${show(desired)}». Виберіть товар у рядку ще раз, щоб звірити.`
}

function productFields(row: any): ReceivingProductBase {
  return { name: clean(row.name), sku: clean(row.sku), barcode: nullable(row.barcode),
    category_id: nullable(row.category_id), storage_bin: nullable(row.storage_bin),
    retail_price: Number(row.retail_price), photo_url: nullable(row.photo_url) }
}
function productInput(row: any): LocalProductUpsert {
  return { id: row.id, tenant_id: row.tenant_id, sku: row.sku, name: row.name, barcode: row.barcode,
    brand_id: row.brand_id, category_id: row.category_id, unit: row.unit,
    purchase_price: row.purchase_price, retail_price: row.retail_price, qty_on_hand: row.qty_on_hand,
    reorder_point: row.reorder_point, notes: row.notes, storage_bin: row.storage_bin,
    photo_url: row.photo_url, core_deposit_amount: row.core_deposit_amount,
    is_active: Boolean(row.is_active), is_service: Boolean(row.is_service),
    is_favorite: Boolean(row.is_favorite), requires_core_return: Boolean(row.requires_core_return),
    specs: JSON.parse(row.specs_json || '{}') }
}
function lineFailure(index: number, message: string): never {
  // Retain the row index across Electron error localization, without raw SQL.
  // The reason code is safe for the problem log; the text with names stays with the cashier.
  throw new Error(`RECEIVING_LINE:${index}:${receivingLineReason(message)}: Рядок ${index + 1}: ${message}`)
}
/** A failure after the rows were checked: name the step, keep the original error for the cashier. */
function atStep<T>(step: 'invoice-save' | 'payment' | 'posting', run: () => T): T {
  try { return run() }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.startsWith('RECEIVING_') || message.includes('DOCUMENT_CONFLICT')) throw error
    throw new Error(`RECEIVING_STEP:${step}: ${message}`)
  }
}
/**
 * Two different goods in one invoice must not share a barcode or SKU: posting would silently
 * add the second row to the first card. The same goods repeated on two rows stay allowed.
 */
export function findInvoiceIdentifierConflict(items: ReceivingLine[]): { index: number; other: number; field: 'barcode' | 'sku'; value: string } | null {
  const seen = { barcode: new Map<string, number>(), sku: new Map<string, number>() }
  const sameGoods = (a: ReceivingLine, b: ReceivingLine) => a.product_id && b.product_id
    ? a.product_id === b.product_id : nameKey(a.product_name) === nameKey(b.product_name)
  for (const [index, line] of items.entries()) {
    for (const field of ['barcode', 'sku'] as const) {
      const key = field === 'barcode' ? barcodeKey(line.barcode) : skuKey(line.sku)
      if (!key) continue
      const other = seen[field].get(key)
      if (other !== undefined && !sameGoods(items[other], line)) return { index, other, field, value: clean(line[field]) }
      if (other === undefined) seen[field].set(key, index)
    }
  }
  return null
}

/**
 * 24.11.2026 (накладна власника: «Фильтр салона» KCF-8113 і угольний KCF-8113-C лягли в ОДНУ картку):
 * два рядки з тією самою карткою, але різними артикулами чи штрихкодами — це два різні товари, привʼязані помилково.
 * Раніше проведення падало на другому рядку з «Картка товару змінилася, поки накладна була відкрита», а на першому —
 * «Артикул або штрихкод уже зайнятий»: причину було не зрозуміти. Той самий товар у двох рядках (однакові коди) дозволено.
 */
export function findSameCardConflict(items: ReceivingLine[]): { index: number; other: number; field: 'barcode' | 'sku'; value: string; otherValue: string } | null {
  const first = new Map<string, number>()
  for (const [index, line] of items.entries()) {
    const id = clean(line.product_id)
    if (!id) continue
    const other = first.get(id)
    if (other === undefined) { first.set(id, index); continue }
    for (const field of ['sku', 'barcode'] as const) {
      const [mine, theirs] = field === 'barcode' ? [barcodeKey(line.barcode), barcodeKey(items[other].barcode)] : [skuKey(line.sku), skuKey(items[other].sku)]
      if (mine && theirs && mine !== theirs) return { index, other, field, value: clean(line[field]), otherValue: clean(items[other][field]) }
    }
  }
  return null
}
export const sameCardConflictText = (index: number, other: number, field: 'barcode' | 'sku', mine: string, theirs: string) =>
  `Рядки ${other + 1} і ${index + 1} привʼязані до однієї картки, але ${field === 'barcode' ? 'штрихкоди' : 'артикули'} в них різні: «${theirs}» і «${mine}». `
  + 'Якщо це різні товари — у цьому рядку приберіть вибрану картку (новий товар) або виберіть іншу; якщо той самий — зробіть однаковими.'

/** One outer BEGIN IMMEDIATE covers cards, document, split payments, stock and receipt. */
export function commitReceiving(db: LocalDatabase, input: ReceivingCommitInput): any {
  if (!input || !clean(input.operation_id) || !clean(input.invoice_id)) throw new Error('Відсутній ідентифікатор приймання')
  const tenant = input.tenant_id ?? DEFAULT_TENANT_ID
  const supply = new LocalSupplyRepository(db, { requireSupplier: true })
  // The confirmation is transient. A lost reply must still replay the original operation.
  const { repeat_confirmation, ...payload } = input
  const result = idempotentMutation(db, 'receiving:' + tenant, input.operation_id, payload, () => {
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 5000) throw new Error('Перевірте кількість рядків накладної (1–5000)')
    if (!Array.isArray(input.payments) || input.payments.length > 2) throw new Error('Некоректний поділ оплати')
    if (!db.prepare('SELECT id FROM suppliers WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL AND is_active = 1').get(input.supplier_id, tenant))
      throw new Error('Оберіть актуального постачальника')
    const exists = db.prepare('SELECT id FROM supply_invoices WHERE id = ? AND tenant_id = ?').get(input.invoice_id, tenant)
    if (exists) {
      const invoice = supply.getInvoice(input.invoice_id, tenant)
      assertDocumentRevision(invoice.edit_revision, requireDocumentRevision(input.expected_revision), 'Накладна')
      if (invoice.status !== 'draft') throw new Error('DOCUMENT_CONFLICT: Накладну вже проведено або скасовано. Звірте документ; повторного приходу немає.')
    } else if (input.expected_revision) throw new Error('DOCUMENT_CONFLICT: Накладну вже видалено. Правки не записано.')
    // Never trust a green/red UI snapshot: recheck the current catalog within the transaction.
    const aiLines = input.items.map((line,index) => ({ line,index })).filter(entry => entry.line.ai_review)
    if (aiLines.length) {
      const matcher = new AiInvoiceMatcher(db, tenant)
      const raws = aiLines.map(({line}) => ({ ...line.ai_review!.source,
        name: line.product_name, source_name: line.product_id ? line.ai_review!.source.source_name ?? line.ai_review!.source.name : line.product_name,
        sku: line.sku, barcode: line.barcode || (line.product_id ? '' : line.ai_review!.source.barcode ?? ''), unit: line.unit, qty: line.qty,
        purchase_price_uah: line.purchase_price / 100, match_choice: line.product_id || line.ai_review!.choice || '' }))
      const previews = matcher.previewRows(raws)
      aiLines.forEach(({line,index},i) => {
        if (previews[i].validation_errors?.length) lineFailure(index, previews[i].validation_errors!.join(' '))
        try {
          const match = matcher.resolve(raws[i])
          if (match.product_id && match.product_id !== line.product_id) lineFailure(index, 'Знайдено наявну картку. Дочекайтеся автоматичного зіставлення або відскануйте штрихкод.')
        } catch (error) {
          if ((error as Error).message.startsWith('RECEIVING_LINE:')) throw error
          lineFailure(index, (error as Error).message)
        }
      })
    }
    const keys = new Set<string>()
    input.items.forEach((line, i) => {
      if (line.manual_retail != null) {
        if (line.manual_retail.price !== line.retail_price || line.manual_retail.product_id !== (line.product_id ?? null))
          lineFailure(i, 'Товар або ціна змінилися. Перевірте рядок і введіть ціну ще раз.')
        if (!(line.retail_price > 0) || line.retail_price < line.purchase_price)
          lineFailure(i, 'Вкажіть додатну ціну продажу не нижчу за закупку.')
      }
      if (!clean(line.client_key) || keys.has(line.client_key)) lineFailure(i, 'Некоректний ідентифікатор рядка')
      keys.add(line.client_key)
      try { normalizeSupplyItem({ id: line.client_key, product_id: line.product_id || 'new', qty: line.qty, purchase_price: line.purchase_price, total: line.total }); checkedUnitPrice(line.retail_price, 'Ціна продажу') }
      catch (error) { lineFailure(i, (error as Error).message) }
      if (!clean(line.product_name)) lineFailure(i, 'Вкажіть назву товару')
      if (nullable(line.category_id) && !db.prepare('SELECT id FROM categories WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL').get(line.category_id!, tenant))
        lineFailure(i, 'Категорію видалено. Виберіть актуальну категорію.')
    })
    const sameCard = findSameCardConflict(input.items)
    if (sameCard) lineFailure(sameCard.index, sameCardConflictText(sameCard.index, sameCard.other, sameCard.field, sameCard.value, sameCard.otherValue))
    const conflict = findInvoiceIdentifierConflict(input.items)
    if (conflict) lineFailure(conflict.index, `${conflict.field === 'barcode' ? 'Штрихкод' : 'Артикул'} «${conflict.value}» вже є в рядку ${conflict.other + 1} `
      + 'з іншим товаром. Виправте штрихкод/артикул в одному з рядків або виберіть ту саму картку.')
    for (const payment of input.payments) {
      if (checkedSupplyMoney(payment.amount, 'Сума оплати') <= 0
        || !['cash', 'card', 'transfer'].includes(payment.payment_method)
        || !['cashbox', 'owner_funds', 'bank_account', 'business_card', 'supplier_advance'].includes(payment.fund_source)) throw new Error('Некоректна оплата постачальнику')
    }
    const catalog = new LocalCatalogRepository(db)
    // Exact indexes: no fuzzy search, deleted-card bridges or result limits.
    const products = db.prepare('SELECT * FROM products WHERE tenant_id = ? AND deleted_at IS NULL').all(tenant) as any[]
    const archivedSkus = new Map((db.prepare('SELECT sku, name FROM products WHERE tenant_id = ? AND deleted_at IS NOT NULL').all(tenant) as Array<{ sku: string; name: string }>).map(row => [skuKey(row.sku), clean(row.name)]))
    const byId = new Map(products.map(row => [row.id as string, row]))
    const bySku = new Map<string, Set<string>>(), byBarcode = new Map<string, Set<string>>(), byName = new Map<string, Set<string>>()
    const index = (map: Map<string, Set<string>>, key: string, id: string) => { if (key) { const ids = map.get(key) ?? new Set(); ids.add(id); map.set(key, ids) } }
    const add = (row: any) => { byId.set(row.id, row); index(bySku, skuKey(row.sku), row.id); index(byBarcode, barcodeKey(row.barcode), row.id); index(byName, nameKey(row.name), row.id) }
    products.forEach(add)
    // 03.12.2026 (власник: «у товару може бути лише один штрихкод»): старі приховані коди карток (не основні) не роблять
    // конфлікту й не тримають рядок — лише допомагають знайти картку для нового рядка без вибраної картки. Картка, що ставить
    // такий код основним, забирає його (catalogBarcodeOwners.ts).
    const byOldBarcode = new Map<string, Set<string>>()
    for (const row of db.prepare(`SELECT b.product_id, b.barcode, b.is_primary FROM product_barcodes b JOIN products p ON p.id = b.product_id AND p.tenant_id = b.tenant_id
      WHERE b.tenant_id = ? AND b.deleted_at IS NULL AND p.deleted_at IS NULL`).all(tenant) as any[]) {
      const main = barcodeKey(byId.get(row.product_id)?.barcode) === barcodeKey(row.barcode) || Number(row.is_primary) === 1
      index(main ? byBarcode : byOldBarcode, barcodeKey(row.barcode), row.product_id)
    }
    const pricesBeforeReceiving = new Map<string, { purchase_price: number; retail_price: number }>()
    const invoiceItems = catalog.withSkuLookupIndex(tenant, () => input.items.map((line, i) => {
      try {
        let identifiers = new Set([...(bySku.get(skuKey(line.sku)) ?? []), ...(byBarcode.get(barcodeKey(line.barcode)) ?? [])])
        if (!identifiers.size && !line.product_id) {
          const old = byOldBarcode.get(barcodeKey(line.barcode))
          if (old?.size === 1) identifiers = new Set(old)
        }
        if (identifiers.size > 1) lineFailure(i, 'Артикул або штрихкод належать різним карткам. Виберіть правильний товар.')
        let product = line.product_id ? byId.get(line.product_id) : undefined
        if (line.product_id && !product) lineFailure(i, 'Вибраний товар видалено. Виберіть актуальну картку.')
        if (product && identifiers.size && !identifiers.has(product.id)) lineFailure(i, 'Введений артикул/штрихкод належить іншому товару. Виберіть його явно.')
        const linked = Boolean(product)
        if (!product && identifiers.size) product = byId.get([...identifiers][0])
        if (!product) {
          const names = byName.get(nameKey(line.product_name))
          // 26.11.2026 (аудит): ця відмова трапилась 55 разів — касир бачив лише «виберіть вручну» й не знав, з чого вибирати.
          // Тепер названо самі картки: артикул, залишок, ціна.
          if (names && names.size > 1) lineFailure(i, 'Є кілька товарів із точною назвою: ' + [...names].slice(0, 4).map(id => {
            const card = byId.get(id)
            const sku = clean(card?.sku) && !/^AUTO-/i.test(clean(card?.sku)) ? 'арт. ' + clean(card?.sku) : 'без артикула'
            return `${sku} (залишок ${Number(card?.qty_on_hand) || 0}, ${((Number(card?.retail_price) || 0) / 100).toFixed(2)} грн)`
          }).join('; ') + (names.size > 4 ? ` і ще ${names.size - 4}` : '') + '. Виберіть потрібну картку пошуком у рядку (за артикулом), а дублі обʼєднайте в «Очищенні номенклатури».')
          if (names?.size === 1) product = byId.get([...names][0])
        }
        if (!product && clean(line.sku) && archivedSkus.has(skuKey(line.sku))) {
          // Очищення дублів лишило видалену картку з кодом постачальника, а товар живе в іншій картці.
          // Пошук накладної вже веде такий код до неї; проведення бере ту саму єдину живу заміну,
          // а не відмовляє і не воскрешає видалену картку.
          const replacement = catalog.findBySku(clean(line.sku), tenant)
          product = replacement ? byId.get(replacement.id) : undefined
          if (!product) lineFailure(i, `Артикул «${clean(line.sku)}» має видалена картка «${archivedSkus.get(skuKey(line.sku)) || 'без назви'}». `
            + 'Виберіть живу картку через пошук у рядку, відновіть видалену в товарах або змініть артикул.')
        }
        let saved: any
        if (product) {
          if (!pricesBeforeReceiving.has(product.id)) pricesBeforeReceiving.set(product.id, {
            purchase_price: product.purchase_price, retail_price: product.retail_price,
          })
          if (!product.is_active || product.is_service) lineFailure(i, 'Товар неактивний або є послугою. Перевірте картку.')
          const current = productFields(product)
          // 03.12.2026: привʼязаний рядок не перетворює чужу картку на інший товар (випадок «змазка → щітка K503»).
          if (linked && linkedRowRenamesCard(current, line)) lineFailure(i, linkedRowRenameMessage(current, line))
          // 08.12.2026, слово власника «Так, заборонити»: накладна НЕ знижує ціну продажу наявної картки ціною за сіткою
          // після зміни закупки чи з імпорту (з 01.11 так знизились 23 картки). 09.12.2026 (PR №175): лише явна правка
          // ціни в рядку саме цієї картки може її знизити. Імпорт і сітка — ні.
          const manual = line.manual_retail != null
          if (manual && !linked && line.retail_price < current.retail_price)
            lineFailure(i, 'Щоб знизити ціну, спочатку виберіть наявну картку товару й перевірте ціну.')
          if (manual && linked && current.retail_price !== line.retail_price && current.retail_price !== line.product_base?.retail_price)
            lineFailure(i, 'Ціну картки вже змінили. Повторно виберіть товар і звірте ціну продажу.')
          const retail = manual ? line.retail_price : Math.max(Number(line.retail_price) || 0, Number(current.retail_price) || 0)
          const desired: ReceivingProductBase = linked ? {
            name: clean(line.product_name), sku: clean(line.sku) || current.sku,
            barcode: nullable(line.barcode) || current.barcode, category_id: nullable(line.category_id),
            storage_bin: nullable(line.storage_bin), retail_price: retail,
            photo_url: nullable(line.photo_url) || current.photo_url,
          // 26.12.2026: рядок ввели як новий, а картка вже є — фото рядка губилось. Ставимо його лише в картку без фото.
          } : { ...current, retail_price: retail, photo_url: current.photo_url || nullable(line.photo_url) }
          const base = linked ? (line.product_base ?? current) : current
          if (linked && !line.product_base && fields.some(field => desired[field] !== current[field]))
            lineFailure(i, 'Стара чернетка не містить версії картки. Повторно виберіть товар, звірте ціну та внесіть правки.')
          const patch: any = {}
          for (const field of fields) if (desired[field] !== base[field]) {
            if (current[field] !== base[field] && current[field] !== desired[field]) {
              // 21.11.2026: відмова «Картка товару змінилася» трапилась 37 разів — найчастіше через ціну,
              // яку тим часом підняли в картці. Ціну розв'язуємо за правилом власника (ціни автоматично
              // не знижуємо): лишається більша. Для інших полів — точна причина з обома значеннями.
              if (field === 'retail_price') {
                patch[field] = Math.max(Number(current[field] ?? 0), Number(desired[field] ?? 0))
                continue
              }
              lineFailure(i, receivingCardConflictMessage(field, current[field], desired[field]))
            }
            patch[field] = desired[field]
          }
          saved = Object.keys(patch).length ? catalog.saveProduct({ ...productInput(product), ...patch }) : product
        } else {
          const sku = clean(line.sku) || 'AUTO-' + randomUUID().replace(/-/g, '').toUpperCase()
          let categoryId = nullable(line.category_id), brandId: string | null = null
          if (line.ai_review) {
            const brand = invoiceBrand(line.ai_review.source)
            if (brand) {
              const existing = db.prepare('SELECT id FROM brands WHERE tenant_id=? AND deleted_at IS NULL AND forsage_lower(trim(name))=forsage_lower(?)').get(tenant, brand) as {id:string} | undefined
              brandId = existing?.id ?? catalog.createBrand(brand, null, tenant).id
            }
            const category = clean(line.ai_category_name)
            if (!categoryId && category) {
              if (category.length > 120) lineFailure(i, 'Назва папки надто довга')
              const existing = db.prepare('SELECT id FROM categories WHERE tenant_id=? AND deleted_at IS NULL AND forsage_lower(trim(name))=forsage_lower(?)').get(tenant, category) as {id:string} | undefined
              categoryId = existing?.id ?? catalog.createCategory(category, 0, tenant).id
            }
          }
          saved = catalog.saveProduct({ id: randomUUID(), tenant_id: tenant, sku, name: clean(line.product_name),
            barcode: nullable(line.barcode), unit: line.ai_review ? checkedAiSupplyUnit(line.unit, undefined, 'Рядок') ?? 'шт' : clean(line.unit) || 'шт', purchase_price: line.purchase_price,
            retail_price: line.retail_price, category_id: categoryId, brand_id: brandId, storage_bin: nullable(line.storage_bin),
            photo_url: nullable(line.photo_url), qty_on_hand: 0, is_active: true, is_service: false })
        }
        // Keep indexes fresh for repeated rows in this transaction, retaining genuine extra barcodes.
        if (product) {
          bySku.get(skuKey(product.sku))?.delete(product.id)
          byName.get(nameKey(product.name))?.delete(product.id)
          if (barcodeKey(product.barcode) !== barcodeKey(saved.barcode)) {
            byBarcode.get(barcodeKey(product.barcode))?.delete(product.id)
            index(byOldBarcode, barcodeKey(product.barcode), product.id)
          }
        }
        // Код, який рядок поставив основним, забрано в інших карток (якщо там він був старим прихованим).
        byOldBarcode.delete(barcodeKey(saved.barcode))
        const stored = db.prepare('SELECT * FROM products WHERE id = ? AND tenant_id = ?').get(saved.id, tenant)
        add(stored)
        if (line.ai_review && line.product_id && line.ai_review.choice === line.product_id) {
          rememberInvoiceProductName(db, tenant, saved.id, line.ai_review.source)
          rememberConfirmedSku(db, tenant, saved.id, line.ai_review.source)
        }
        // Власник сам перевів одиницю накладної в одиницю картки («пар» → «шт»): наступного разу не питати.
        if (line.ai_review && line.product_id && product) rememberUnitEquivalence(db, tenant, saved.id, line.ai_review.source.unit, line.unit, saved.unit)
        return { product_id: saved.id, qty: line.qty, purchase_price: line.purchase_price, total: line.total }
      } catch (error) {
        const message = (error as Error).message
        if (message.startsWith('RECEIVING_LINE:')) throw error
        lineFailure(i, /foreign key/i.test(message) ? 'Категорію або інший реквізит видалено. Виберіть актуальний.' : /unique constraint/i.test(message) ? 'Артикул або штрихкод уже зайнятий.' : message)
      }
    }))
    const body = { tenant_id: tenant, user_id: input.user_id, supplier_id: input.supplier_id,
      invoice_number: input.invoice_number, notes: input.notes, items: invoiceItems }
    let invoice = atStep('invoice-save', () => exists ? supply.updateInvoice(input.invoice_id, { ...body, expected_revision: input.expected_revision })
      : supply.createInvoice({ ...body, id: input.invoice_id, paid_amount: 0 }))
    for (const payment of input.payments) invoice = atStep('payment', () => supply.payInvoice(invoice.id, { ...payment, tenant_id: tenant,
      user_id: input.user_id, payment_id: randomUUID(), expected_revision: invoice.edit_revision }))
    atStep('posting', () => supply.postInvoice(invoice.id, { tenant_id: tenant, user_id: input.user_id, expected_revision: invoice.edit_revision, repeat_confirmation }, payload, pricesBeforeReceiving))
    return { id: invoice.id as string }
  }, result => captureSupplyWriteState(db, result.id, tenant))
  return supply.getInvoice(result.id, tenant)
}
