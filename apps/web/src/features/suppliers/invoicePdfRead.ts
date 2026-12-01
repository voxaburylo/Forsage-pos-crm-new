import type { PdfPageText } from './invoicePdfTable'

const MAX_PDF_PAGES = 30

/** Текст сторінок PDF (лише текстовий шар; фото чи скан тут не читаються). Бібліотеку вантажимо лише коли відкрили PDF. */
export async function readPdfPages(buffer: ArrayBuffer): Promise<PdfPageText[]> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  // Обробник PDF — окремий файл збірки (?url), щоб він знаходився і у вебі, і в програмі на касі.
  if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer) })
  const doc = await task.promise
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new Error(`У PDF ${doc.numPages} сторінок. За раз — до ${MAX_PDF_PAGES}; розділіть файл.`)
    const pages: PdfPageText[] = []
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number)
      const content = await page.getTextContent()
      pages.push({ items: content.items.flatMap(item => 'str' in item && item.str.trim()
        ? [{ str: item.str, x: item.transform[4], y: item.transform[5], w: item.width }] : []) })
    }
    if (!pages.some(page => page.items.length)) throw new Error('У PDF немає тексту — це скан чи фото. Завантажте його кнопкою «Фото накладної».')
    return pages
  } finally { void task.destroy() }
}
