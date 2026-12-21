import { randomUUID } from 'node:crypto'
import type { LocalDatabase } from '../db/localDatabase'
import { productBusyReason } from './productBusy'

/**
 * Видалення картки (винесено з catalogRepository.ts 21.12.2026 — файл понад 1 500 рядків).
 * Викликати всередині транзакції; запис у чергу на сервер робить catalogRepository.
 */
export function markProductDeleted(db: LocalDatabase, tenantId: string, id: string, timestamp: string): void {
  const busy = productBusyReason(db, tenantId, id)
  if (busy) throw new Error('Картку не можна видалити: ' + busy + '.')
  // Якщо на товарі є залишок — не ховаємо його «тихо» (раніше видалені товари
  // лишались із qty>0 і склад застрягав). Списуємо в нуль зі слідом у русі складу.
  const prev = db.prepare('SELECT qty_on_hand FROM products WHERE id = ? AND tenant_id = ?')
    .get(id, tenantId) as { qty_on_hand?: number } | undefined
  const prevQty = Number(prev?.qty_on_hand ?? 0)
  if (prevQty !== 0) {
    db.prepare(`
      INSERT INTO inventory_movements (
        id, tenant_id, product_id, source_type, source_id, qty_delta, qty_after,
        unit_cost, notes, dirty_at, created_at, updated_at
      ) VALUES (?, ?, ?, 'adjustment', ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(randomUUID(), tenantId, id, id, -prevQty, 'Списання залишку при видаленні товару', timestamp, timestamp, timestamp)
  }
  db.prepare(`
    UPDATE products
    SET deleted_at = ?, qty_on_hand = 0, dirty_at = ?, updated_at = ?
    WHERE id = ? AND tenant_id = ?
  `).run(timestamp, timestamp, timestamp, id, tenantId)
}
