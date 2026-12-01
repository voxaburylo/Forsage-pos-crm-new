/**
 * 01.12.2026: валюта цін у файлі накладної. Раніше вікно зіставлення підміняло заголовок «Ціна, $» словом «Закупівля» —
 * долари могли записатися як гривні. Тепер валюту видно з заголовка колонки, з самих цін («2.50 $») або з підвалу
 * документа («на суму 1 324,07 USD»), а курс вводить власник (підказка — з файла або його минулий курс).
 */
export type InvoiceCurrency = 'USD' | 'EUR' | 'PLN' | 'у.о.'
type Mark = InvoiceCurrency | 'UAH'

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()

/** Валюта, названа в тексті клітинки; 'UAH' — явно гривні. */
export function currencyOfText(text: unknown): Mark | null {
  const value = clean(text).toLocaleLowerCase('uk-UA')
  if (!value) return null
  if (/\$|\busd\b|долар|доллар/.test(value)) return 'USD'
  if (/€|\beur\b|євро|евро/.test(value)) return 'EUR'
  if (/\bpln\b|злот/.test(value)) return 'PLN'
  if (/(^|[\s,(])у\.\s?о\.?|у\.е\.|(^|[\s,(])уо($|[\s,)])/.test(value)) return 'у.о.'
  if (/₴|грн|грив|\buah\b/.test(value)) return 'UAH'
  return null
}

const DOCUMENT_WORDS = /валют|currency|на суму|на сумму|разом|всього|усього|итого|ціни вказан|цены указан|total/i

/** Валюта всього документа — лише коли рядки про суму чи валюту називають одну валюту. */
function documentCurrency(rows: unknown[][]): Mark | null {
  const found = new Set<Mark>()
  for (const row of rows) {
    const line = row.map(clean).filter(Boolean).join(' ')
    if (!DOCUMENT_WORDS.test(line)) continue
    for (const cell of row) { const mark = currencyOfText(cell); if (mark) found.add(mark) }
  }
  return found.size === 1 ? [...found][0] : null
}

/** Валюта закупівельних цін: заголовок колонки → самі ціни → підвал документа. null — гривні або не вказано. */
export function columnCurrency(rows: unknown[][], column: number | null, headerRow: number | null, startRow: number): InvoiceCurrency | null {
  if (column === null) return null
  const fromHeader = headerRow === null ? null : currencyOfText(rows[headerRow]?.[column])
  if (fromHeader) return fromHeader === 'UAH' ? null : fromHeader
  for (const row of rows.slice(startRow, startRow + 30)) {
    const found = currencyOfText(row?.[column])
    if (found) return found === 'UAH' ? null : found
  }
  const document = documentCurrency(rows)
  return document && document !== 'UAH' ? document : null
}

/** Прибирає позначки валюти з числа: «2.50 $» → «2.50», «45.34 ₴» → «45.34». */
export function stripCurrency(value: unknown): unknown {
  if (typeof value !== 'string') return value
  return value.replace(/[$€₴]|\b(?:usd|eur|uah|pln)\b|грн\.?|у\.\s?о\.?/gi, '').trim()
}

const RATE = /^\d{1,4}(?:[.,]\d{1,6})?$/
function rateNumber(value: unknown): number | null {
  const text = String(stripCurrency(clean(value)))
  if (!RATE.test(text)) return null
  const rate = Number(text.replace(',', '.'))
  return rate >= 1 && rate <= 1000 ? rate : null
}

/** Курс, надрукований у файлі («Курс USD / UAH: 45.3436 ₴», «Сьогоднішній курс» і число під ним) — лише підказка. */
export function rateInRows(rows: unknown[][], before = 40): number | null {
  for (let r = 0; r < Math.min(rows.length, before); r++) {
    const row = rows[r] ?? []
    for (let c = 0; c < row.length; c++) {
      if (!/курс/i.test(clean(row[c]))) continue
      for (let k = c + 1; k < Math.min(row.length, c + 6); k++) { const rate = rateNumber(row[k]); if (rate) return rate }
      const below = rateNumber(rows[r + 1]?.[c])
      if (below) return below
    }
  }
  return null
}

const RATE_KEY = 'forsage:invoice-import:last-rate:v1'
export function lastRate(currency: InvoiceCurrency, storage: Pick<Storage, 'getItem'> = localStorage): number | null {
  try { const value = Number(JSON.parse(storage.getItem(RATE_KEY) ?? '{}')[currency]); return value > 0 ? value : null } catch { return null }
}
export function rememberRate(currency: InvoiceCurrency, rate: number, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  try { storage.setItem(RATE_KEY, JSON.stringify({ ...JSON.parse(storage.getItem(RATE_KEY) ?? '{}'), [currency]: rate })) } catch { /* лише підказка */ }
}
