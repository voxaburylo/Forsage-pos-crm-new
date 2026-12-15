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
export function catalogSearchRank(raw: string, compact: string, availableQty: string, tenant: string): CatalogRankParts {
  const stock = `CASE WHEN (${availableQty}) > 0 OR p.is_service = 1 THEN 0 ELSE 1 END`
  if (!raw) return { parts: [stock], params: [] }
  const exact = `CASE WHEN p.sku IN (?, ?) OR p.barcode IN (?, ?) OR p.id IN (
    SELECT product_id FROM product_barcodes WHERE tenant_id = ? AND barcode IN (?, ?) AND deleted_at IS NULL
  ) THEN 0 ELSE 1 END`
  const exactParams = [raw, compact, raw, compact, tenant, raw, compact]
  if (!looksLikeArticleQuery(raw)) return { parts: [stock, exact], params: exactParams }
  // Власний номер товару: стоїть у назві чи в артикулі (LIKE у SQLite не зважає на регістр латиниці).
  // 03.12.2026 (тести вкладки «Товари»): «W 67/1» з пробілом ставив першим аналог OC195 (знайдений за кросом), а сам
  // «… MANN W67/1» — другим. Тепер номер у назві звіряємо й без пробілів, дефісів, крапок і слешів.
  const squeezed = (column: string) => `replace(replace(replace(replace(replace(${column}, ' ', ''), '-', ''), '.', ''), '/', ''), '_', '')`
  const own = `CASE WHEN p.name LIKE ? OR p.sku LIKE ? OR (length(?) >= 3 AND (${squeezed('p.name')} LIKE ? OR ${squeezed('p.sku')} LIKE ?)) THEN 0 ELSE 1 END`
  return { parts: [exact, own, stock], params: [...exactParams, `%${raw}%`, `%${raw}%`, compact, `%${compact}%`, `%${compact}%`] }
}
