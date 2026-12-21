import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { EMPTY_INVOICE_IMPORT_MAPPING, buildInvoiceImportItems, guessInvoiceImport } from './invoiceFormModel'
import { buildCheckedInvoiceImport, guessEndRow, supplierArticle } from './invoiceImportInput'
import { columnCurrency, currencyOfText, lastRate, rateInRows, rememberRate, stripCurrency } from './invoiceImportCurrency'
import { bestSheetIndex, decodeCsvText, readInvoiceFile } from './invoiceFileRead'
import { pdfPagesToRows, type PdfTextItem } from './invoicePdfTable'

/**
 * 01.12.2026 (власник: «перевір приходування по Excel-документу… потрібен хороший інструмент для PDF і Excel»).
 * Розкладки взято зі справжніх файлів постачальників на ПК власника (дані скорочено й змінено):
 * з 11 Excel-накладних програма відкривала лише 2 — решта падали на «кілька колонок одного типу», доларах і підсумках.
 */
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const book = (sheets: Record<string, unknown[][]>) => {
  const workbook = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name)
  return new File([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })], 'nakladna.xlsx')
}
const checked = (rows: unknown[][], options: { rate?: number | null } = {}) => {
  const guess = guessInvoiceImport(rows)
  return { guess, result: buildCheckedInvoiceImport(rows, guess.mapping, guess.startRow, guess.headerRow, undefined, { ...options, endRow: guessEndRow(rows, guess.mapping, guess.startRow) }) }
}

describe('columns are guessed like a person reads the invoice', () => {
  it('takes «Артикул», not the supplier «Код» before it; plain «Ціна» is the purchase; the total in the same currency', () => {
    const { mapping } = guessInvoiceImport([['№', 'Код', 'Артикул', 'Товар', 'Кількість', 'Од.', 'Ціна, у.о.', 'Сума, у.о.']])
    expect(mapping).toMatchObject({ sku: 2, name: 3, qty: 4, purchase: 6, total: 7 })
    expect(guessInvoiceImport([['Код', 'Наименование', 'Кіл-ть', 'Цена грн.']]).mapping).toMatchObject({ sku: 0, name: 1, qty: 2, purchase: 3 })
    // «Ціна, грн» і «Ціна, $» поруч: закупка — перша, сума — та, що в гривнях.
    expect(guessInvoiceImport([['Артикул', 'Найменування', 'Ціна, грн', 'Ціна, $', 'Кіл-ть', 'Сума, $', 'Сума, грн']]).mapping)
      .toMatchObject({ purchase: 2, qty: 4, total: 6 })
    expect(guessInvoiceImport([['Номенклатура', 'Ціна $', 'Кіл. Замовлення', 'Ціна у гривні інформаційно']]).mapping).toMatchObject({ name: 0, purchase: 1, qty: 2 })
  })
  // 21.12.2026 (QA склад 1–2): «Кількість, шт» — кількість, а не одиниця; погана кількість не стає 1.
  it('«Кількість, шт» is the quantity column and an unreadable quantity is 0, not 1', () => {
    const rows = [['Артикул', 'Назва', 'Кількість, шт', 'Ціна за шт', 'Сума'], ['A1', 'Фільтр', '3', '100', '300'], ['A2', 'Фільтр 2', '-2', '100', ''], ['A3', 'Фільтр 3', '', '100', '']]
    const { mapping, startRow } = guessInvoiceImport(rows)
    expect(mapping).toMatchObject({ qty: 2, purchase: 3, unit: null })
    expect(buildInvoiceImportItems(rows, mapping, startRow).items.map(item => item.qty)).toEqual([3, 0, 0])
  })
  it('reads a Windows-1251 CSV from 1С as Cyrillic, and UTF-8 as before', () => {
    const cp1251 = new Uint8Array([0xc0, 0xf0, 0xf2, 0xe8, 0xea, 0xf3, 0xeb]) // «Артикул»
    expect(decodeCsvText(cp1251.buffer)).toBe('Артикул')
    expect(decodeCsvText(new TextEncoder().encode('\uFEFFАртикул').buffer)).toBe('Артикул')
  })
  it('strips the supplier packing «(2/102)» from the article', () => {
    expect(supplierArticle('GCH-065 (2/102)')).toBe('GCH-065')
    expect(supplierArticle('GCH-066 ((2/102)')).toBe('GCH-066')
    expect(supplierArticle('НП-1894 (144/12)')).toBe('НП-1894')
    expect(supplierArticle('W 79 (2)')).toBe('W 79')
    expect(supplierArticle('OC 47')).toBe('OC 47')
  })
})

