/**
 * 07.12.2026 (власник, знімок бланка замовлення: «Не вдалося сформувати документ. Перевірте, чи не заблоковані
 * спливаючі вікна»): у програмі на ПК головне вікно не відкриває нових вікон (main.ts → setWindowOpenHandler: deny),
 * тому документи, що друкувались «у новому вікні» (рахунок-фактура, видаткова накладна, бланк замовлення, квитанція,
 * лист збірки, лист постачальнику), на ПК не друкувались ніколи — window.open повертав null.
 * На ПК такий документ іде тим самим шляхом, що чеки й етикетки (forsageDesktop.print.html): Windows показує своє вікно
 * друку, де вибирають принтер або «Microsoft Print to PDF». Принтер не задаємо й ролі не перевіряємо — це не чек і не
 * етикетка; папір A4, а якщо драйвер його не приймає, програма сама пробує простіші налаштування.
 */
export const DOCUMENT_PAGE_MM = { width: 210, height: 297 } as const

export interface DesktopHtmlPrinter {
  html(html: string, options: Record<string, unknown>): Promise<unknown>
}

/** Що сказати людині, коли друк не вдався. Скасування у вікні друку — не помилка. */
export function documentPrintError(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (message.includes('PRINT_CANCELLED')) return null
  if (message.includes('PRINT_OUTCOME_UNKNOWN')) return 'Вікно друку не відповіло. Перевірте принтер і спробуйте ще раз.'
  return 'Не вдалося надрукувати документ' + (message ? ` (${message})` : '') + '.'
}

export function printDocumentOnDesktop(printer: DesktopHtmlPrinter, html: string, title?: string): Promise<unknown> {
  return printer.html(html, {
    title,
    widthMm: DOCUMENT_PAGE_MM.width,
    heightMm: DOCUMENT_PAGE_MM.height,
    silent: false,
    showPreviewWindow: false,
    useDriverPaper: false,
    strictPageSize: false,
  })
}
