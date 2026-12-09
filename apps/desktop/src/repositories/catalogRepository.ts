import { normalizeCatalogSearchQuery, articleSearchTerms } from '../lib/catalogSearchQuery'
import { dropOtherKinds } from './partKind'
import { randomUUID } from 'node:crypto'
import { catalogLanguageTokenGroups } from '../lib/catalogLanguageSearch'
import type { LocalDatabase } from '../db/localDatabase'
import { catalogStockFilterClause, type CatalogStockFilter } from './catalogStockFilter'
import { DEFAULT_TENANT_ID, type LocalProduct, type LocalProductUpsert } from '../db/localTypes'
import { readProductCatalogSnapshot } from './productCatalogSnapshot'
import { writeProductCrossNumbers } from './productCrossNumbersWrite'
import { codeSearchClauses } from './catalogCodeSearch'
import { catalogSearchRank } from './catalogSearchRank'
import { archivedSkuMark, claimSkuFromArchived } from './catalogSkuRelease'
import { extraBarcodeHolders, primaryBarcodeHolder, takenBarcodeMessage } from './catalogBarcodeOwners'
import { releaseProductBarcode } from './releaseBarcode'

function nowIso(): string {
  return new Date().toISOString()
}

const PRODUCT_SEARCH_REPAIR_KEY = 'product_search_index_repair_version'
const PRODUCT_SEARCH_REPAIR_VERSION = 3
const MAX_MONEY_VALUE = 2_147_483_647
const CLEANUP_SPEC_KEYS = ['cleanup_sources', 'cleanup_stock_review', 'cleanup_mirror_receipts',
  'cleanup_mirrored_at', 'cleanup_barcodes', 'merged_into_product_id', 'merge_operation_id'] as const

/** Ordinary card edits cannot create, replace or erase reviewed merge provenance. */
function preserveCatalogCleanupSpecs(input: unknown, storedJson: string | null | undefined): Record<string, unknown> {
  let stored: unknown
  try { stored = JSON.parse(storedJson || '{}') }
  catch { throw new Error('Характеристики товару пошкоджено. Збереження зупинено, щоб не втратити історію об’єднання.') }
  if (!stored || typeof stored !== 'object' || Array.isArray(stored))
    throw new Error('Характеристики товару пошкоджено. Збереження зупинено, щоб не втратити історію об’єднання.')
  if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input)))
    throw new Error('Невірний формат характеристик товару')
  const result = { ...(input ?? {}) as Record<string, unknown> }
  for (const key of CLEANUP_SPEC_KEYS) {
    delete result[key]
    if (Object.prototype.hasOwnProperty.call(stored, key)) result[key] = (stored as Record<string, unknown>)[key]
  }
  return result
}

function validMoney(value: number | undefined, field: string): number {
  const normalized = Number(value ?? 0)
  if (!Number.isFinite(normalized) || normalized < 0 || normalized > MAX_MONEY_VALUE) {
    throw new Error(`${field} має містити коректну суму`)
  }
  return Math.round(normalized)
}

export function normalizeSearchText(value: string | null | undefined): string {
  return (value ?? '')
    .toLocaleLowerCase('uk-UA')
    .replace(/ё/g, 'е')
    .replace(/ґ/g, 'г')
    .replace(/ї/g, 'и')
    .replace(/і/g, 'и')
    .replace(/є/g, 'е')
    .replace(/[^a-zа-я0-9]+/gi, ' ')
    .trim()
}

export type LocalProductSortField = 'sku' | 'name' | 'retail_price' | 'qty_on_hand' | 'brand'
export type LocalProductSortDir = 'asc' | 'desc'

export interface LocalProductListOptions {
  query?: string
  categoryId?: string
  brandId?: string
  lowStock?: boolean
  stockFilter?: CatalogStockFilter
  /** Лише «⭐ Швидкі товари» — галерея на касі. */
  favorites?: boolean
  limit?: number
  offset?: number
  sortField?: LocalProductSortField
  sortDir?: LocalProductSortDir
}

export interface LocalProductListResult {
  data: LocalProduct[]
  total: number
}

export interface LocalProductSaveOptions {
  reuseExistingSku?: boolean
  restoreArchivedSku?: boolean
}

export interface LocalCatalogCategory {
  id: string
  name: string
  sort_order: number
  product_count?: number
}

export interface LocalCatalogBrand {
  id: string
  name: string
  country: string | null
}

export function normalizeCatalogCode(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleUpperCase('uk-UA')
    .replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '')
}

/**
 * Коди, за якими крос-номер шукає товар. 23.11.2026: номер Hengst «E87KP D150» розбивався на шматки, і шматок «D150»
 * збігся з діаметром «d150» у назвах полірувальних кругів — до паливного фільтра «прив'язались» круги.
 * Крос-номер — це ОДИН номер, навіть із пробілом: беремо його цілим. На шматки ділимо лише запис зі словом-брендом
 * («MANN W 811/80», старі записи), де номер — частина тексту.
 */
export function crossNumberCodes(value: string | null | undefined): string[] {
  const text = String(value ?? '').trim()
  const hasBrandWord = text.split(/\s+/).some((piece) => /^[A-Za-zА-Яа-яІЇЄҐіїєґ][A-Za-zА-Яа-яІЇЄҐіїєґ.&-]+[:,;]?$/.test(piece))
  return [...new Set([normalizeCatalogCode(text), ...(hasBrandWord ? catalogCodesFromName(text) : [])])].filter((code) => code.length >= 4)
}

export function catalogCodesFromName(value: string | null | undefined): string[] {
  const pieces = String(value ?? '')
    .normalize('NFKC')
    .toLocaleUpperCase('uk-UA')
    .split(/\s+/)
    .map((piece) => piece.replace(/^[^A-ZА-ЯІЇЄҐ0-9]+|[^A-ZА-ЯІЇЄҐ0-9]+$/g, ''))
    .filter(Boolean)
  const codes = new Set<string>()
  for (const piece of pieces) {
    const code = normalizeCatalogCode(piece)
    if (code.length >= 4 && /[A-ZА-ЯІЇЄҐ]/.test(code) && /\d/.test(code)) {
      codes.add(code)
    }
  }
  for (let index = 0; index + 1 < pieces.length; index += 1) {
    const left = pieces[index]
    const right = pieces[index + 1]
    if (/^[A-Z]{1,3}$/.test(left) && /^\d[\d./_-]*$/.test(right)) {
      const code = normalizeCatalogCode(left + right)
      if (code.length >= 4) codes.add(code)
    }
  }
  return [...codes]
}

function productSearchNeedles(raw: string): string[] {
  const articleTerms = articleSearchTerms(raw)
  if (articleTerms.length) return [...new Set(articleTerms.map(normalizeSearchText))]
  const values = new Set<string>()
  const normalized = normalizeSearchText(raw)
  if (normalized) values.add(normalized)

  const latinToCyrillic: Array<[RegExp, string]> = [
    [/\bbooster\b/gi, 'бустер'],
    [/\bboost\b/gi, 'бустер'],
    [/\bwires?\b/gi, 'провода'],
  ]
  const cyrillicToLatin: Array<[RegExp, string]> = [
    [/бустер/gi, 'booster'],
    [/провод/gi, 'wire'],
  ]
  for (const [pattern, replacement] of [...latinToCyrillic, ...cyrillicToLatin]) {
    const variant = normalizeSearchText(raw.replace(pattern, replacement))
    if (variant) values.add(variant)
  }

  return [...values]
}

function productSearchTokens(raw: string): string[] {
  const tokens = new Set<string>()
  for (const needle of productSearchNeedles(raw)) {
    for (const token of needle.split(/\s+/)) {
      if (token.length >= 2) tokens.add(token)
    }
  }
  return [...tokens]
}

/** Однолітерні слова запиту («ж», «б» із «ж/б»). Для артикулів не застосовується. */
function productSearchShortWords(raw: string): string[] {
  if (articleSearchTerms(raw).length) return []
  return [...new Set(normalizeSearchText(raw).split(' ').filter(word => word.length === 1))]
}

function compactLookupCode(raw: string): string {
  return raw.replace(/[\s\-._/]+/g, '').trim()
}

function normalizedSkuLookup(raw: string): string {
  return raw.normalize('NFKC').trim().toLocaleUpperCase('uk-UA')
}

export function productSearchText(product: LocalProductUpsert, aliases: string[] = []): string {
  return normalizeSearchText([
    product.sku,
    product.name,
    product.barcode,
    product.storage_bin,
    ...(product.additional_barcodes ?? []),
    ...aliases,
    ...[product.sku, ...aliases].flatMap(value => articleSearchTerms(String(value ?? ''))),
  ].filter(Boolean).join(' '))
}

/** Refresh only the derived index: never stock, prices, history or synchronization state. */
export function refreshProductSearchText(db: LocalDatabase, productId: string, tenantId: string): string {
  const product = db.prepare('SELECT id,sku,name,barcode,storage_bin FROM products WHERE tenant_id=? AND id=?').get(tenantId, productId) as LocalProductUpsert | undefined
  if (!product) throw new Error('Товар для індексу пошуку не знайдено')
  const barcodes = db.prepare('SELECT barcode FROM product_barcodes WHERE +tenant_id=? AND product_id=? AND deleted_at IS NULL ORDER BY barcode').all(tenantId, productId) as { barcode: string }[]
  const aliases = db.prepare('SELECT alias FROM product_aliases WHERE tenant_id=? AND product_id=? AND deleted_at IS NULL ORDER BY alias,id').all(tenantId, productId) as { alias: string }[]
  const next = productSearchText({ ...product, additional_barcodes: barcodes.map(row => row.barcode) }, aliases.map(row => row.alias))
  db.prepare('UPDATE products SET search_text=? WHERE tenant_id=? AND id=?').run(next, tenantId, productId)
  return next
}

type AliasIndex = Map<string, Set<string>>
function addAliasIndex(index: AliasIndex, productId: string, alias: string): void {
  const key = normalizeCatalogCode(alias)
  if (!key) return
  const ids = index.get(key) ?? new Set<string>()
  ids.add(productId); index.set(key, ids)
}

export class LocalCatalogRepository {
  private batchSkuIndex: { tenantId: string; rows: Array<{ id: string; key: string; deleted_at: string | null }> } | null = null
  private batchAliasIndex: { tenantId: string; ids: AliasIndex } | null = null

