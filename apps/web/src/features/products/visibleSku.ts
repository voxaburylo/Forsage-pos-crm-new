/**
 * Артикул для показу людині (17.12.2026, огляд зручності). Службовий код «AUTO-…», який програма ставить картці без
 * артикула, людині нічого не каже й займав пів рядка — на екрані його не показуємо. Пошук за ним працює як раніше.
 * Те саме правило, що в замовленнях (orders/orderSearchRows.ts).
 */
export function visibleSku(sku: unknown): string {
  const text = String(sku ?? '').trim()
  return /^AUTO-/i.test(text) ? '' : text
}
