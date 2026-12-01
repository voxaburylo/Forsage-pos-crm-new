/**
 * 01.12.2026 (власник: «просканував лише штрихкоди, а артикули, назви, ціни й кількість уже стояли з файла»).
 * Кнопка «Прописати штрихкоди» веде по рядках по черзі, а товар у руках може бути іншим. Раніше відомий у базі
 * штрихкод мовчки замінював рядок накладної карткою цього товару — рядок «Омивач GCH-065» міг стати «Ножем».
 * Тепер рядок, у якому вже є артикул з файла, приймає лише свою картку.
 */
const code = (value: unknown) => String(value ?? '').toLocaleUpperCase('uk-UA').replace(/[\s\-./_]/g, '')

export interface ScanLine { product_id?: string | null; sku?: string | null }
export interface ScanCard { id: string; sku?: string | null; name: string }

/** true — штрихкод належить товарові цього рядка (або рядок ще не знає, який це товар). */
export function scanFitsLine(line: ScanLine, card: ScanCard): boolean {
  if (line.product_id && line.product_id === card.id) return true
  const article = code(line.sku)
  // Рядок без артикула (або з тимчасовим AUTO-…) — товар визначає саме скан, як і раніше.
  if (!article || article.startsWith('AUTO')) return !line.product_id
  return code(card.sku) === article || code(card.name).includes(article)
}