  /** Scoped to one synchronous transaction: never keep a stale catalog between commands. */
  withSkuLookupIndex<T>(tenantId: string, work: () => T): T {
    const previous = this.batchSkuIndex
    const previousAliases = this.batchAliasIndex
    const rows = this.db.prepare(`SELECT id, sku, deleted_at FROM products WHERE tenant_id = ?
      ORDER BY CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END, updated_at DESC`).all(tenantId) as Array<{ id: string; sku: string; deleted_at: string | null }>
    this.batchSkuIndex = { tenantId, rows: rows.map(row => ({ id: row.id, key: normalizedSkuLookup(row.sku), deleted_at: row.deleted_at })) }
    this.batchAliasIndex = { tenantId, ids: this.readAliasIndex(tenantId) }
    try { return work() } finally { this.batchSkuIndex = previous; this.batchAliasIndex = previousAliases }
  }

  constructor(private readonly db: LocalDatabase) {
    this.repairProductSearchIndex()
  }

  private repairProductSearchIndex(): void {
    const marker = this.db.prepare('SELECT value_json FROM app_meta WHERE key = ?')
      .get(PRODUCT_SEARCH_REPAIR_KEY) as { value_json: string } | undefined
    try {
      if (marker && Number(JSON.parse(marker.value_json)) === PRODUCT_SEARCH_REPAIR_VERSION) return
    } catch {
      // Invalid marker is treated as an unfinished repair.
    }

    try {
      const rows = this.db.prepare(`
        SELECT p.id, p.tenant_id, p.sku, p.name, p.barcode, p.storage_bin, p.search_text,
               GROUP_CONCAT(b.barcode, ' ') AS extra_barcodes
        FROM products p
        LEFT JOIN product_barcodes b
          ON b.tenant_id = p.tenant_id
         AND b.product_id = p.id
         AND b.deleted_at IS NULL
        WHERE p.deleted_at IS NULL
        GROUP BY p.id, p.tenant_id
      `).all() as Array<{
        id: string
        tenant_id: string
        sku: string
        name: string
        barcode?: string | null
        storage_bin?: string | null
        search_text?: string | null
        extra_barcodes?: string | null
      }>

      const aliases = new Map<string, string[]>()
      for (const row of this.db.prepare('SELECT tenant_id,product_id,alias FROM product_aliases WHERE deleted_at IS NULL ORDER BY tenant_id,product_id,alias,id').all() as {tenant_id:string;product_id:string;alias:string}[]) {
        const key = row.tenant_id + '\0' + row.product_id
        const entries = aliases.get(key) ?? []; entries.push(row.alias); aliases.set(key, entries)
      }
      const update = this.db.prepare('UPDATE products SET search_text = ? WHERE id = ? AND tenant_id = ?')
      const repairedAt = nowIso()
      this.db.transaction(() => {
        for (const row of rows) {
          const next = productSearchText({ ...row, additional_barcodes: row.extra_barcodes ? [row.extra_barcodes] : [] }, aliases.get(row.tenant_id + '\0' + row.id) ?? [])
          if (next && next !== (row.search_text ?? '')) update.run(next, row.id, row.tenant_id)
        }
        this.db.prepare(`
          INSERT INTO app_meta(key, value_json, updated_at)
          VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET
            value_json = excluded.value_json,
            updated_at = excluded.updated_at
        `).run(PRODUCT_SEARCH_REPAIR_KEY, JSON.stringify(PRODUCT_SEARCH_REPAIR_VERSION), repairedAt)
      })
    } catch {
      // Пошук не повинен блокувати запуск програми. Маркер не ставимо:
      // безпечний одноразовий ремонт повториться при наступному старті.
    }
  }
  saveProduct(input: LocalProductUpsert, options: LocalProductSaveOptions = {}): LocalProduct {
    // Картка та запис на відправлення — одна транзакція, навіть при помилці
    // outbox. Застарілий відкритий редактор не читає залишок до блокування.
    return this.db.transaction(() => this.saveProductInTransaction(input, options))
  }

  private saveProductInTransaction(input: LocalProductUpsert, options: LocalProductSaveOptions): LocalProduct {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    const storedById = this.findStoredProductById(input.id, tenantId)
    // An explicit destination must still exist when the write lock has been acquired.
    if (storedById && input.category_id?.trim() && !this.referenceExists('categories', input.category_id.trim(), tenantId)) {
      throw new Error('Категорію вже видалено. Оновіть список і виберіть іншу. Товар не змінено.')
    }
    if (input.expected_updated_at && (!storedById || storedById.updated_at !== input.expected_updated_at))
      throw new Error('LOCAL_PRODUCT_STALE|Товар уже змінено іншою операцією. Ваші правки не записано. Повторіть збереження з актуальної картки.')
    input = { ...input }
    delete input.expected_updated_at
    // 03.12.2026: знімок картки нижче несе й список кросів; переписувати їх можна лише тоді, коли список передав той,
    // хто зберігає (картка, імпорт), а не тоді, коли його підставив знімок (раніше кожне збереження губило джерело й бренд).
    const callerListsCrosses = input.cross_numbers !== undefined
    if (storedById && !storedById.deleted_at) {
      // Optional fields omitted by a partial editor are not requests to erase
      // prices, identifiers or photos. Explicit null/zero/false/[] still apply.
      const snapshot = readProductCatalogSnapshot(this.db, storedById.id, tenantId) as LocalProductUpsert
      const callerListsBarcodes = input.additional_barcodes !== undefined
      input = {
        ...snapshot,
        ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
      } as LocalProductUpsert
      // 22.11.2026: новий основний штрихкод не стирає попередній — той стає додатковим, щоб наклеєні етикетки
      // й далі сканувались (17.11 проведення накладної так замінило коди 81 картки, зокрема 2005543129087).
      // Стерти код можна лише явно: передати повний список штрихкодів (картка товару).
      const previous = String(snapshot.barcode ?? '').trim()
      if (!callerListsBarcodes && previous && previous !== String(input.barcode ?? '').trim()) {
        input.additional_barcodes = [...new Set([...(input.additional_barcodes ?? []), previous])]
      }
    }

    // Для накладної повторний код постачальника повинен прив'язатися до вже
    // відомої активної картки. Звичайне створення товару й надалі показує
    // зрозумілу помилку про дублікат активного артикула.
    if (!storedById) {
      const storedBySku = this.findStoredProductBySku(input.sku, tenantId, true)
      if (storedBySku) {
        if (storedBySku.deleted_at) {
          if (options.restoreArchivedSku === false) throw new Error(`Артикул «${input.sku}» належить видаленій картці. Відновіть її свідомо в товарах або виправте артикул; ШІ не відновлює товари автоматично.`)
          if (options.reuseExistingSku) {
            const activeReplacement = this.findActiveReplacement(input, storedBySku, tenantId)
            if (activeReplacement) return activeReplacement
          }
          return this.restoreStoredProduct(storedBySku, input, tenantId)
        }
        const existing = this.findById(storedBySku.id, tenantId)
        if (existing && options.reuseExistingSku) return existing
        throw new Error(`Товар з артикулом "${input.sku}" вже існує`)
      }
    }

    // 01.12.2026 (власник: «Олексій не може провести ревізію»): у ревізії й картці змінений артикул, що вже стоїть в іншій
    // картці, давав сиру помилку бази «UNIQUE constraint failed» (сьогодні 5 разів). Тепер — зрозуміле пояснення.
    // 03.12.2026: артикул видаленої картки переходить до цієї (повна заміна); жива інша — дубль, відмова. catalogSkuRelease.ts
    if (storedById && String(input.sku ?? '').trim() && input.sku !== storedById.sku) {
      claimSkuFromArchived(input.sku, storedById.id, sku => this.findStoredProductBySku(sku, tenantId, true), other => this.releaseArchivedSku(other, tenantId))
    }

    if (!callerListsCrosses) delete input.cross_numbers
    // Product details must not overwrite stock changed by sales, supply or inventory.
    const safeInput = storedById && input.stock_correction !== true
      ? { ...input, qty_on_hand: Number(storedById.qty_on_hand ?? 0) }
      : input
    const product = this.upsertProduct(safeInput)
    this.addProductOutbox('product.upsert', product.id, {
      ...readProductCatalogSnapshot(this.db, product.id, tenantId),
      ...(safeInput.stock_correction === true ? { stock_correction: true } : {}),
    })
    return product
  }