describe('the checked import of a real supplier layout', () => {
  it('«Код» next to «Артикул» no longer stops the file, and totals, sums in words and signatures are left out', () => {
    const rows = [
      ['Видаткова накладна № 7624'], ['№', 'Артикул', 'Код', 'Товар', 'Кількість', 'Од.', 'Ціна', 'Сума'],
      ['1', 'CANDIVETRO 750ml', 'У000039921', 'Atas Candivetro Очисник скла 750мл', '2', 'шт', '108.40', '216.80'],
      ['2', 'DR-00023985', 'M0000083292', 'Мультимедійна система DriveX', '1', 'шт', '2,892.30', '2,892.30'],
      ['', '', '', '', '', '', 'Разом:', '3,109.10'], ['Три тисячі сто девʼять гривень 10 копійок'], ['Відвантажив', '', '', 'Отримав'],
    ]
    const { result } = checked(rows)
    expect(result.error).toBeUndefined()
    expect(result.items.map(item => [item.sku, item.qty, item.purchase_price])).toEqual([['CANDIVETRO 750ml', 2, 10840], ['DR-00023985', 1, 289230]])
  })
  it('a price in dollars or «у.о.» is never written as hryvnias: the rate is required, then converted', () => {
    const rows = [['№', 'Код', 'Артикул', 'Товар', 'Кількість', 'Од.', 'Ціна, у.о.', 'Сума, у.о.'], ['1', '00000069087', 'GCH-065 (2/102)', 'Омивач скла зимовий', '5', 'шт', '3.28', '16.40']]
    const { result } = checked(rows)
    expect(result.currency).toBe('у.о.')
    expect(result.error).toContain('курс')
    const priced = checked(rows, { rate: 46.4 }).result
    expect(priced.error).toBeUndefined()
    expect(priced.items[0]).toMatchObject({ sku: 'GCH-065', qty: 5, purchase_price: 15219 })
  })
  it('1C invoice whose only currency mark is the footer («на суму 1 324,07 USD») still asks for the rate', () => {
    const rows = [
      ['№', 'Код', 'Товар', 'Кількість', 'шт.', 'Ціна', 'Сума'],
      ['1', '000008625', 'Автомобільний пилосос BASEUS A1', '2', 'шт.', '17,85', '35,70'],
      ['', '', '', '', '', 'Разом:', '35,70'], ['Всього найменувань 1, на суму 35,70 USD.'],
    ]
    const guess = guessInvoiceImport(rows)
    expect(columnCurrency(rows, guess.mapping.purchase, guess.headerRow, guess.startRow)).toBe('USD')
    expect(checked(rows).result.error).toContain('курс')
    expect(checked(rows, { rate: 46.4 }).result.items[0].purchase_price).toBe(82824)
  })
  it('a group row («R14») or a repeated header on a new page is skipped and counted, not a reason to refuse', () => {
    const rows = [['Код', 'Наименование', 'Кількість', 'Цена грн.'], ['06126', 'Диск R13 4.5J', '4', '1000'], ['', 'R14', '', ''], ['61288', 'Диск R14 5.5J', '2', '1250']]
    const { result } = checked(rows)
    expect(result.error).toBeUndefined()
    expect(result.items).toHaveLength(2)
    expect(result.skipped).toBe(1)
  })
  it('a rounding difference names the row as the window shows it and says how to skip the sum check', () => {
    const rows = [['№', 'Артикул', 'Товар', 'Кількість', 'Ціна', 'Сума'], ['1', 'A-1', 'Ніж', '5', '0.68', '3.40'], ['2', 'A-2', 'Ніж посилений', '5', '0.70', '3.49']]
    const guess = guessInvoiceImport(rows)
    const strict = buildCheckedInvoiceImport(rows, guess.mapping, guess.startRow, guess.headerRow)
    expect(strict.error).toContain('Рядок 3')
    expect(strict.error).toContain('не брати')
    const loose = buildCheckedInvoiceImport(rows, { ...guess.mapping, total: null }, guess.startRow, guess.headerRow)
    expect(loose.error).toBeUndefined()
    expect(loose.items).toHaveLength(2)
  })
  it('the last goods row is found by quantity and price; a manual end row wins', () => {
    const rows = [['Назва', 'Кількість', 'Ціна'], ['Ключ', '1', '10'], ['Фільтр', '2', '20'], ['Разом', '', '50']]
    const guess = guessInvoiceImport(rows)
    expect(guessEndRow(rows, guess.mapping, guess.startRow)).toBe(2)
    expect(buildCheckedInvoiceImport(rows, guess.mapping, 1, 0, undefined, { endRow: 1 }).items).toHaveLength(1)
  })
  it('remains unchanged for the old untouched safety checks: no price column — no import', () => {
    const result = buildCheckedInvoiceImport([['Назва', 'Кількість'], ['Ключ', '1']], { ...EMPTY_INVOICE_IMPORT_MAPPING, name: 0, qty: 1 }, 1, 0)
    expect(result.error).toContain('закупівельної ціни')
  })
})

