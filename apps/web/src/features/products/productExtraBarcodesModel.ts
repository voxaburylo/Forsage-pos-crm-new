/**
 * 03.12.2026 (випадок власника: штрихкод балончика змазки K2 сканувався як щітка K503).
 * Рядок накладної колись переписав картку змазки на щітку, і код балончика лишився в щітці додатковим. Додаткових
 * штрихкодів картка не показувала — прибрати чужий код не було як. Тепер картка показує їх списком із кнопкою ✕.
 */
const key = (value: unknown) => String(value ?? '').trim()

/** Додаткові коди без основного й без повторів, у тому порядку, як їх віддала каса. */
export function visibleExtraBarcodes(primary: string | null | undefined, extra: readonly unknown[] | null | undefined): string[] {
  const main = key(primary)
  return [...new Set((extra ?? []).map(key).filter(code => code && code !== main))]
}

export function removeExtraBarcodeQuestion(code: string, productName: string): string {
  return `Прибрати штрихкод ${code} з картки «${productName.trim() || 'цей товар'}»?\n\n`
    + 'Після цього сканер не знаходитиме за ним цей товар, і код можна буде дати іншій картці. '
    + 'Ціни, залишок і артикул не зміняться, у примітці картки лишиться запис.'
}