  deleteProduct(id: string, tenantId = DEFAULT_TENANT_ID): { ok: true } {
    const timestamp = nowIso()
    this.db.transaction(() => {
      // Якщо на товарі є залишок — не ховаємо його «тихо» (раніше видалені товари
      // лишались із qty>0 і склад застрягав). Списуємо в нуль зі слідом у русі складу.
      const prev = this.db.prepare('SELECT qty_on_hand FROM products WHERE id = ? AND tenant_id = ?')
        .get(id, tenantId) as { qty_on_hand?: number } | undefined
      const prevQty = Number(prev?.qty_on_hand ?? 0)
      if (prevQty !== 0) {
        this.db.prepare(`
          INSERT INTO inventory_movements (
            id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
            unit_cost, notes, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, 'adjustment', ?, ?, 0, 0, ?, ?, ?, ?)
        `).run(randomUUID(), tenantId, id, id, -prevQty, 'Списання залишку при видаленні товару', timestamp, timestamp, timestamp)
      }
      this.db.prepare(`
        UPDATE products
        SET deleted_at = ?, qty_on_hand = 0, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(timestamp, timestamp, timestamp, id, tenantId)
      this.addProductOutbox('product.deleted', id, { id, tenant_id: tenantId } as LocalProductUpsert)
    })
    return { ok: true }
  }

  upsertProduct(input: LocalProductUpsert): LocalProduct {
    const tenantId = input.tenant_id ?? DEFAULT_TENANT_ID
    input = this.normalizeProductReferences(input, tenantId)
    input = {
      ...input,
      purchase_price: validMoney(input.purchase_price, 'Ціна закупівлі'),
      retail_price: validMoney(input.retail_price, 'Ціна продажу'),
      core_deposit_amount: validMoney(input.core_deposit_amount, 'Застава'),
    }
    const searchText = productSearchText(input)
    const stockBefore = this.findStoredProductById(input.id, tenantId)
    const mergeTarget = this.mergedTargetId(input.id, tenantId)
    if (mergeTarget) throw new Error('Цю картку об’єднано з основним товаром. Знайдіть його за старим штрихкодом; дубль не відновлено.')
    const productSpecs = preserveCatalogCleanupSpecs(input.specs, (stockBefore as (LocalProduct & { specs_json?: string | null }) | null)?.specs_json)
    const previousTimestamp = Date.parse(stockBefore?.updated_at ?? '')
    const timestamp = new Date(Math.max(Date.now(), Number.isFinite(previousTimestamp) ? previousTimestamp + 1 : 0)).toISOString()

    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO products (
          id, tenant_id, sku, name, barcode, brand_id, category_id, unit,
          purchase_price, retail_price, qty_on_hand, reorder_point, notes,
          is_active, is_service, requires_core_return, core_deposit_amount,
          storage_bin, is_favorite, photo_url, specs_json,
          search_text, dirty_at, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          sku = excluded.sku,
          name = excluded.name,
          barcode = excluded.barcode,
          brand_id = excluded.brand_id,
          category_id = excluded.category_id,
          unit = excluded.unit,
          purchase_price = excluded.purchase_price,
          retail_price = excluded.retail_price,
          qty_on_hand = excluded.qty_on_hand,
          reorder_point = excluded.reorder_point,
          notes = excluded.notes,
          is_active = excluded.is_active,
          is_service = excluded.is_service,
          requires_core_return = excluded.requires_core_return,
          core_deposit_amount = excluded.core_deposit_amount,
          storage_bin = excluded.storage_bin,
          is_favorite = excluded.is_favorite,
          photo_url = excluded.photo_url,
          specs_json = excluded.specs_json,
          search_text = excluded.search_text,
          dirty_at = excluded.dirty_at,
          updated_at = excluded.updated_at,
          deleted_at = NULL
      `).run(
        input.id,
        tenantId,
        input.sku,
        input.name,
        input.barcode ?? null,
        input.brand_id?.trim() || null,
        input.category_id?.trim() || null,
        input.unit ?? 'шт',
        input.purchase_price ?? 0,
        input.retail_price ?? 0,
        input.qty_on_hand ?? 0,
        input.reorder_point ?? 0,
        input.notes ?? null,
        input.is_active === false ? 0 : 1,
        input.is_service === true ? 1 : 0,
        input.requires_core_return === true ? 1 : 0,
        Math.max(0, Math.round(Number(input.core_deposit_amount ?? 0))),
        input.storage_bin ?? null,
        input.is_favorite === true ? 1 : 0,
        input.photo_url ?? null,
        JSON.stringify(productSpecs),
        searchText,
        timestamp,
        timestamp,
        timestamp,
      )

      const barcodeEntries = new Map<string, { isPrimary: boolean }>()
      const collectBarcode = (value: string | null | undefined, isPrimary: boolean) => {
        const barcode = String(value ?? '').trim()
        if (!barcode) return
        const previous = barcodeEntries.get(barcode)
        barcodeEntries.set(barcode, { isPrimary: isPrimary || previous?.isPrimary === true })
      }
      collectBarcode(input.barcode, true)
      const replacesAdditionalBarcodes = input.additional_barcodes !== undefined
      for (const barcode of input.additional_barcodes ?? []) collectBarcode(barcode, false)
      const barcodeValues = [...barcodeEntries.keys()]

      // 03.12.2026 (власник): у товару один штрихкод. Основний код іншої картки — відмова з її назвою й артикулом;
      // старий прихований код іншої картки не заважає — його забирає картка, що ставить код основним (catalogBarcodeOwners.ts).
      const primaryBarcode = String(input.barcode ?? '').trim()
      for (const barcode of barcodeValues) {
        const holder = primaryBarcodeHolder(this.db, tenantId, barcode, input.id)
        if (holder) throw new Error(takenBarcodeMessage(barcode, holder))
        const hidden = extraBarcodeHolders(this.db, tenantId, barcode, input.id)
        if (!hidden.length) continue
        if (barcode !== primaryBarcode) throw new Error(takenBarcodeMessage(barcode, hidden[0]))
        for (const other of hidden) {
          releaseProductBarcode(this.db, product => this.saveProductInTransaction(product, {}),
            { productId: other.id, barcode, toName: input.name, source: 'card' }, tenantId, new Date(timestamp))
        }
      }

      const stockAfter = Number(input.qty_on_hand ?? 0)
      const stockBeforeValue = stockBefore ? Number(stockBefore.qty_on_hand ?? 0) : 0
      if (stockAfter !== stockBeforeValue) {
        this.db.prepare(`
          INSERT INTO inventory_movements (
            id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
            unit_cost, notes, dirty_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(), tenantId, input.id,
          stockBefore ? 'product_correction' : 'opening_balance',
          input.id, stockAfter - stockBeforeValue, stockAfter,
          input.purchase_price ?? 0,
          stockBefore ? 'Ручне коригування залишку в картці товару' : 'Початковий залишок товару',
          timestamp, timestamp, timestamp,
        )
      }

      if (replacesAdditionalBarcodes) {
        if (barcodeValues.length > 0) {
          const placeholders = barcodeValues.map(() => '?').join(', ')
          this.db.prepare(`
            UPDATE product_barcodes
            SET deleted_at = ?, updated_at = ?, is_primary = 0
            WHERE tenant_id = ?
              AND product_id = ?
              AND deleted_at IS NULL
              AND barcode NOT IN (${placeholders})
          `).run(timestamp, timestamp, tenantId, input.id, ...barcodeValues)
        } else {
          this.db.prepare(`
            UPDATE product_barcodes
            SET deleted_at = ?, updated_at = ?, is_primary = 0
            WHERE tenant_id = ?
              AND product_id = ?
              AND deleted_at IS NULL
          `).run(timestamp, timestamp, tenantId, input.id)
        }
      } else {
        // Часткове редагування картки не повинно стирати додаткові штрихкоди,
        // отримані з імпорту або сервера. Оновлюємо лише попередній основний код.
        const primaryBarcode = String(input.barcode ?? '').trim()
        this.db.prepare(`
          UPDATE product_barcodes
          SET deleted_at = ?, updated_at = ?, is_primary = 0
          WHERE tenant_id = ?
            AND product_id = ?
            AND deleted_at IS NULL
            AND is_primary = 1
            AND (? = '' OR barcode <> ?)
        `).run(timestamp, timestamp, tenantId, input.id, primaryBarcode, primaryBarcode)
      }

      for (const [barcode, meta] of barcodeEntries) {
        this.db.prepare(`
          INSERT INTO product_barcodes (
            id, tenant_id, product_id, barcode, is_primary, created_at, updated_at, deleted_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
          ON CONFLICT(tenant_id, barcode) DO UPDATE SET
            product_id = excluded.product_id,
            is_primary = excluded.is_primary,
            updated_at = excluded.updated_at,
            deleted_at = NULL
          -- 22.11.2026: стертий код (або код видаленої картки) переходить новій картці; раніше запис мовчки не робився.
          -- Живий код іншої живої картки сюди не доходить — його відхиляє перевірка вище.
          WHERE product_barcodes.product_id = excluded.product_id
             OR product_barcodes.deleted_at IS NOT NULL
             OR NOT EXISTS (SELECT 1 FROM products owner WHERE owner.id = product_barcodes.product_id
                              AND owner.tenant_id = product_barcodes.tenant_id AND owner.deleted_at IS NULL)
        `).run(
          randomUUID(),
          tenantId,
          input.id,
          barcode,
          meta.isPrimary ? 1 : 0,
          timestamp,
          timestamp,
        )
      }

      // Крос-номери/аналоги: повний список із картки товару; undefined = не чіпати (часткове редагування); [] = очистити.
      // 03.12.2026: наявні номери лишаються з джерелом і брендом — міняються лише додані й прибрані (productCrossNumbersWrite.ts).
      if (input.cross_numbers !== undefined) {
        writeProductCrossNumbers(this.db, tenantId, input.id, input.cross_numbers, timestamp)
      }
      refreshProductSearchText(this.db, input.id, tenantId)
    })

    const product = this.findById(input.id, tenantId)
    if (!product) throw new Error('LOCAL_PRODUCT_UPSERT_FAILED')
    if (this.batchSkuIndex?.tenantId === tenantId) {
      this.batchSkuIndex.rows = this.batchSkuIndex.rows.filter(row => row.id !== input.id)
      this.batchSkuIndex.rows.unshift({ id: input.id, key: normalizedSkuLookup(product.sku), deleted_at: null })
    }
    return product
  }

  listCrossNumbers(productId: string, tenantId = DEFAULT_TENANT_ID): Array<{ id: string; number: string; source: string; brand: string | null }> {
    const rows = this.db.prepare(`
      SELECT id, cross_number AS number, source, brand
      FROM product_cross_numbers
      WHERE tenant_id = ? AND product_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC
    `).all(tenantId, productId) as Array<{ id: string; number: string; source: string; brand: string | null }>
    return rows
  }

  /** Delta edits retain other numbers and never rewrite prices, stock or barcodes. */
  changeCrossNumbers(productId: string, change: { add?: Array<string | { number: string; brand?: string | null }>; removeId?: string; source?: string }, tenantId = DEFAULT_TENANT_ID) {
    if (!change || Boolean(change.add) === Boolean(change.removeId)) throw new Error('Вкажіть номери для додавання або номер для видалення')
    if (change.removeId !== undefined && (typeof change.removeId !== 'string' || !change.removeId.trim())) throw new Error('Невірний номер для видалення')
    // 23.11.2026, слово власника: номери записуються з брендом («Hyundai: a, b; Kia: c»). Бренд необов'язковий.
    const additions = Array.isArray(change.add)
      ? change.add.map(entry => typeof entry === 'string' ? { number: entry, brand: null as string | null }
        : { number: (entry as { number?: unknown })?.number, brand: (entry as { brand?: unknown })?.brand ?? null })
      : null
    if (change.add && (!additions || !additions.length || additions.length > 1000
      || additions.some(entry => typeof entry.number !== 'string' || !normalizeCatalogCode(entry.number) || entry.number.length > 120
        || (entry.brand !== null && (typeof entry.brand !== 'string' || entry.brand.length > 100))))) {
      throw new Error('Перевірте крос-номери: до 1000 номерів, не більше 120 символів у кожному')
    }
    const source = String(change.source ?? 'Внесено менеджером').trim()
    if (source.length > 200) throw new Error('Джерело номера: не більше 200 символів')
    return this.db.transaction(() => {
      const product = this.findStoredProductById(productId, tenantId)
      if (!product || product.deleted_at) throw new Error('Товар не знайдено')
      const previous = Date.parse(product.updated_at ?? '')
      const timestamp = new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString()
      let changed = false
      if (change.add) {
        const existing = new Map(this.listCrossNumbers(productId, tenantId).map(row => [normalizeCatalogCode(row.number), row]))
        const known = new Set(existing.keys())
        for (const entry of additions!) {
          const number = (entry.number as string).trim()
          const brand = typeof entry.brand === 'string' && entry.brand.trim() ? entry.brand.trim() : null
          const key = normalizeCatalogCode(number)
          if (known.has(key)) {
            // Номер уже є: лише дописуємо бренд, якщо його ще не було (нічого не затираємо).
            const row = existing.get(key)
            if (brand && row && !row.brand) {
              this.db.prepare('UPDATE product_cross_numbers SET brand = ?, updated_at = ? WHERE id = ? AND product_id = ? AND tenant_id = ?')
                .run(brand, timestamp, row.id, productId, tenantId)
              row.brand = brand
              changed = true
            }
            continue
          }
          this.db.prepare(`
            INSERT INTO product_cross_numbers (id, tenant_id, product_id, cross_number, brand, source, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tenant_id, product_id, cross_number) DO UPDATE SET
              deleted_at = NULL, source = excluded.source, brand = COALESCE(excluded.brand, brand), updated_at = excluded.updated_at
          `).run(randomUUID(), tenantId, productId, number, brand, source || 'Внесено менеджером', timestamp, timestamp)
          known.add(key)
          changed = true
        }
      } else {
        const target = this.db.prepare('SELECT id FROM product_cross_numbers WHERE id = ? AND product_id = ? AND tenant_id = ?')
          .get(change.removeId!, productId, tenantId)
        if (!target) throw new Error('Крос-номер уже змінено. Оновіть картку та перевірте список.')
        changed = this.db.prepare('UPDATE product_cross_numbers SET deleted_at = ?, updated_at = ? WHERE id = ? AND product_id = ? AND tenant_id = ? AND deleted_at IS NULL')
          .run(timestamp, timestamp, change.removeId!, productId, tenantId).changes > 0
      }
      const rows = this.listCrossNumbers(productId, tenantId)
      if (changed) {
        this.db.prepare('UPDATE products SET dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
          .run(timestamp, timestamp, productId, tenantId)
        const stored = product as LocalProduct & { specs_json?: string; is_favorite?: number; reorder_point?: number; notes?: string; photo_url?: string }
        const barcodes = this.db.prepare('SELECT barcode FROM product_barcodes WHERE +tenant_id = ? AND product_id = ? AND deleted_at IS NULL AND is_primary = 0')
          .all(tenantId, productId) as Array<{ barcode: string }>
        this.addProductOutbox('product.upsert', productId, {
          id: productId, tenant_id: tenantId, sku: stored.sku, name: stored.name, barcode: stored.barcode,
          brand_id: stored.brand_id, category_id: stored.category_id, unit: stored.unit,
          purchase_price: stored.purchase_price, retail_price: stored.retail_price, qty_on_hand: stored.qty_on_hand,
          reorder_point: stored.reorder_point, notes: stored.notes, storage_bin: stored.storage_bin,
          photo_url: stored.photo_url, core_deposit_amount: stored.core_deposit_amount,
          is_active: stored.is_active === 1, is_service: stored.is_service === 1,
          is_favorite: stored.is_favorite === 1, requires_core_return: stored.requires_core_return === 1,
          specs: JSON.parse(stored.specs_json || '{}'), cross_numbers: rows.map(row => row.number),
          additional_barcodes: barcodes.map(row => row.barcode),
        })
      }
      return rows
    })
  }

  listAnalogs(productId: string, tenantId = DEFAULT_TENANT_ID, limit = 50): LocalProduct[] {
    const source = this.findById(productId, tenantId)
    if (!source) return []

    const sourceCrosses = this.listCrossNumbers(productId, tenantId)
    const sourceIdentity = new Set<string>([
      ...catalogCodesFromName(source.name), normalizeCatalogCode(source.sku), normalizeCatalogCode(source.barcode),
    ].filter((code) => code.length >= 4))
    const lookupCodes = new Set<string>(sourceCrosses.flatMap((row) => crossNumberCodes(row.number)))
    // Shared OE references are not proof of interchangeability. Only a direct
    // cross-to-product identity is accepted, in either direction; never traverse
    // cross-to-cross intersections or transitive chains.

    const matchedIds = new Set<string>()
    const index = this.analogIndex(tenantId)
    for (const code of lookupCodes) for (const id of index.identities.get(code) ?? []) matchedIds.add(id)
    for (const code of sourceIdentity) for (const id of index.crosses.get(code) ?? []) matchedIds.add(id)
    matchedIds.delete(productId)
    if (!matchedIds.size) return []
    const ids = [...matchedIds]
    const products = this.db.prepare(`
      SELECT p.id, p.tenant_id, p.sku, p.name, p.barcode,
             p.brand_id, br.name AS brand_name, p.category_id, c.name AS category_name,
             p.unit, p.purchase_price, p.retail_price, p.qty_on_hand, p.reorder_point,
             p.notes, p.is_active, p.is_service, p.requires_core_return, p.core_deposit_amount,
             p.storage_bin, p.is_favorite, p.photo_url, p.specs_json, p.created_at, p.updated_at,
             (SELECT COUNT(DISTINCT upper(replace(replace(replace(replace(trim(x.cross_number), ' ', ''), '-', ''), '/', ''), '.', '')))
              FROM product_cross_numbers x
              WHERE x.tenant_id = p.tenant_id AND x.product_id = p.id
                AND x.deleted_at IS NULL AND trim(x.cross_number) <> '') AS cross_numbers_count
      FROM products p
      LEFT JOIN brands br ON br.id = p.brand_id AND br.tenant_id = p.tenant_id AND br.deleted_at IS NULL
      LEFT JOIN categories c ON c.id = p.category_id AND c.tenant_id = p.tenant_id AND c.deleted_at IS NULL
      WHERE p.tenant_id = ?
        AND p.id <> ?
        AND p.deleted_at IS NULL
        AND p.is_active = 1
        AND p.id IN (${ids.map(() => '?').join(',')})
    `).all(tenantId, productId, ...ids) as unknown as LocalProduct[]

    return this.attachAvailability(dropOtherKinds(source.name, products), tenantId)
      .sort((left, right) =>
        Number(Number(right.qty_available ?? right.qty_on_hand) > 0 || right.is_service === 1)
        - Number(Number(left.qty_available ?? left.qty_on_hand) > 0 || left.is_service === 1)
        || String(left.name).localeCompare(String(right.name), 'uk', { sensitivity: 'base' }),
      )
      .slice(0, Math.max(1, Math.min(Number(limit) || 50, 100)))
  }

  private analogCache?: { tenant: string; stamp: string; identities: Map<string, Set<string>>; crosses: Map<string, Set<string>> }

  private analogIndex(tenant: string) {
    const changes = this.db.prepare('SELECT total_changes() n').get() as { n: number }
    const version = this.db.prepare('PRAGMA data_version').get() as { data_version: number }
    const stamp = `${changes.n}:${version.data_version}`
    if (this.analogCache?.tenant === tenant && this.analogCache.stamp === stamp) return this.analogCache
    const identities = new Map<string, Set<string>>()
    const crosses = new Map<string, Set<string>>()
    const add = (target: Map<string, Set<string>>, code: string, id: string) => {
      if (code.length < 4) return
      let ids = target.get(code)
      if (!ids) { ids = new Set(); target.set(code, ids) }
      ids.add(id)
    }
    const products = this.db.prepare(`SELECT id, name, sku, barcode FROM products
      WHERE tenant_id = ? AND deleted_at IS NULL AND is_active = 1`).all(tenant) as Array<{ id: string; name: string; sku: string; barcode: string | null }>
    for (const product of products) for (const code of [normalizeCatalogCode(product.sku), normalizeCatalogCode(product.barcode), ...catalogCodesFromName(product.name)]) add(identities, code, product.id)
    const rows = this.db.prepare(`SELECT product_id, cross_number FROM product_cross_numbers
      WHERE tenant_id = ? AND deleted_at IS NULL`).all(tenant) as Array<{ product_id: string; cross_number: string }>
    for (const row of rows) for (const code of crossNumberCodes(row.cross_number)) add(crosses, code, row.product_id)
    this.analogCache = { tenant, stamp, identities, crosses }
    return this.analogCache
  }

  findById(id: string, tenantId = DEFAULT_TENANT_ID): LocalProduct | null {
    const row = this.db.prepare(`
      SELECT id, tenant_id, sku, name, barcode, brand_id, category_id, unit,
             purchase_price, retail_price, qty_on_hand, reorder_point, notes, is_active,
             is_service, requires_core_return, core_deposit_amount, storage_bin,
             is_favorite, photo_url, specs_json, created_at, updated_at
      FROM products
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
    `).get(id, tenantId) as LocalProduct | undefined
    return row ? (this.attachAvailability([row], tenantId)[0] ?? null) : null
  }

  private supplierSkuIndex?: { expires: number; tenantId: string; ids: Map<string, string | null> }

  /** Reuse the SKU index across all analogues. Reject ambiguous and changed cards. */
  supplierCard(code: string, tenantId = DEFAULT_TENANT_ID) {
    if (!this.supplierSkuIndex || this.supplierSkuIndex.tenantId !== tenantId || this.supplierSkuIndex.expires < Date.now()) {
      const ids = new Map<string, string | null>()
      const rows = this.db.prepare('SELECT sku,id FROM products WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND sku IS NOT NULL')
        .all(tenantId) as Array<{ id: string; sku: string }>
      for (const row of rows) {
        const key = normalizeCatalogCode(row.sku)
        ids.set(key, ids.has(key) ? null : row.id)
      }
      this.supplierSkuIndex = { ids, expires: Date.now() + 10_000, tenantId }
    }
    const id = this.supplierSkuIndex.ids.get(code)
    const p = id && this.findById(id, tenantId)
    if (!p || !p.is_active || normalizeCatalogCode(p.sku) !== code) return null
    return { name: p.name, numbers: this.listCrossNumbers(p.id, tenantId).filter(row => row.source !== 'Старий артикул програми'),
      item: { id: p.id, sku: p.sku ?? '', name: p.name, qty_on_hand: Number(p.qty_on_hand), retail_price: Number(p.retail_price) } }
  }

  findBySku(sku: string, tenantId = DEFAULT_TENANT_ID): LocalProduct | null {
    const active = this.findStoredProductBySku(sku, tenantId, false)
    if (active) return this.attachAvailability([active as LocalProduct], tenantId)[0] ?? null

    // An old article is an identity alias only when its full normalized spelling
    // identifies exactly one active card. Never choose a partial/fuzzy name match.
    const aliases = this.batchAliasIndex?.tenantId === tenantId ? this.batchAliasIndex.ids : this.readAliasIndex(tenantId)
    const aliasIds = aliases.get(normalizeCatalogCode(sku))
    if (aliasIds?.size) {
      if (aliasIds.size !== 1) return null
      const matched = this.findById([...aliasIds][0], tenantId)
      return matched?.is_active === 1 ? matched : null
    }

    // Старі імпорти використовували код постачальника як SKU, а після
    // очищення дублів така картка лишилась tombstone. Використовуємо її як
    // місток до єдиної активної картки з тим самим штрихкодом або назвою.
    const deleted = this.findStoredProductBySku(sku, tenantId, true)
    if (!deleted?.deleted_at) return null
    return this.findActiveReplacement({
      id: deleted.id,
      sku: deleted.sku,
      name: deleted.name,
      barcode: deleted.barcode,
    }, deleted, tenantId)
  }

  private readAliasIndex(tenantId: string): AliasIndex {
    const index: AliasIndex = new Map()
    for (const row of this.db.prepare(`SELECT a.product_id,a.alias FROM product_aliases a JOIN products p
      ON p.id=a.product_id AND p.tenant_id=a.tenant_id WHERE a.tenant_id=? AND a.deleted_at IS NULL
      AND p.deleted_at IS NULL AND p.is_active=1`).all(tenantId) as {product_id:string;alias:string}[])
      addAliasIndex(index, row.product_id, row.alias)
    return index
  }

  private findStoredProductById(id: string, tenantId: string): (LocalProduct & { deleted_at: string | null }) | null {
    const row = this.db.prepare(`
      SELECT id, tenant_id, sku, name, barcode, brand_id, category_id, unit,
             purchase_price, retail_price, qty_on_hand, reorder_point, notes, is_active,
             is_service, requires_core_return, core_deposit_amount, storage_bin,
             is_favorite, photo_url, specs_json, created_at, updated_at, deleted_at
      FROM products
      WHERE id = ? AND tenant_id = ?
      LIMIT 1
    `).get(id, tenantId) as (LocalProduct & { deleted_at: string | null }) | undefined
    return row ?? null
  }

  private findStoredProductBySku(
    sku: string,
    tenantId: string,
    includeDeleted: boolean,
  ): (LocalProduct & { deleted_at: string | null }) | null {
    const raw = sku.normalize('NFKC').trim()
    if (!raw) return null

    const deletedClause = includeDeleted ? '' : 'AND deleted_at IS NULL'
    const exact = this.db.prepare(`
      SELECT id, tenant_id, sku, name, barcode, brand_id, category_id, unit,
             purchase_price, retail_price, qty_on_hand, reorder_point, notes, is_active,
             is_service, requires_core_return, core_deposit_amount, storage_bin,
             is_favorite, photo_url, specs_json, created_at, updated_at, deleted_at
      FROM products
      -- Compare SKUs on the covering UNIQUE(tenant_id, sku) index first; a plain
      -- "tenant_id = ? AND trim(sku) = ?" walked the listing index row by row (~35 ms).
      WHERE rowid IN (SELECT rowid FROM products WHERE tenant_id = ? AND trim(sku) = ? COLLATE NOCASE)
        ${deletedClause}
      ORDER BY CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END, updated_at DESC
      LIMIT 1
    `).get(tenantId, raw) as (LocalProduct & { deleted_at: string | null }) | undefined
    if (exact) return exact

    const lookup = normalizedSkuLookup(raw)
    if (!lookup) return null
    if (this.batchSkuIndex?.tenantId === tenantId) {
      const candidate = this.batchSkuIndex.rows.find(row => (includeDeleted || !row.deleted_at) && row.key === lookup)
      return candidate ? this.findStoredProductById(candidate.id, tenantId) : null
    }
    // A plain-ASCII SKU that differs only by case or surrounding spaces was already
    // matched above, so only SKUs with other characters (Cyrillic, full-width, tabs)
    // can still match after NFKC + Ukrainian upper-casing. Read just those keys from
    // the covering index instead of loading and sorting every product.
    const keys = this.db.prepare(`
      SELECT rowid AS row_id, sku FROM products
      WHERE tenant_id = ? AND sku GLOB '*[^ -~]*'
    `).all(tenantId) as unknown as Array<{ row_id: number; sku: string }>
    const rowIds = keys.filter(row => normalizedSkuLookup(row.sku) === lookup).map(row => row.row_id)
    if (!rowIds.length) return null
    const candidate = this.db.prepare(`
      SELECT id FROM products
      WHERE rowid IN (SELECT value FROM json_each(?))
        ${deletedClause}
      ORDER BY CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END, updated_at DESC
      LIMIT 1
    `).get(JSON.stringify(rowIds)) as { id: string } | undefined
    return candidate ? this.findStoredProductById(candidate.id, tenantId) : null
  }

  /** Видалена картка віддає артикул живій. Лише локально: сервер звільняє артикул сам, коли отримає живу картку. */
  private releaseArchivedSku(stored: { id: string; sku: string; deleted_at: string | null }, tenantId: string): void {
    const marked = archivedSkuMark(stored.sku, stored.id)
    this.db.prepare('UPDATE products SET sku = ? WHERE id = ? AND tenant_id = ? AND deleted_at IS NOT NULL').run(marked, stored.id, tenantId)
    if (this.batchSkuIndex?.tenantId === tenantId) {
      for (const row of this.batchSkuIndex.rows) if (row.id === stored.id) row.key = normalizedSkuLookup(marked)
    }
  }

  private restoreStoredProduct(
    stored: LocalProduct & { deleted_at: string | null },
    input: LocalProductUpsert,
    tenantId: string,
  ): LocalProduct {
    const restored = this.upsertProduct({
      ...input,
      id: stored.id,
      tenant_id: tenantId,
      is_active: true,
      qty_on_hand: Number(input.qty_on_hand ?? 0),
    })
    if (!restored) throw new Error('LOCAL_PRODUCT_RESTORE_FAILED')
    this.addProductOutbox('product.upsert', restored.id, {
      id: restored.id,
      tenant_id: tenantId,
      sku: restored.sku,
      name: restored.name,
      barcode: restored.barcode,
      brand_id: restored.brand_id,
      category_id: restored.category_id,
      unit: restored.unit,
      purchase_price: restored.purchase_price,
      retail_price: restored.retail_price,
      qty_on_hand: restored.qty_on_hand,
      reorder_point: (restored as any).reorder_point ?? 0,
      notes: (restored as any).notes ?? null,
      is_active: true,
      is_service: restored.is_service === 1,
      requires_core_return: restored.requires_core_return === 1,
      core_deposit_amount: Number(restored.core_deposit_amount ?? 0),
      storage_bin: restored.storage_bin,
      is_favorite: (restored as any).is_favorite === 1,
      photo_url: (restored as any).photo_url ?? null,
    })
    return restored
  }

  private mergedTargetId(id: string, tenantId: string): string | null {
    const row = this.db.prepare('SELECT specs_json FROM products WHERE id=? AND tenant_id=?').get(id, tenantId) as {specs_json:string} | undefined
    try {
      const target = JSON.parse(row?.specs_json || '{}').merged_into_product_id
      return typeof target === 'string' && target !== id ? target : null
    } catch { return null }
  }

  private findActiveReplacement(
    input: LocalProductUpsert,
    deletedProduct: LocalProduct & { deleted_at: string | null },
    tenantId: string,
  ): LocalProduct | null {
    const merged = this.mergedTargetId(deletedProduct.id, tenantId)
    if (merged) return this.findById(merged, tenantId)
    for (const barcode of [input.barcode, deletedProduct.barcode]) {
      const normalized = String(barcode ?? '').trim()
      if (!normalized) continue
      const byBarcode = this.findByBarcode(normalized, tenantId)
      if (byBarcode && byBarcode.id !== deletedProduct.id) return byBarcode
    }

    const wantedNames = new Set(
      [input.name, deletedProduct.name]
        .map((name) => normalizeSearchText(name))
        .filter((name) => name.length >= 6),
    )
    if (wantedNames.size === 0) return null

    const candidates = this.db.prepare(`
      SELECT id, tenant_id, sku, name, barcode, brand_id, category_id, unit,
             purchase_price, retail_price, qty_on_hand, reorder_point, notes, is_active,
             is_service, requires_core_return, core_deposit_amount, storage_bin,
             is_favorite, photo_url, specs_json, created_at, updated_at
      FROM products
      WHERE tenant_id = ?
        AND deleted_at IS NULL
        AND is_active = 1
        AND id <> ?
    `).all(tenantId, deletedProduct.id) as unknown as LocalProduct[]
    const exactNameMatches = candidates.filter((candidate) => wantedNames.has(normalizeSearchText(candidate.name)))
    return exactNameMatches.length === 1 ? (this.attachAvailability([exactNameMatches[0]], tenantId)[0] ?? null) : null
  }

  listProductBarcodes(tenantId = DEFAULT_TENANT_ID): Array<{ product_id: string; barcode: string; is_primary: number }> {
    return this.db.prepare(`
      SELECT product_id, barcode, is_primary
      FROM product_barcodes
      WHERE tenant_id = ?
        AND deleted_at IS NULL
      ORDER BY is_primary DESC, updated_at DESC
    `).all(tenantId) as Array<{ product_id: string; barcode: string; is_primary: number }>
  }

  findByBarcode(barcode: string, tenantId = DEFAULT_TENANT_ID): LocalProduct | null {
    const normalized = barcode.trim()
    if (!normalized) return null
    const compact = compactLookupCode(normalized)

    const row = this.db.prepare(`
      SELECT p.id, p.tenant_id, p.sku, p.name, p.barcode, p.brand_id,
             (SELECT br.name FROM brands br WHERE br.id = p.brand_id AND br.tenant_id = p.tenant_id AND br.deleted_at IS NULL) AS brand_name,
             p.category_id,
             (SELECT c.name FROM categories c WHERE c.id = p.category_id AND c.tenant_id = p.tenant_id AND c.deleted_at IS NULL) AS category_name,
             p.unit, p.purchase_price, p.retail_price, p.qty_on_hand, p.reorder_point, p.notes,
             p.is_active, p.is_service, p.requires_core_return, p.core_deposit_amount,
             p.storage_bin, p.is_favorite, p.photo_url, p.specs_json, p.created_at, p.updated_at
      FROM products p
      WHERE p.tenant_id = ?
        AND p.deleted_at IS NULL
        AND p.is_active = 1
        AND (p.barcode = ? OR p.barcode = ?)
      UNION
      SELECT p.id, p.tenant_id, p.sku, p.name, p.barcode, p.brand_id,
             (SELECT br.name FROM brands br WHERE br.id = p.brand_id AND br.tenant_id = p.tenant_id AND br.deleted_at IS NULL) AS brand_name,
             p.category_id,
             (SELECT c.name FROM categories c WHERE c.id = p.category_id AND c.tenant_id = p.tenant_id AND c.deleted_at IS NULL) AS category_name,
             p.unit, p.purchase_price, p.retail_price, p.qty_on_hand, p.reorder_point, p.notes,
             p.is_active, p.is_service, p.requires_core_return, p.core_deposit_amount,
             p.storage_bin, p.is_favorite, p.photo_url, p.specs_json, p.created_at, p.updated_at
      FROM product_barcodes b
      JOIN products p ON p.id = b.product_id
      WHERE b.tenant_id = ?
        AND b.deleted_at IS NULL
        AND (b.barcode = ? OR b.barcode = ?)
        AND p.deleted_at IS NULL
        AND p.is_active = 1
      LIMIT 1
    `).get(tenantId, normalized, compact, tenantId, normalized, compact) as LocalProduct | undefined

    return row ? (this.attachAvailability([row], tenantId)[0] ?? null) : null
  }
  listProducts(options: LocalProductListOptions = {}, tenantId = DEFAULT_TENANT_ID): LocalProductListResult {
    const raw = normalizeCatalogSearchQuery(options.query ?? '')
    const needles = productSearchNeedles(raw)
    const tokens = productSearchTokens(raw)
    const compact = compactLookupCode(raw)
    const limit = Math.max(1, Math.min(Number(options.limit ?? 100), 500))
    const offset = Math.max(0, Number(options.offset ?? 0) || 0)
    const availableQty = 'p.qty_on_hand - COALESCE(r.qty_reserved, 0)'
    const sortColumns: Record<LocalProductSortField, string> = {
      sku: 'p.sku COLLATE NOCASE',
      name: 'p.name COLLATE NOCASE',
      retail_price: 'p.retail_price',
      qty_on_hand: `(${availableQty})`,
      brand: 'br.name COLLATE NOCASE',
    }
    const sortField = options.sortField && sortColumns[options.sortField]
      ? options.sortField
      : null
    const sortDir = options.sortDir === 'desc' ? 'DESC' : 'ASC'

    const where = ['p.tenant_id = ?', 'p.deleted_at IS NULL', 'p.is_active = 1']
    const params: Array<string | number> = [tenantId]
    if (options.categoryId === '__uncategorized') {
      where.push("(p.category_id IS NULL OR p.category_id = '')")
    } else if (options.categoryId) {
      where.push('p.category_id = ?')
      params.push(options.categoryId)
    }
    if (options.brandId) {
      where.push('p.brand_id = ?')
      params.push(options.brandId)
    }
    if (options.lowStock) {
      where.push('p.qty_on_hand <= p.reorder_point')
    }
    const stockClause = catalogStockFilterClause(options.stockFilter)
    if (stockClause) where.push(stockClause)
    if (options.favorites === true) {
      where.push('p.is_favorite = 1')
    }
    if (raw) {
      const indexedClauses = needles.map(() => 'p.search_text LIKE ?')
      const indexedParams = needles.map(needle => `%${needle}%`)
      const languageGroups = catalogLanguageTokenGroups(raw)
      if (languageGroups.some(group => group.length > 1)) {
        indexedClauses.push(`(${languageGroups.map(group => `(${group.map(() => 'p.search_text LIKE ?').join(' OR ')})`).join(' AND ')})`)
        indexedParams.push(...languageGroups.flat().map(token => `%${token}%`))
      }
      // 22.11.2026 («фанта ж/б» не знаходило «Фанта-Оранж 0,33 ж/б»): однолітерні слова запиту раніше відкидались,
      // і запит з одним довгим словом лишався без пошуку по словах. Тепер довгі слова шукаємо як частину тексту,
      // а однолітерні — лише як окреме слово, щоб «о» не збігалося з кожною назвою.
      const shortWords = productSearchShortWords(raw)
      if (tokens.length > 1 || (tokens.length === 1 && shortWords.length > 0)) {
        indexedClauses.push(`(${[...tokens.map(() => 'p.search_text LIKE ?'), ...shortWords.map(() => "(' ' || p.search_text || ' ') LIKE ?")].join(' AND ')})`)
        indexedParams.push(...tokens.map(token => `%${token}%`), ...shortWords.map(word => `% ${word} %`))
      }
      const looseCodes = codeSearchClauses(raw, tenantId)
      const searchClauses = [
        ...indexedClauses,
        'p.sku = ?',
        'p.sku = ?',
        'p.barcode = ?',
        'p.barcode = ?',
        'p.barcode LIKE ?',
        'p.name LIKE ?',
        `p.id IN (
          SELECT b.product_id FROM product_barcodes b
          WHERE b.tenant_id = ?
            AND b.deleted_at IS NULL
            AND (b.barcode = ? OR b.barcode = ? OR b.barcode LIKE ?)
        )`,
        `p.id IN (
          SELECT a.product_id FROM product_aliases a
          WHERE a.tenant_id = ?
            AND a.deleted_at IS NULL
            AND (a.alias LIKE ? OR a.alias LIKE ?)
        )`,
        `p.id IN (
          SELECT x.product_id FROM product_cross_numbers x
          WHERE x.tenant_id = ?
            AND x.deleted_at IS NULL
            AND (x.cross_number = ? OR x.cross_number = ? OR x.cross_number LIKE ?)
        )`,
        // 27.11.2026: артикул і крос-номер — без огляду на дефіси, пробіли, крапки й слеші.
        ...looseCodes.clauses,
      ]
      const searchParams: Array<string | number> = [
        ...indexedParams,
        raw,
        compact,
        raw,
        compact,
        `%${raw}%`,
        `%${raw}%`,
        tenantId,
        raw,
        compact,
        `%${raw}%`,
        tenantId,
        `%${raw}%`,
        `%${compact}%`,
        tenantId,
        raw,
        compact,
        `%${raw}%`,
        ...looseCodes.params,
      ]
      where.push(`(${searchClauses.join(' OR ')})`)
      params.push(...searchParams)
    }

    const whereSql = where.join(' AND ')
    // Наявність визначаємо ДО LIMIT/OFFSET, за тим самим доступним
    // залишком, який показуємо касиру. Інакше кожна сторінка має власну
    // групу «нема», після якої знову з'являються наявні товари.
    const rank = catalogSearchRank(raw, compact, availableQty)
    const orderParts: string[] = [...rank.parts]
    const dataParams = [...params, ...rank.params]
    if (sortField) {
      orderParts.push(`${sortColumns[sortField]} ${sortDir}`)
    } else {
      orderParts.push('p.is_favorite DESC')
    }
    if (sortField !== 'name') orderParts.push('p.name COLLATE NOCASE ASC')
    orderParts.push('p.id ASC')

    // Окремий підрахунок (≈35 мс на 16 тис. товарів) лише коли сторінка повна: інакше «всього» = offset + рядків.
    const countTotal = () => this.db.prepare(`
      SELECT COUNT(*) AS total
      FROM products p
      WHERE ${whereSql}
    `).get(...params) as { total?: number } | undefined

    const data = this.db.prepare(`
      WITH active_reserves AS (
        SELECT product_id, SUM(qty) AS qty_reserved
        FROM stock_reserves
        WHERE tenant_id = ? AND released_at IS NULL AND deleted_at IS NULL
          AND (expires_at IS NULL OR unixepoch(expires_at) > unixepoch('now'))
        GROUP BY product_id
      ), matching_page AS MATERIALIZED (
        SELECT p.id, COALESCE(r.qty_reserved, 0) AS qty_reserved
        FROM products p${raw ? " INDEXED BY idx_products_active_search" : ""}
        LEFT JOIN active_reserves r ON r.product_id = p.id
        LEFT JOIN brands br ON br.id = p.brand_id AND br.tenant_id = p.tenant_id AND br.deleted_at IS NULL
        WHERE ${whereSql}
        ORDER BY ${orderParts.join(', ')}
        LIMIT ? OFFSET ?
      )
      SELECT p.id, p.tenant_id, p.sku, p.name, p.barcode,
             p.brand_id, br.name AS brand_name, p.category_id, c.name AS category_name,
             p.unit, p.purchase_price, p.retail_price, p.qty_on_hand, p.reorder_point,
             COALESCE(r.qty_reserved, 0) AS qty_reserved, (${availableQty}) AS qty_available,
             p.notes, p.is_active, p.is_service, p.requires_core_return, p.core_deposit_amount,
             p.storage_bin, p.is_favorite, p.photo_url, p.specs_json, p.created_at, p.updated_at,
             (SELECT COUNT(DISTINCT upper(replace(replace(replace(replace(trim(x.cross_number), ' ', ''), '-', ''), '/', ''), '.', '')))
              FROM product_cross_numbers x
              WHERE x.tenant_id = p.tenant_id AND x.product_id = p.id
                AND x.deleted_at IS NULL AND trim(x.cross_number) <> '') AS cross_numbers_count
      FROM matching_page r
      JOIN products p ON p.id = r.id
      LEFT JOIN brands br ON br.id = p.brand_id AND br.tenant_id = p.tenant_id AND br.deleted_at IS NULL
      LEFT JOIN categories c ON c.id = p.category_id AND c.tenant_id = p.tenant_id AND c.deleted_at IS NULL
      ORDER BY ${orderParts.join(', ')}
    `).all(tenantId, ...dataParams, limit, offset, ...rank.params) as unknown as LocalProduct[]

    const total = data.length < limit && (data.length > 0 || offset === 0) ? offset + data.length : Number(countTotal()?.total ?? data.length)
    return { data, total }
  }

  listCategories(tenantId = DEFAULT_TENANT_ID): LocalCatalogCategory[] {
    return this.db.prepare(`
      SELECT c.id, c.name, c.sort_order, coalesce(t.n, 0) AS product_count
      FROM categories c LEFT JOIN (
        SELECT tenant_id, category_id, count(*) n FROM products
        WHERE deleted_at IS NULL AND category_id IS NOT NULL GROUP BY tenant_id, category_id
      ) t ON t.tenant_id=c.tenant_id AND t.category_id=c.id
      WHERE c.tenant_id = ? AND c.deleted_at IS NULL
        AND c.id NOT IN (
          SELECT o.aggregate_id FROM sync_outbox o
          WHERE o.tenant_id = ?
            AND o.aggregate_type = 'category'
            AND o.aggregate_id IS NOT NULL
            AND o.operation_type = 'category.deleted'
            AND o.status <> 'synced'
        )
      ORDER BY sort_order ASC, name COLLATE NOCASE ASC, id ASC
    `).all(tenantId, tenantId) as unknown as LocalCatalogCategory[]
  }

  listBrands(tenantId = DEFAULT_TENANT_ID): LocalCatalogBrand[] {
    return this.db.prepare(`
      SELECT id, name, country
      FROM brands
      WHERE tenant_id = ? AND deleted_at IS NULL
        AND id NOT IN (
          SELECT o.aggregate_id FROM sync_outbox o
          WHERE o.tenant_id = ?
            AND o.aggregate_type = 'brand'
            AND o.aggregate_id IS NOT NULL
            AND o.operation_type = 'brand.deleted'
            AND o.status <> 'synced'
        )
      ORDER BY name COLLATE NOCASE ASC, id ASC
    `).all(tenantId, tenantId) as unknown as LocalCatalogBrand[]
  }
  createCategory(name: string, sortOrder = 0, tenantId = DEFAULT_TENANT_ID): LocalCatalogCategory {
    return this.db.transaction(() => this.createCategoryInTransaction(name, sortOrder, tenantId))
  }

  private createCategoryInTransaction(name: string, sortOrder: number, tenantId: string): LocalCatalogCategory {
    const cleanName = name.trim().replace(/\s+/g, ' ')
    if (!cleanName) throw new Error('Вкажіть назву папки')
    if (cleanName.length > 120) throw new Error('Назва папки має містити не більше 120 символів')
    const normalized = cleanName.normalize('NFKC').toLocaleLowerCase('uk-UA')
    const existing = (this.db.prepare(`
      SELECT id, name FROM categories WHERE tenant_id = ? AND deleted_at IS NULL
    `).all(tenantId) as Array<{ id: string; name: string }>).find(row =>
      row.name.trim().replace(/\s+/g, ' ').normalize('NFKC').toLocaleLowerCase('uk-UA') === normalized)
    if (existing) throw new Error('Така папка вже існує')
    const id = randomUUID()
    const timestamp = nowIso()
    this.db.prepare(`
      INSERT INTO categories (id, tenant_id, name, sort_order, dirty_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, tenantId, cleanName, sortOrder, timestamp, timestamp, timestamp)
    this.addCatalogOutbox('category', id, 'category.upsert', { id, name: cleanName, sort_order: sortOrder }, tenantId, timestamp)
    return { id, name: cleanName, sort_order: sortOrder }
  }

  updateCategory(id: string, name: string, tenantId = DEFAULT_TENANT_ID): LocalCatalogCategory {
    return this.db.transaction(() => this.updateCategoryInTransaction(id, name, tenantId))
  }

  private updateCategoryInTransaction(id: string, name: string, tenantId: string): LocalCatalogCategory {
    const cleanName = name.trim().replace(/\s+/g, ' ')
    if (!cleanName) throw new Error('Вкажіть назву папки')
    if (cleanName.length > 120) throw new Error('Назва папки має містити не більше 120 символів')
    const key = cleanName.normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('uk-UA')
    const duplicates = this.db.prepare('SELECT name FROM categories WHERE tenant_id = ? AND id <> ? AND deleted_at IS NULL')
      .all(tenantId, id) as Array<{ name: string }>
    if (duplicates.some(row => row.name.trim().normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('uk-UA') === key)) {
      throw new Error('Така папка вже існує')
    }
    const timestamp = nowIso()
    const result = this.db.prepare(`
      UPDATE categories SET name = ?, dirty_at = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
    `).run(cleanName, timestamp, timestamp, id, tenantId)
    if (Number(result.changes) === 0) throw new Error('Папку не знайдено')
    const row = this.db.prepare('SELECT id, name, sort_order FROM categories WHERE id = ? AND tenant_id = ?')
      .get(id, tenantId) as unknown as LocalCatalogCategory
    this.addCatalogOutbox('category', id, 'category.upsert', row, tenantId, timestamp)
    return row
  }

  deleteCategory(id: string, tenantId = DEFAULT_TENANT_ID): { ok: true } {
    const timestamp = nowIso()
    this.db.transaction(() => {
      if (!this.referenceExists('categories', id, tenantId)) return
      this.db.prepare(`
        UPDATE products SET category_id = NULL, dirty_at = ?, updated_at = ?
        WHERE tenant_id = ? AND category_id = ? AND deleted_at IS NULL
      `).run(timestamp, timestamp, tenantId, id)
      this.db.prepare(`
        UPDATE categories SET deleted_at = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(timestamp, timestamp, timestamp, id, tenantId)
      this.addCatalogOutbox('category', id, 'category.deleted', { id }, tenantId, timestamp)
    })
    return { ok: true }
  }

  createBrand(name: string, country: string | null = null, tenantId = DEFAULT_TENANT_ID): LocalCatalogBrand {
    return this.db.transaction(() => this.createBrandInTransaction(name, country, tenantId))
  }

  private createBrandInTransaction(name: string, country: string | null, tenantId: string): LocalCatalogBrand {
    const cleanName = name.trim()
    if (!cleanName) throw new Error('Вкажіть назву бренду')
    const normalized = cleanName.normalize('NFKC').toLocaleLowerCase('uk-UA')
    const matches = (this.db.prepare('SELECT id, name, country, deleted_at FROM brands WHERE tenant_id = ?').all(tenantId) as Array<{id:string;name:string;country:string|null;deleted_at:string|null}>)
      .filter(row => row.name.trim().normalize('NFKC').toLocaleLowerCase('uk-UA') === normalized)
    if (matches.some(row => !row.deleted_at)) throw new Error('Такий бренд вже існує')
    if (matches.length > 1) throw new Error('В архіві є кілька брендів з такою назвою. Потрібна перевірка власника.')
    if (matches[0]) {
      const row = { id: matches[0].id, name: cleanName, country: country ?? matches[0].country }
      const timestamp = nowIso()
      this.db.prepare('UPDATE brands SET name = ?, country = ?, deleted_at = NULL, dirty_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').run(row.name, row.country, timestamp, timestamp, row.id, tenantId)
      this.addCatalogOutbox('brand', row.id, 'brand.upsert', row, tenantId, timestamp)
      return row
    }
    const id = randomUUID()
    const timestamp = nowIso()
    this.db.prepare(`
      INSERT INTO brands (id, tenant_id, name, country, dirty_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, tenantId, cleanName, country, timestamp, timestamp, timestamp)
    const row = { id, name: cleanName, country }
    this.addCatalogOutbox('brand', id, 'brand.upsert', row, tenantId, timestamp)
    return row
  }

  updateBrand(id: string, input: { name?: string; country?: string | null }, tenantId = DEFAULT_TENANT_ID): LocalCatalogBrand {
    return this.db.transaction(() => this.updateBrandInTransaction(id, input, tenantId))
  }

  private updateBrandInTransaction(id: string, input: { name?: string; country?: string | null }, tenantId: string): LocalCatalogBrand {
    const current = this.db.prepare(`
      SELECT id, name, country FROM brands
      WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL
    `).get(id, tenantId) as unknown as LocalCatalogBrand | undefined
    if (!current) throw new Error('Бренд не знайдено')
    const next = { id, name: input.name?.trim() || current.name, country: input.country !== undefined ? input.country : current.country }
    const timestamp = nowIso()
    this.db.prepare(`
      UPDATE brands SET name = ?, country = ?, dirty_at = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ?
    `).run(next.name, next.country, timestamp, timestamp, id, tenantId)
    this.addCatalogOutbox('brand', id, 'brand.upsert', next, tenantId, timestamp)
    return next
  }

  deleteBrand(id: string, tenantId = DEFAULT_TENANT_ID): { ok: true } {
    const timestamp = nowIso()
    this.db.transaction(() => {
      this.db.prepare(`
        UPDATE products SET brand_id = NULL, dirty_at = ?, updated_at = ?
        WHERE tenant_id = ? AND brand_id = ? AND deleted_at IS NULL
      `).run(timestamp, timestamp, tenantId, id)
      this.db.prepare(`
        UPDATE brands SET deleted_at = ?, dirty_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?
      `).run(timestamp, timestamp, timestamp, id, tenantId)
      this.addCatalogOutbox('brand', id, 'brand.deleted', { id }, tenantId, timestamp)
    })
    return { ok: true }
  }

  generateBarcodeOnly(tenantId = DEFAULT_TENANT_ID): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      const body = `200${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')}`
      const digits = body.split('').map(Number)
      const sum = digits.reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 1 : 3), 0)
      const barcode = `${body}${(10 - (sum % 10)) % 10}`
      if (!this.findByBarcode(barcode, tenantId)) return barcode
    }
    throw new Error('Не вдалося згенерувати унікальний штрихкод')
  }
  listStaff(tenantId = DEFAULT_TENANT_ID): any[] {
    return (this.db.prepare(`
      SELECT id, full_name, role, phone, is_active, base_rate, rate_period, created_at
      FROM staff_users
      WHERE tenant_id = ? AND deleted_at IS NULL
      ORDER BY is_active DESC, full_name COLLATE NOCASE ASC
    `).all(tenantId) as any[]).map((row) => ({
      ...row,
      email: '',
      is_active: row.is_active === 1,
      base_rate: Number(row.base_rate ?? 0),
      rate_period: row.rate_period === 'month' ? 'month' : 'day',
    }))
  }

  getSettings(): any {
    const defaults = {
      id: 'local-shop',
      shop_name: 'Forsage',
      shop_address: null,
      phone: null,
      max_discount_pct: 100,
      allow_negative_qty: false,
      return_days: 14,
      currency: 'UAH',
      default_debt_limit_kopecks: 0,
      quick_percents: [20, 30, 50],
      markup_rules: [],
      category_markups: [],
      price_tiers: [{ id: 'default', name: 'Звичайна ціна', discount_pct: 0, is_default: true, sort_order: 0, created_at: '' }],
      price_rounding_enabled: false,
      price_rounding_step: 100,
      price_rounding_dir: 'nearest',
      employee_discount_pct: 0,
      vin_decoder_url: null,
      vin_decoder_api_key: null,
      auto_print_receipt: false,
      receipt_width_mm: 58,
      owner_telegram_chat_id: null,
      prro_enabled: false,
      prro_provider: 'kashalot',
      kashalot_license_key: null,
      kashalot_pin: null,
      bank_terminal_enabled: false,
      terminal_provider: 'mock',
      privatbank_terminal_ip: null,
      privatbank_terminal_port: null,
      privatbank_merchant_id: null,
    }
    const row = this.db.prepare("SELECT value_json FROM app_meta WHERE key = 'shop_settings'")
      .get() as { value_json: string } | undefined
    if (!row) return defaults
    try {
      return { ...defaults, ...JSON.parse(row.value_json) }
    } catch {
      return defaults
    }
  }

  updateSettings(input: any, tenantId = DEFAULT_TENANT_ID, expected?: Record<string, unknown>): any {
    return this.db.transaction(() => this.saveSettingsInTransaction(input, tenantId, expected))
  }

  private saveSettingsInTransaction(input: any, tenantId: string, expected?: Record<string, unknown>): any {
    const current = this.getSettings()
    for (const key of Object.keys(expected ?? {})) {
      if (Object.hasOwn(input, key) && JSON.stringify(current[key] ?? null) !== JSON.stringify(expected![key] ?? null)
        && JSON.stringify(current[key]) !== JSON.stringify(input[key])) {
        throw new Error('Налаштування вже змінили на іншому ПК. Оновіть дані та перевірте зміни перед збереженням.')
      }
    }
    if (Array.isArray(input?.markup_rules)) {
      const rules = [...input.markup_rules].sort((a, b) => a.minPrice - b.minPrice)
      for (const [i, rule] of rules.entries()) {
        if (![rule.minPrice, rule.maxPrice, rule.markupPct].every(Number.isSafeInteger)
          || rule.minPrice < 0 || rule.maxPrice <= rule.minPrice || rule.markupPct < 0)
          throw new Error('Перевірте межі цін і цілий відсоток націнки.')
        if (i && rule.minPrice < rules[i - 1].maxPrice) throw new Error('Діапазони націнок перетинаються.')
      }
    }
    const timestamp = nowIso()
    const transientKeys = new Set([
      'price_tier_upserts',
      'price_tier_deleted_ids',
      'category_markup_upserts',
      'category_markup_deleted_ids',
    ])
    const persistentInput = Object.fromEntries(
      Object.entries(input ?? {}).filter(([key]) => !transientKeys.has(key)),
    )
    const settings = { ...current, ...persistentInput, id: 'local-shop' }
    this.db.prepare(`
      INSERT INTO app_meta(key, value_json, updated_at)
      VALUES ('shop_settings', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `).run(JSON.stringify(settings), timestamp)
    // Синхронізуємо лише змінені поля. Повна застаріла копія налаштувань
    // не повинна перезаписувати нові значення, збережені у веб-версії.
    this.addCatalogOutbox('settings', 'shop', 'settings.updated', input, tenantId, timestamp)
    return settings
  }
  // Усі підбори використовують той самий порядок, що й повний каталог.
  /**
   * 21.11.2026 (рішення власника): продаж у мінус дозволено, а товари з від'ємним залишком
   * потрапляють у «Аналітика → Перерахунок». Рядок зникає сам після ревізії чи приходу.
   */
  listNegativeStock(tenantId = DEFAULT_TENANT_ID): Array<{
    id: string; sku: string | null; name: string; unit: string | null; qty_on_hand: number
    last_sale_at: string | null; last_cashier: string | null
  }> {
    return this.db.prepare(`
      SELECT p.id, p.sku, p.name, p.unit, p.qty_on_hand,
        (SELECT s.created_at FROM sale_items si JOIN sales s ON s.id = si.sale_id
          WHERE si.product_id = p.id AND s.tenant_id = p.tenant_id AND s.status = 'completed'
          ORDER BY s.created_at DESC LIMIT 1) AS last_sale_at,
        (SELECT u.full_name FROM sale_items si JOIN sales s ON s.id = si.sale_id
          LEFT JOIN staff_users u ON u.id = s.cashier_id
          WHERE si.product_id = p.id AND s.tenant_id = p.tenant_id AND s.status = 'completed'
          ORDER BY s.created_at DESC LIMIT 1) AS last_cashier
      FROM products p
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND COALESCE(p.is_service, 0) = 0 AND p.qty_on_hand < 0
      ORDER BY p.qty_on_hand ASC, p.name
    `).all(tenantId) as never
  }

  listPopular(tenantId = DEFAULT_TENANT_ID, limit = 50): LocalProduct[] {
    return this.listProducts({ limit }, tenantId).data
  }

  searchProducts(query: string, tenantId = DEFAULT_TENANT_ID, limit = 20): LocalProduct[] {
    const raw = normalizeCatalogSearchQuery(query)
    if (!raw) return []

    const exact = this.findByBarcode(raw, tenantId)
    if (exact) return [exact]

    return this.listProducts({ query: raw, limit }, tenantId).data
  }
  private attachAvailability(products: LocalProduct[], tenantId: string): LocalProduct[] {
    if (products.length === 0) return products
    const productIds = [...new Set(products.map((product) => product.id))]
    const placeholders = productIds.map(() => '?').join(',')
    const reserveRows = this.db.prepare(
      `SELECT product_id, COALESCE(SUM(qty), 0) AS qty_reserved
       FROM stock_reserves
       WHERE tenant_id = ?
         AND product_id IN (${placeholders})
         AND released_at IS NULL
         AND deleted_at IS NULL
         AND (expires_at IS NULL OR unixepoch(expires_at) > unixepoch('now'))
       GROUP BY product_id`,
    ).all(tenantId, ...productIds) as Array<{ product_id: string; qty_reserved: number }>
    const reservedByProduct = new Map(
      reserveRows.map((row) => [row.product_id, Number(row.qty_reserved ?? 0)]),
    )
    return products.map((product) => {
      const qtyReserved = reservedByProduct.get(product.id) ?? 0
      return {
        ...product,
        qty_reserved: qtyReserved,
        qty_available: Number(product.qty_on_hand ?? 0) - qtyReserved,
      }
    })
  }
  private addCatalogOutbox(
    aggregateType: 'category' | 'brand' | 'settings',
    aggregateId: string,
    operationType: string,
    payload: unknown,
    tenantId: string,
    timestamp: string,
  ): void {
    this.db.prepare(`
      INSERT INTO sync_outbox (
        operation_id, tenant_id, device_id, aggregate_type, aggregate_id,
        operation_type, payload_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(randomUUID(), tenantId, this.db.deviceId, aggregateType, aggregateId, operationType, JSON.stringify(payload), timestamp)
  }
  private normalizeProductReferences(input: LocalProductUpsert, tenantId: string): LocalProductUpsert {
    const brandId = input.brand_id?.trim()
    const categoryId = input.category_id?.trim()
    return {
      ...input,
      brand_id: brandId && this.referenceExists('brands', brandId, tenantId) ? brandId : null,
      category_id: categoryId && this.referenceExists('categories', categoryId, tenantId) ? categoryId : null,
    }
  }
  private referenceExists(table: 'brands' | 'categories', id: string, tenantId: string): boolean {
    const row = this.db.prepare(`SELECT 1 AS ok FROM ${table} WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL LIMIT 1`).get(id, tenantId)
    return Boolean(row)
  }

  private addProductOutbox(operationType: 'product.upsert' | 'product.deleted', productId: string, payload: LocalProductUpsert): void {
    const timestamp = nowIso()
    const tenantId = payload.tenant_id ?? DEFAULT_TENANT_ID
    // A pending/failed payload may already have reached the server. Never reuse
    // its identity for a new edit: a late acknowledgement would lose that edit.
    // A fresh sequence also keeps edits after corrections/deletions in order.
    // Retire obsolete versions without mutating their payloads or identities.

    this.db.prepare(`
      INSERT INTO sync_outbox (
        operation_id, tenant_id, device_id, aggregate_type, aggregate_id,
        operation_type, payload_json, status, created_at
      )
      VALUES (?, ?, ?, 'product', ?, ?, ?, 'pending', ?)
    `).run(
      randomUUID(), tenantId, this.db.deviceId, productId,
      operationType, JSON.stringify(payload), timestamp,
    )
    if (operationType === 'product.upsert' && payload.stock_correction !== true) {
      // Replace only obsolete ordinary card versions, not stock corrections,
      // deletions, in-flight work or unreadable payloads. This runs in the
      // caller's transaction, so a failed old card cannot block its new fix.
      const versions = this.db.prepare(`
        SELECT sequence, payload_json FROM sync_outbox
        WHERE tenant_id = ? AND aggregate_type = 'product' AND aggregate_id = ?
          AND operation_type = 'product.upsert' AND status IN ('pending', 'failed')
        ORDER BY sequence DESC
      `).all(tenantId, productId) as Array<{ sequence: number; payload_json: string }>
      const retire = this.db.prepare(`
        UPDATE sync_outbox
        SET status = 'synced', synced_at = ?, next_attempt_at = NULL,
            last_error = 'Замінено новішою версією товару'
        WHERE sequence = ? AND status IN ('pending', 'failed')
      `)
      // The first row is the operation just appended by this transaction.
      for (const version of versions.slice(1)) {
        let previous: unknown
        try { previous = JSON.parse(version.payload_json) } catch { continue }
        if (!previous || typeof previous !== 'object' || Array.isArray(previous)
          || (previous as { stock_correction?: unknown }).stock_correction === true) continue
        retire.run(timestamp, version.sequence)
      }
    }
  }
}