describe('currency helpers', () => {
  it('reads marks, strips them from numbers and finds the printed rate', () => {
    expect(currencyOfText('Ціна, $')).toBe('USD')
    expect(currencyOfText('Ціна, у.о.')).toBe('у.о.')
    expect(currencyOfText('Цена грн.')).toBe('UAH')
    expect(currencyOfText('Ціна')).toBeNull()
    expect(stripCurrency('2.50 $')).toBe('2.50')
    expect(stripCurrency('45.34 ₴')).toBe('45.34')
    expect(rateInRows([['Постачальник', 'AUTO KIT', 'Курс USD / UAH (НБУ на 18.11.2026):', '', '45.3436 ₴']])).toBe(45.3436)
    expect(rateInRows([['', 'Сьогоднішній курс'], ['', '46.4']])).toBe(46.4)
    expect(rateInRows([['Курс', 'договірний']])).toBeNull()
  })
  it('remembers the owner rate per currency as a hint only', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value) } }
    expect(lastRate('USD', storage)).toBeNull()
    rememberRate('USD', 46.4, storage)
    rememberRate('EUR', 50, storage)
    expect(lastRate('USD', storage)).toBe(46.4)
    expect(lastRate('у.о.', storage)).toBeNull()
  })
})

describe('reading the file itself', () => {
  it('opens every sheet (no more «кілька нерозпізнаних аркушів»), drops empty 1C columns and starts on the goods sheet', async () => {
    const file = book({
      'Аналитика': [['Категория товара', 'Позиций'], ['Акустика', 3]],
      'Счет': [['Счет №1'], ['№', '', 'Артикул', '', 'Наименование товара', '', 'Кол-во', 'Цена, $'], ['1', '', 'VC-1', '', 'Акустика Voice', '', 2, 2.5]],
    })
    const { sheets } = await readInvoiceFile(file)
    expect(sheets.map(sheet => sheet.name)).toEqual(['Аналитика', 'Счет'])
    expect(sheets[1].rows[1]).toEqual(['№', 'Артикул', 'Наименование товара', 'Кол-во', 'Цена, $'])
    expect(sheets[1].numericRows?.[2]).toEqual(['1', 'VC-1', 'Акустика Voice', 2, 2.5])
    expect(bestSheetIndex(sheets)).toBe(1)
  })
  it('says plainly when a sheet is a whole price list, not an invoice', async () => {
    const rows = [['Номенклатура', 'Ціна'], ...Array.from({ length: 5001 }, (_, index) => ['Товар ' + index, 1])]
    await expect(readInvoiceFile(book({ Worksheet: rows }))).rejects.toThrow('схоже на прайс')
  })
})

