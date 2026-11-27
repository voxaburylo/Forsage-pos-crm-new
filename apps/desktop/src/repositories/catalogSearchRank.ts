/**
 * 27.11.2026, огляд каси: запит «W712/95» показував першим аналог BOSCH (знайдений через крос-номер, наявний і раніше за
 * абеткою), а сам MANN W712/95 — другим. Касир бере перший рядок і продає не те.
 *
 * Порядок видачі пошуку:
 * - запит схожий на артикул (є цифра, щонайбільше одне слово з літер) — спершу точний збіг артикулу/штрихкоду, далі товар,
 *   у назві чи артикулі якого стоїть саме цей номер, і лише потім наявність (аналоги за кросом — нижче);
 * - звичайний запит словами — як і раніше: спершу наявні, потім точний збіг артикулу/штрихкоду.
 * Винесено з catalogRepository.ts (правило власника 26.11: файл понад 1 500 рядків).
 */
export interface CatalogRankParts { parts: string[]; params: string[] }

/** Запит схожий на артикул: щонайменше 3 літери/цифри, є цифра, і не більше одного слова з 3+ літер. */
export function looksLikeArticleQuery(raw: string): boolean {
  const clean = raw.replace(/[^\p{L}\p{N}]/gu, '')
  const words = raw.trim().split(/\s+/).filter(Boolean)
  return clean.length >= 3 && /\p{N}/u.test(clean) && words.filter(word => /\p{L}{3,}/u.test(word)).length <= 1
}

/** Частини ORDER BY для пошуку; `availableQty` — вираз доступного залишку. Без запиту — лише наявність. */
export function catalogSearchRank(raw: string, compact: string, availableQty: string): CatalogRankParts {
  const stock = `CASE WHEN (${availableQty}) > 0 OR p.is_service = 1 THEN 0 ELSE 1 END`
  if (!raw) return { parts: [stock], params: [] }
  const exact = 'CASE WHEN p.sku IN (?, ?) OR p.barcode IN (?, ?) THEN 0 ELSE 1 END'
  const exactParams = [raw, compact, raw, compact]
  if (!looksLikeArticleQuery(raw)) return { parts: [stock, exact], params: exactParams }
  // Власний номер товару: стоїть у назві чи в артикулі (LIKE у SQLite не зважає на регістр латиниці).
  const own = 'CASE WHEN p.name LIKE ? OR p.sku LIKE ? THEN 0 ELSE 1 END'
  return { parts: [exact, own, stock], params: [...exactParams, `%${raw}%`, `%${raw}%`] }
}
