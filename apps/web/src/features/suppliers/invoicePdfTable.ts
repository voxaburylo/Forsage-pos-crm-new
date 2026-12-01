/**
 * 01.12.2026 (власник: «потрібен хороший інструмент для PDF і Excel — закинув документ і розібрав»).
 * Текстовий PDF накладної → таблиця рядків, яку далі показує те саме вікно зіставлення колонок, що й Excel.
 * Тут лише геометрія тексту, без читання файла: так її можна перевірити тестом на справжніх розкладках.
 */
export interface PdfTextItem { str: string; x: number; y: number; w: number }
export interface PdfPageText { items: PdfTextItem[] }

interface Line { y: number; items: PdfTextItem[] }
interface Column { from: number; to: number }

const NUMBER = /^[-+]?\d[\d\s]*(?:[.,]\d+)?(?:\s*(?:\$|€|₴|грн\.?|uah|usd))?$/i
/** Код під назвою (VC-RCA-AY11): без пробілів, з цифрою — окрема колонка, щоб її можна було вибрати артикулом. */
const CODE = /^(?=[^\s]*\d)[A-ZА-ЯІЇЄҐ0-9][A-ZА-ЯІЇЄҐ0-9\-./_]{3,}$/i
const HEADER_WORDS = /(артикул|код|найменуван|наименован|назва|товар|кільк|кіл-ть|к-сть|кол-во|количеств|ціна|цена|сума|сумма|од\.|ед\.)/i

