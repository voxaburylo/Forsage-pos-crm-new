/**
 * Розмір паперу для webContents.print.
 *
 * 12.12.2026 (власник, фото аркуша: «в заказах печатает маленькие накладные»): рахунок-фактура на A4 вийшов
 * зменшеним приблизно втричі посеред аркуша. Документи A4 передавались принтеру «нестандартним» розміром у мікронах
 * ({ width: 210000, height: 297000 }); на частині драйверів звичайних принтерів Electron/Chromium із таким розміром
 * друкує зменшено (відомі скарги в трекері Electron). Тепер A4 іде стандартною назвою 'A4', як папір у драйвері.
 * Етикетки й чеки (свої розміри, напр. 58×40) — як і раніше, у мікронах: на HL80 і POS-58 це працює.
 */
export interface PrintPageSize {
  pageSize: 'A4' | { width: number; height: number }
  landscape: boolean
}

const A4_MM = { width: 210, height: 297 } as const

function isA4(shortMm: number, longMm: number): boolean {
  return Math.abs(shortMm - A4_MM.width) < 0.5 && Math.abs(longMm - A4_MM.height) < 0.5
}

export function printPageSize(widthMm: number, heightMm: number): PrintPageSize {
  // Chromium приймає pageSize лише в портретній орієнтації (width <= height):
  // альбомний розмір на кшталт 40×30 він мовчки нормалізує сам, а контент
  // повертає поперек. Тому нормалізуємо явно і вмикаємо landscape.
  const landscape = widthMm > heightMm
  const shortMm = Math.min(widthMm, heightMm)
  const longMm = Math.max(widthMm, heightMm)
  if (isA4(shortMm, longMm)) return { pageSize: 'A4', landscape }
  return {
    pageSize: { width: Math.round(shortMm * 1000), height: Math.round(longMm * 1000) },
    landscape,
  }
}
