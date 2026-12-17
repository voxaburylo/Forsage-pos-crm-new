/**
 * 17.12.2026 (огляд зручності, Д5): списки «Закінчуються» й «Залежані» головний ПК обрізає до 300 рядків
 * (apps/desktop/src/repositories/localControlReport.ts, LINE_LIMIT). Число 300 на кнопці читалось як «рівно 300 товарів».
 */
export const CONTROL_LIST_LIMIT = 300

/** Число для кнопки: на межі списку — «300+». */
export function listCount(count: number): string {
  return count >= CONTROL_LIST_LIMIT ? `${CONTROL_LIST_LIMIT}+` : String(count)
}

/** Речення над списком, коли він обрізаний. */
export function listCapNote(count: number): string {
  return count >= CONTROL_LIST_LIMIT ? `Показано перші ${CONTROL_LIST_LIMIT}. ` : ''
}