function linesOf(page: PdfPageText): Line[] {
  const items = page.items.filter(item => item.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Line[] = []
  for (const item of items) {
    const line = lines.find(candidate => Math.abs(candidate.y - item.y) <= 2.5)
    if (line) line.items.push(item)
    else lines.push({ y: item.y, items: [item] })
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x)
  return lines.sort((a, b) => b.y - a.y)
}

const numbers = (line: Line) => line.items.filter(item => NUMBER.test(item.str.trim())).length
/** Рядок товару: щонайменше два числа (кількість і ціна) та ще одна клітинка. */
const isAnchor = (line: Line) => numbers(line) >= 2 && line.items.length >= 3
const isHeader = (line: Line) => line.items.filter(item => HEADER_WORDS.test(item.str)).length >= 2 && numbers(line) === 0

/** Колонки — проміжки по горизонталі, які займають клітинки рядків товарів (числа вирівняні вправо, тож дивимось на перекриття). */
function columnsOf(anchors: Line[]): Column[] {
  // Колонки беремо з повних рядків товарів: короткий рядок «Разом: …» своїм словом злив би «№» з «Артикулом».
  const widest = Math.max(...anchors.map(line => line.items.length))
  const full = anchors.filter(line => line.items.length >= widest - 1)
  const spans = full.flatMap(line => line.items.map(item => ({ from: item.x, to: item.x + Math.max(item.w, 1) }))).sort((a, b) => a.from - b.from)
  const columns: Column[] = []
  for (const span of spans) {
    const last = columns[columns.length - 1]
    if (last && span.from <= last.to + 1) last.to = Math.max(last.to, span.to)
    else columns.push({ ...span })
  }
  return columns
}

function columnIndex(columns: Column[], item: PdfTextItem): number {
  let best = 0, bestDistance = Infinity
  columns.forEach((column, index) => {
    const overlap = Math.min(column.to, item.x + item.w) - Math.max(column.from, item.x)
    const distance = overlap > 0 ? -overlap : Math.min(Math.abs(item.x - column.to), Math.abs(item.x + item.w - column.from))
    if (distance < bestDistance) { bestDistance = distance; best = index }
  })
  return best
}

/** PDF іноді віддає кілька заголовків одним шматком («Ціна, грн Ціна, $ Кіл-ть Сума, грн»): ділимо його між колонками під ним. */
const HEADER_START = /\s+(?=(?:Ціна|Цена|Кіл|Кол|К-сть|Кількість|Количество|Сума|Сумма|Од\.|Ед\.|Наявн|Наличие|Артикул|Код|Найменув|Наименов|Назва|Товар|Кольор|Цвет))/
function putHeader(header: string[], columns: Column[], item: PdfTextItem) {
  const text = item.str.trim()
  const under = columns.map((column, index) => ({ column, index }))
    .filter(({ column }) => Math.min(column.to, item.x + item.w) - Math.max(column.from, item.x) > 0)
  const pieces = text.split(HEADER_START).map(piece => piece.trim()).filter(Boolean)
  const targets = under.length === pieces.length ? under.map(({ index }) => index) : [columnIndex(columns, item)]
  const parts = targets.length === pieces.length ? pieces : [text]
  targets.forEach((index, n) => { header[index] = header[index] ? header[index] + ' ' + parts[n] : parts[n] })
}

/** Сторінки PDF → рядки таблиці. Перший рядок — заголовок (з PDF або «Колонка N»), далі рядки товарів;
 *  перенесені частини назви приклеюються до свого рядка, код під назвою — в окрему останню колонку. */
export function pdfPagesToRows(pages: PdfPageText[]): unknown[][] {
  const pageLines = pages.map(linesOf)
  const anchors = pageLines.flat().filter(isAnchor)
  if (anchors.length === 0) throw new Error('У PDF не знайдено таблиці товарів (рядків із кількістю й ціною). Якщо це фото чи скан — завантажте його як фото.')
  const columns = columnsOf(anchors)
  const codeColumn = columns.length
  const header: string[] = Array.from({ length: columns.length + 1 }, () => '')
  let headerFound = false
  const rows: string[][] = []
  for (const lines of pageLines) {
    const pageAnchors = lines.filter(isAnchor)
    if (!pageAnchors.length) continue
    const built = new Map<Line, string[]>(pageAnchors.map(line => [line, Array.from({ length: columns.length + 1 }, () => '')]))
    const put = (cells: string[], column: number, text: string) => { cells[column] = cells[column] ? cells[column] + ' ' + text : text }
    for (const line of lines) {
      if (isAnchor(line)) {
        const cells = built.get(line)!
        for (const item of line.items) put(cells, columnIndex(columns, item), item.str.trim())
        continue
      }
      if (isHeader(line) && line.y > pageAnchors[0].y) {
        if (!headerFound) for (const item of line.items) putHeader(header, columns, item)
        headerFound = true
        continue
      }
      // Продовження назви: між першим і останнім рядком товарів, ближче до свого рядка.
      if (line.y > pageAnchors[0].y + 14 || line.y < pageAnchors[pageAnchors.length - 1].y - 14) continue
      const owner = pageAnchors.reduce((best, anchor) => Math.abs(anchor.y - line.y) < Math.abs(best.y - line.y) ? anchor : best)
      const cells = built.get(owner)!
      for (const item of line.items) {
        const text = item.str.trim()
        if (CODE.test(text) && line.items.length === 1) put(cells, codeColumn, text)
        else put(cells, columnIndex(columns, item), text)
      }
    }
    // Частини назви над рядком і під ним мають іти по порядку зверху вниз — порядок уже такий, бо рядки відсортовано за висотою.
    rows.push(...pageAnchors.map(line => built.get(line)!))
  }
  const hasCode = rows.some(row => row[codeColumn])
  const width = hasCode ? columns.length + 1 : columns.length
  if (hasCode) header[codeColumn] = 'Артикул під назвою'
  // Без шапки в PDF не вигадуємо рядок «Колонка 1…»: інакше він став би першим «товаром». Колонки вибере людина.
  if (!headerFound && !hasCode) return rows.map(row => row.slice(0, width))
  const head = header.slice(0, width).map((text, index) => text || 'Колонка ' + (index + 1))
  return [head, ...rows.map(row => row.slice(0, width))]
}
