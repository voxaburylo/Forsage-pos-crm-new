import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentPrintError, DOCUMENT_PAGE_MM } from './desktopDocumentPrint'
import { PrintService } from './printService'

// 07.12.2026: на ПК документи «у новому вікні» (рахунок-фактура, накладна, бланк, лист постачальнику) не друкувались —
// головне вікно програми не відкриває нових вікон. Тепер їх друкує сама програма.
describe('documents print on the desktop without a new window', () => {
  const previousWindow = globalThis.window
  afterEach(() => { Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow }) })

  it('goes to the program print with an A4 page, the Windows dialog and no printer or role', async () => {
    const nativePrint = vi.fn(async () => ({ success: true }))
    const open = vi.fn(() => null)
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { forsageDesktop: { print: { html: nativePrint } }, open } })
    PrintService.printHtml('<html><body>Рахунок s</body></html>', { mode: 'window', width: 800, height: 1000 })
    await Promise.resolve(); await Promise.resolve()
    expect(open).not.toHaveBeenCalled()
    expect(nativePrint).toHaveBeenCalledTimes(1)
    const [html, options] = nativePrint.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(html).toContain('Рахунок s')
    expect(options).toMatchObject({ widthMm: DOCUMENT_PAGE_MM.width, heightMm: DOCUMENT_PAGE_MM.height, silent: false, useDriverPaper: false, strictPageSize: false })
    expect(options.deviceName).toBeUndefined()
    expect(options.printerRole).toBeUndefined()
    // Після завершення можна друкувати знову.
    PrintService.printHtml('<html></html>', { mode: 'window' })
    await Promise.resolve()
    expect(nativePrint).toHaveBeenCalledTimes(2)
  })

  it('in the browser the window is opened as before', () => {
    const open = vi.fn(() => null)
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { open } })
    expect(() => PrintService.printHtml('<html></html>', { mode: 'window' })).toThrow('Браузер заблокував вікно друку')
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('cancelling the print dialog is not an error', () => {
    expect(documentPrintError(new Error('PRINT_CANCELLED'))).toBeNull()
    expect(documentPrintError(new Error('PRINT_OUTCOME_UNKNOWN'))).toContain('не відповіло')
    expect(documentPrintError(new Error('Invalid printer settings'))).toBe('Не вдалося надрукувати документ (Invalid printer settings).')
  })
})
