import type { LocalDatabase } from '../db/localDatabase'

/**
 * 21.12.2026 (QA склад 8): «А-1», «а-1» і «А -1» — одна комірка. Порівнюємо без регістру й пробілів (дефіс лишаємо:
 * «А-12» і «А1-2» — різні),
 * а для запису беремо написання, яке вже є на складі, — щоб пошук за коміркою не розкидав товари.
 */
export function binKey(bin: string): string {
  return bin.toLocaleUpperCase('uk-UA').replace(/\s+/g, '')
}

export function sameBinSpelling(db: LocalDatabase, tenantId: string, bin: string): string {
  if (!bin) return bin
  const key = binKey(bin)
  const rows = db.prepare(`SELECT storage_bin AS bin, COUNT(*) AS n FROM products
    WHERE tenant_id = ? AND deleted_at IS NULL AND storage_bin IS NOT NULL AND TRIM(storage_bin) <> ''
    GROUP BY storage_bin ORDER BY n DESC`).all(tenantId) as Array<{ bin: string; n: number }>
  return rows.find(row => binKey(String(row.bin).trim()) === key)?.bin.trim() ?? bin
}
