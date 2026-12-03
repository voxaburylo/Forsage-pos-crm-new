import { randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'

/**
 * 03.12.2026 (тести вкладки «Товари» на копії бази): збереження картки — навіть зміна лише «Місця зберігання» — видаляло
 * всі крос-номери товару й записувало їх заново з джерелом «Картка товару» і без бренду. Так губились джерело
 * (сайт виробника, список власника, Омега) і бренди кросів. Причина — з 12.10.2026 до часткової правки підставлявся
 * знімок картки разом зі списком кросів, а список «замінював наявні» видаленням усіх рядків.
 *
 * Тепер список із картки звіряється з наявним (без огляду на регістр і пробіли по краях):
 *  - номер, що вже є, лишається як є (джерело, бренд, дата);
 *  - прибраний із картки номер видаляється;
 *  - новий номер додається з джерелом «Картка товару»;
 *  - номер, раніше позначений видаленим, а тепер знову в картці, відновлюється.
 * Винесено з catalogRepository.ts (правило власника 26.11: файл понад 1 500 рядків).
 */
export function crossNumberKey(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

export interface CrossNumbersWriteResult { kept: number; added: number; removed: number; restored: number }

export function writeProductCrossNumbers(db: LocalDatabase, tenantId: string, productId: string, list: readonly unknown[], timestamp: string): CrossNumbersWriteResult {
  const wanted = new Map<string, string>()
  for (const raw of list) {
    const number = String(raw ?? '').trim()
    const key = crossNumberKey(number)
    if (number && !wanted.has(key)) wanted.set(key, number)
  }
  const rows = db.prepare('SELECT id, cross_number, deleted_at FROM product_cross_numbers WHERE tenant_id = ? AND product_id = ?')
    .all(tenantId, productId) as Array<{ id: string; cross_number: string; deleted_at: string | null }>
  const result: CrossNumbersWriteResult = { kept: 0, added: 0, removed: 0, restored: 0 }
  const present = new Set<string>()
  const remove = db.prepare('DELETE FROM product_cross_numbers WHERE id = ? AND tenant_id = ? AND product_id = ?')
  const restore = db.prepare('UPDATE product_cross_numbers SET deleted_at = NULL, updated_at = ? WHERE id = ? AND tenant_id = ? AND product_id = ?')
  for (const row of rows) {
    const key = crossNumberKey(row.cross_number)
    if (!wanted.has(key) || present.has(key)) {
      // Прибраний із картки номер (або повтор того самого номера) — як і раніше, видаляємо рядок.
      remove.run(row.id, tenantId, productId)
      if (!row.deleted_at) result.removed++
      continue
    }
    present.add(key)
    if (row.deleted_at) { restore.run(timestamp, row.id, tenantId, productId); result.restored++ } else result.kept++
  }
  const insert = db.prepare(`
    INSERT INTO product_cross_numbers (id, tenant_id, product_id, cross_number, brand, source, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, 'Картка товару', NULL, ?, ?)
    ON CONFLICT(tenant_id, product_id, cross_number) DO NOTHING
  `)
  for (const [key, number] of wanted) {
    if (present.has(key)) continue
    if (insert.run(randomUUID(), tenantId, productId, number, timestamp, timestamp).changes) result.added++
  }
  return result
}
