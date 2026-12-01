import Papa from 'papaparse'
import { convertSupplyPrices, parseSupplyText, type AiSupplyInput, type AiSupplyRow } from '@/features/ai/aiSupplyImport'
import { columnCurrency, stripCurrency, type InvoiceCurrency } from './invoiceImportCurrency'
import { assertSupplyPriceHeader, assertSupplyQuantityHeader } from '@/features/ai/aiSupplySourceGuard'
import { readAiSupplyInput } from '@/features/ai/readAiSupplyInput'
import { cleanImportCell, guessInvoiceImport, makeDraftItem, type InvoiceImportField, type InvoiceImportMapping, type LineItem } from './invoiceFormModel'

const labels: Record<InvoiceImportField, string> = { sku: 'Артикул', name: 'Назва', barcode: 'Штрихкод', unit: 'Одиниця', qty: 'Кількість', purchase: 'Закупівля', retail: 'Ціна продажу', storage_bin: 'Комірка', total: 'Сума' }
const ordered = Object.keys(labels) as InvoiceImportField[]
type Reader = (input: { text?: string }) => Promise<AiSupplyInput>
export function assertInvoiceSource(parsed: AiSupplyInput): void {
  if (parsed.reviewReason) throw new Error(parsed.reviewReason)
  if (parsed.sourceCurrency) throw new Error(`У файлі ${parsed.sourceCurrency}. Спочатку вкажіть курс у наявному ШІ-розборі; валютну ціну не записано як гривні.`)
}
export function supplyRowsForInvoicePreview(products: AiSupplyRow[]): unknown[][] {
  return [ordered.map(key => labels[key]), ...products.map(p => [p.sku ?? '', p.name, p.barcode ?? '', p.unit ?? 'шт', p.qty, p.purchase_price_uah, p.retail_price_uah ?? '', p.storage_bin ?? ''])]
}
export function supplyRowsToInvoiceItems(products: AiSupplyRow[]): LineItem[] {
  return products.map(p => makeDraftItem({ product_name: p.name, sku: p.sku ?? '', barcode: p.barcode ?? '', unit: p.unit ?? 'шт', qty: p.qty,
    purchase_price: Math.round(p.purchase_price_uah * 100), retail_price: Math.round((p.retail_price_uah ?? 0) * 100), total: Math.round(p.qty * Math.round(p.purchase_price_uah * 100)), storage_bin: p.storage_bin ?? null }))
}

/** Try the exact same local reader as the assistant. Headerless six-column input
 * remains supported, but goes through its strict numeric validation too. */
export async function prepareInvoiceClipboard(text: string, read: Reader = readAiSupplyInput): Promise<{ products?: AiSupplyRow[]; rows?: unknown[][] }> {
  const parsed = await read({ text })
  assertInvoiceSource(parsed)
  if (parsed.products.length) return { products: parsed.products }
  const rows = Papa.parse<string[]>(text, { delimiter: text.includes('\t') ? '\t' : '', skipEmptyLines: 'greedy' }).data
  if (guessInvoiceImport(rows).headerRow !== null) return { rows }
  if (!rows.length || rows.some(row => row.length < 4 || row.length > 6)) throw new Error('Не вдалося визначити колонки. Додайте заголовки «Назва», «Кількість», «Закупівля»; жоден рядок не додано.')
  const legacy = await read({ text: Papa.unparse([['Артикул', 'Назва', 'Кількість', 'Закупівля', 'Ціна продажу', 'Комірка'], ...rows], { delimiter: '\t' }) })
  assertInvoiceSource(legacy)
  if (!legacy.products.length) throw new Error('Не вдалося прочитати всі рядки; жоден товар не додано.')
  return { products: legacy.products }
}

/** Manual mapping changes column roles, never the validation of their values. */
export interface CheckedInvoiceImport { items: LineItem[]; skipped: number; error?: string; currency?: InvoiceCurrency | null }
/** Числова клітинка (кількість, ціна): «2», «1 450,00», «2.50 $». */
function isAmount(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value)
  const text = cleanImportCell(stripCurrency(value)).replace(/\s/g, '')
  return /^\d+(?:[.,]\d+)?$/.test(text) || /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text)
}

/** Останній рядок товарів: далі йдуть «Разом», суми прописом, підписи — їх у накладну не беремо. */
export function guessEndRow(rows: unknown[][], mapping: InvoiceImportMapping, startRow: number): number {
  if (mapping.qty === null || mapping.purchase === null) return rows.length - 1
  for (let index = rows.length - 1; index >= startRow; index--) {
    const row = rows[index] ?? []
    const named = mapping.name === null || cleanImportCell(row[mapping.name])
    if (named && isAmount(row[mapping.qty]) && isAmount(row[mapping.purchase])) return index
  }
  return rows.length - 1
}

/** «GCH-065 (2/102)», «НП-1894 (144/12)»: у дужках — пакування постачальника, а не частина артикула. */
export function supplierArticle(value: string): string {
  return value.replace(/\s*\(+\d+(?:\/\d+)*\)\s*$/, '').trim()
}

