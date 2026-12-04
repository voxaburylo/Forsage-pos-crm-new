import { existsSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PRICE_COPY_FILE } from './priceCopyStore'

/**
 * Прайси, повернуті з флешки (04.12.2026). Відновлення кладе їх поруч як «supplier-prices.db.restore»
 * (backup/fullArchive.ts), бо робочий файл у ту мить відкритий. Тут, ДО відкриття робочого файлу:
 *  - своєї копії прайсів немає або вона порожня — беремо файл із флешки (без інтернету бланк замовлення одразу
 *    бачить постачальників; свіжіші ціни фонове завантаження допише, коли з'явиться зв'язок);
 *  - своя копія вже є — файл із флешки не потрібен, прибираємо.
 * Повертає true, якщо взято файл із флешки.
 */
export function adoptRestoredPrices(root: string): boolean {
  const live = path.join(root, PRICE_COPY_FILE), staged = live + '.restore'
  if (!existsSync(staged)) return false
  let rows = 0
  if (existsSync(live)) {
    try {
      const probe = new DatabaseSync(live, { readOnly: true })
      try { rows = Number((probe.prepare('SELECT COUNT(*) AS n FROM offers').get() as { n: number }).n) } finally { probe.close() }
    } catch { rows = 0 }
  }
  if (rows > 0) { rmSync(staged, { force: true }); return false }
  for (const suffix of ['', '-wal', '-shm']) rmSync(live + suffix, { force: true })
  renameSync(staged, live)
  return true
}