describe('text PDF → table', () => {
  const item = (str: string, x: number, y: number, w = str.length * 4): PdfTextItem => ({ str, x, y, w })
  it('glues the wrapped name to its row, splits a merged header and puts the code under the name into its own column', () => {
    const rows = pdfPagesToRows([{ items: [
      item('Замовлення № 90257', 68, 814),
      item('№', 33, 726), item('Артикул', 57, 726), item('Найменування', 178, 726), item('Ціна, грн Ціна, $ Кіл-ть Сума, грн', 377, 726, 150),
      item('Автомобільний пилосос BASEUS', 98, 712, 120),
      item('1', 34, 707, 4), item('18014', 57, 707, 20), item('881.71', 384, 707, 24), item('18.84', 425, 707, 20), item('2', 466, 707, 4), item('1763.42', 492, 707, 28),
      item('Space A1 |25min|', 133, 702, 70),
      item('2', 34, 688, 4), item('16898', 57, 688, 20), item('Кабель Hoco AUX', 130, 688, 70), item('61.78', 386, 688, 20), item('1.32', 428, 688, 16), item('2', 466, 688, 4), item('123.56', 494, 688, 24),
      item('VC-RCA-AY11', 130, 677, 50),
      item('Разом:', 300, 660, 30), item('1886.98', 492, 660, 28), item('20.16', 425, 660, 20),
    ] }])
    expect(rows[0]).toEqual(['№', 'Артикул', 'Найменування', 'Ціна, грн', 'Ціна, $', 'Кіл-ть', 'Сума, грн', 'Артикул під назвою'])
    expect(rows[1]).toEqual(['1', '18014', 'Автомобільний пилосос BASEUS Space A1 |25min|', '881.71', '18.84', '2', '1763.42', ''])
    expect(rows[2]).toEqual(['2', '16898', 'Кабель Hoco AUX', '61.78', '1.32', '2', '123.56', 'VC-RCA-AY11'])
    const { result } = checked(rows)
    expect(result.error).toBeUndefined()
    expect(result.items.map(line => [line.sku, line.product_name, line.qty, line.purchase_price]))
      .toEqual([['18014', 'Автомобільний пилосос BASEUS Space A1 |25min|', 2, 88171], ['16898', 'Кабель Hoco AUX', 2, 6178]])
  })
  it('a PDF without a goods table says so', () => {
    expect(() => pdfPagesToRows([{ items: [item('Платіжна інструкція №', 210, 810), item('160', 339, 810)] }])).toThrow('не знайдено таблиці')
  })
})

describe('the invoice screen uses the new tool', () => {
  it('opens Excel, CSV and PDF in the mapping window instead of stopping on the automatic reader', () => {
    const page = read('./InvoiceFormPage.tsx')
    expect(page).toContain('setInvoiceImportFile(await readInvoiceFile(file))')
    expect(page).toContain('accept={INVOICE_FILE_ACCEPT}')
    expect(page).not.toContain("readAiSupplyInput({ buffer")
    expect(read('./invoiceFileRead.ts')).toContain("export const INVOICE_FILE_ACCEPT = '.xlsx,.xls,.csv,.txt,.pdf'")
    const modal = read('./InvoiceImportModal.tsx')
    expect(modal).toContain('Курс: грн за 1 {currency}')
    expect(modal).toContain('rememberInvoiceLayout(rows, headerRow, mapping)')
  })
})

describe('scanning barcodes into lines that came from the file', () => {
  it('in «Прописати штрихкоди» a known barcode binds only to its own line; a line without an article is still decided by the scan', async () => {
    const { scanFitsLine } = await import('./invoiceScanMatch')
    const washer = { id: 'w', sku: 'GCH-065', name: 'Омивач скла зимовий GCH-065' }
    expect(scanFitsLine({ sku: 'GCH-065' }, washer)).toBe(true)
    expect(scanFitsLine({ sku: 'gch 065' }, washer)).toBe(true)
    expect(scanFitsLine({ sku: 'HP-23109' }, washer)).toBe(false)
    expect(scanFitsLine({ sku: 'X-1', product_id: 'w' }, washer)).toBe(true)
    expect(scanFitsLine({ sku: 'X-1', product_id: 'other' }, washer)).toBe(false)
    expect(scanFitsLine({ sku: 'AUTO-ABC' }, washer)).toBe(true)
    expect(scanFitsLine({ sku: '' }, washer)).toBe(true)
    // Артикул записано лише в назві картки (правило власника «Назва + артикул»).
    expect(scanFitsLine({ sku: 'VC-LX-69' }, { id: 'v', sku: '81234', name: 'Акустика Voice VC-LX-69' })).toBe(true)
    expect(read('./InvoiceFormPage.tsx')).toContain('if (scanGuideRef.current && !scanFitsLine(current, match)) {')
  })
})

describe('new goods from a file get a sale price', () => {
  // 01.12.2026, репетиція вечора: новий товар з файла проводився з ціною продажу 0 — програма лише питала «провести?».
  it('lines without a sale price are priced by the markup grid right after the import (file and clipboard)', () => {
    const page = read('./InvoiceFormPage.tsx')
    expect(page).toContain('async function priceImportedByGrid(imported: LineItem[])')
    expect(page).toContain('if (targets.length) await recalcRetail(targets, true)')
    expect(page.match(/await priceImportedByGrid\(resolved\.items\)/g)).toHaveLength(2)
  })
})
