import { read, utils } from 'xlsx'
import Papa from 'papaparse'
import { isSupplyCoverSheet } from '@/features/ai/aiSupplyImport'
import { cleanImportCell, guessInvoiceImport } from './invoiceFormModel'
import { pdfPagesToRows } from './invoicePdfTable'

/** Один аркуш файла накладної так, як його показує вікно зіставлення колонок. */
export interface InvoiceFileSheet { name: string; rows: unknown[][]; numericRows?: unknown[][] }
export interface InvoiceFile { fileName: string; sheets: InvoiceFileSheet[] }

export const INVOICE_FILE_ACCEPT = '.xlsx,.xls,.csv,.txt,.pdf'
const MAX_FILE = 10 * 1024 * 1024
/** Більше рядків за раз вікно не розбирає (бланк замовлення Vitol має 21 тис. рядків — то прайс, а не накладна). */
export const MAX_SHEET_ROWS = 5000

/** Лише непорожні рядки, однаково в тексті й числах (номери рядків у вікні йдуть по них). */
function compact(rows: unknown[][], numericRows?: unknown[][]): { rows: unknown[][]; numericRows?: unknown[][] } {
  const keep = rows.map((row, index) => Array.isArray(row) && row.some(cleanImportCell) ? index : -1).filter(index => index >= 0)
  return { rows: keep.map(index => rows[index]), numericRows: numericRows ? keep.map(index => numericRows[index] ?? []) : undefined }
}

/** Порожні в усьому аркуші колонки (1С зливає клітинки — у файлі 38 колонок, з них 8 потрібних) прибираємо. */
function dropEmptyColumns(sheet: InvoiceFileSheet): InvoiceFileSheet {
  const width = Math.max(0, ...sheet.rows.map(row => row.length))
  const used = Array.from({ length: width }, (_, column) => column).filter(column => sheet.rows.some(row => cleanImportCell(row[column])))
  if (used.length === width) return sheet
  return { name: sheet.name, rows: sheet.rows.map(row => used.map(column => row[column] ?? '')), numericRows: sheet.numericRows?.map(row => used.map(column => row[column] ?? '')) }
}

/** Аркуш, з якого почати: той, де найкраще впізнано заголовки таблиці товарів. */
export function bestSheetIndex(sheets: InvoiceFileSheet[]): number {
  let best = 0, bestScore = -1
  sheets.forEach((sheet, index) => {
    const { mapping, headerRow } = guessInvoiceImport(sheet.rows)
    const score = headerRow === null ? 0 : Object.values(mapping).filter(value => value !== null).length * 10 + Math.min(sheet.rows.length, 9)
    if (score > bestScore) { best = index; bestScore = score }
  })
  return best
}

async function readPdf(buffer: ArrayBuffer): Promise<InvoiceFileSheet[]> {
  const { readPdfPages } = await import('./invoicePdfRead')
  return [{ name: 'PDF', rows: pdfPagesToRows(await readPdfPages(buffer)) }]
}

function readWorkbook(buffer: ArrayBuffer): InvoiceFileSheet[] {
  const workbook = read(buffer, { type: 'array', cellText: true, cellNF: true })
  return workbook.SheetNames.map(name => {
    const sheet = workbook.Sheets[name]
    const rows = utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false, blankrows: true })
    const numericRows = utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true, blankrows: true })
    return { name, ...compact(rows, numericRows) }
  }).filter(sheet => sheet.rows.length > 0 && !isSupplyCoverSheet(sheet.name, sheet.rows))
}

/**
 * CSV з 1С чи Excel «CSV (роздільник — крапка з комою)» часто у Windows-1251 (21.12.2026, QA склад 3):
 * спершу пробуємо UTF-8 суворо, а не вийшло — читаємо як Windows-1251.
 */
export function decodeCsvText(buffer: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '') }
  catch { return new TextDecoder('windows-1251').decode(buffer) }
}

/** Excel, CSV чи текстовий PDF → аркуші для вікна зіставлення. Нічого не відкидає мовчки: незнайома таблиця теж відкривається. */
export async function readInvoiceFile(file: File): Promise<InvoiceFile> {
  if (file.size > MAX_FILE) throw new Error('Файл завеликий. Розділіть його на частини до 10 МБ.')
  const lower = file.name.toLowerCase()
  let sheets: InvoiceFileSheet[]
  if (lower.endsWith('.pdf')) sheets = await readPdf(await file.arrayBuffer())
  else if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = decodeCsvText(await file.arrayBuffer())
    const rows = Papa.parse<string[]>(text, { delimiter: text.includes('\t') ? '\t' : '', skipEmptyLines: 'greedy' }).data
    sheets = [{ name: 'CSV', ...compact(rows) }]
  } else sheets = readWorkbook(await file.arrayBuffer())
  sheets = sheets.map(dropEmptyColumns).filter(sheet => sheet.rows.length > 0)
  if (!sheets.length) throw new Error('У файлі не знайдено жодної таблиці.')
  for (const sheet of sheets) {
    if (sheet.rows.length > MAX_SHEET_ROWS) throw new Error(`Аркуш «${sheet.name}» має ${sheet.rows.length} рядків — це схоже на прайс, а не на накладну. За раз — до ${MAX_SHEET_ROWS}.`)
  }
  return { fileName: file.name, sheets }
}