export function buildCheckedInvoiceImport(rows: unknown[][], mapping: InvoiceImportMapping, startRow: number, headerRow: number | null, numericRows?: unknown[][], options: { rate?: number | null; endRow?: number | null } = {}): CheckedInvoiceImport {
  if (!rows.length) return { items: [], skipped: 0 }
  let currency: InvoiceCurrency | null = null
  try {
    if (mapping.name === null || mapping.qty === null || mapping.purchase === null) throw new Error('Виберіть колонки назви, кількості та закупівельної ціни.')
    const mapped = ordered.filter(key => mapping[key] !== null)
    if (new Set(mapped.map(key => mapping[key])).size !== mapped.length) throw new Error('Одна колонка не може бути кількома полями одночасно.')
    const width = Math.max(...rows.map(row => row.length))
    const original = headerRow === null ? [] : rows[headerRow] ?? []
    if (original.length) {
      assertSupplyPriceHeader(original[mapping.purchase], 'Колонка закупівлі')
      assertSupplyQuantityHeader(original[mapping.qty], 'Колонка кількості')
    }
    currency = columnCurrency(rows, mapping.purchase, headerRow, startRow)
    // 01.12.2026: невибрані колонки більше не беруть участі в розборі під своїми назвами — «Код» поруч з «Артикулом»
    // давав відмову «кілька колонок одного типу». Сума рядка — лише та колонка, яку вибрано для звірки.
    const headers = Array.from({ length: width }, (_, index) => 'Колонка ' + (index + 1))
    for (const key of mapped) headers[mapping[key]!] = labels[key]
    const money = new Set([mapping.qty, mapping.purchase, mapping.retail, mapping.total])
    const end = Math.min(rows.length - 1, options.endRow ?? rows.length - 1)
    let skipped = 0
    const source: number[] = []
    const selected = rows.slice(startRow, end + 1).map((row, offset) => row.map((cell, column) => {
      const raw = numericRows?.[startRow + offset]?.[column]
      // Codes keep formatted leading zeroes; numbers keep actual cell precision.
      if ([mapping.qty, mapping.purchase, mapping.retail].includes(column) && typeof raw === 'number') return raw
      return money.has(column) ? stripCurrency(cell) : cell
    })).filter((row, offset) => {
      if (original.length && JSON.stringify(row.map(cleanImportCell)) === JSON.stringify(original.map(cleanImportCell))) return false
      // Рядок-група («R14», «Акустика») чи повтор шапки на новій сторінці: ні кількості, ні ціни — це не товар.
      if (!cleanImportCell(row[mapping.qty!]) && !cleanImportCell(row[mapping.purchase!])) { skipped += 1; return false }
      source.push(startRow + offset)
      return true
    })
    if (!selected.length) throw new Error('Між вибраними рядками немає товарів. Перевірте рядки «з» і «по».')
    let parsed: AiSupplyInput
    try { parsed = parseSupplyText(Papa.unparse([headers, ...selected], { delimiter: '\t' })) }
    catch (error) {
      // Номер рядка — такий, як у вікні (розбір рахує свою шапку й пропущені рядки інакше).
      let message = (error instanceof Error ? error.message : String(error))
        .replace(/«Буфер \/ текст», рядок (\d+)/, (_, n: string) => `Рядок ${(source[Number(n) - 2] ?? Number(n) - 2) + 1}`)
      if (/не збігається із сумою/.test(message) && mapping.total !== null) message += ' Якщо постачальник так округлює копійки — над колонкою суми виберіть «— не брати —».'
      throw new Error(message)
    }
    if (parsed.reviewReason) throw new Error(parsed.reviewReason)
    // Валюту, яку розбір знайшов у підсумку чи примітці, теж не пропускаємо як гривні.
    currency ??= (parsed.sourceCurrency as InvoiceCurrency | undefined) ?? null
    if (!parsed.products.length) throw new Error('Не вдалося перевірити всі рядки. Перевірте колонки; жоден товар не пропущено.')
    let products = parsed.products.map(product => product.sku ? { ...product, sku: supplierArticle(product.sku) } : product)
    if (currency) {
      if (!options.rate) throw new Error(`Ціни у файлі в ${currency}. Вкажіть курс угорі — скільки гривень за 1 ${currency}.`)
      products = convertSupplyPrices(products, options.rate)
    }
    return { items: supplyRowsToInvoiceItems(products), skipped: skipped + Math.max(0, selected.length - parsed.products.length), currency }
  } catch (error) { return { items: [], skipped: 0, error: error instanceof Error ? error.message : 'Не вдалося перевірити таблицю.', currency } }
}

type LayoutStorage = Pick<Storage, 'getItem' | 'setItem'>
const storageKey = 'forsage:invoice-import:checked-layouts:v1'
function signature(rows: unknown[][], headerRow: number | null): string | null {
  return headerRow === null || !rows[headerRow]?.length ? null : JSON.stringify(rows[headerRow].map(cleanImportCell))
}
export function restoredInvoiceLayout(rows: unknown[][], headerRow: number | null, storage: LayoutStorage = localStorage): InvoiceImportMapping | null {
  const key = signature(rows, headerRow)
  if (!key) return null
  try {
    const value = JSON.parse(storage.getItem(storageKey) ?? '{}')[key] as InvoiceImportMapping | undefined
    const width = rows[headerRow!].length
    if (!value || !ordered.every(field => value[field] === null || (Number.isInteger(value[field]) && value[field]! >= 0 && value[field]! < width))) return null
    const indices = ordered.map(field => value[field]).filter(index => index !== null)
    return new Set(indices).size === indices.length ? value : null
  } catch { return null }
}
export function rememberInvoiceLayout(rows: unknown[][], headerRow: number | null, mapping: InvoiceImportMapping, storage: LayoutStorage = localStorage): void {
  const key = signature(rows, headerRow)
  if (!key) return
  try {
    const saved = JSON.parse(storage.getItem(storageKey) ?? '{}')
    const entries = Object.entries(saved).filter(([previous]) => previous !== key).slice(-9)
    storage.setItem(storageKey, JSON.stringify(Object.fromEntries([...entries, [key, mapping]])))
  } catch { /* Remembering layout must never prevent an invoice import. */ }
}
