import type { LocalDatabase } from '../db/localDatabase'
import type { LocalProduct } from '../db/localTypes'
import { looseCode } from './catalogCodeSearch'

/** Fuzzy catalog hits are not evidence of a cross. Return only the actual matched number. */
export function markSearchCrosses(db: LocalDatabase, tenantId: string, query: string, rows: LocalProduct[]): LocalProduct[] {
  const key = looseCode(query)
  if (key.length < 3 || !rows.length) return rows
  const ids = rows.filter(row => row.cross_numbers_count !== 0).map(row => row.id)
  if (!ids.length) return rows
  const crosses = db.prepare(`
    SELECT product_id, cross_number FROM product_cross_numbers
    WHERE tenant_id = ? AND deleted_at IS NULL AND product_id IN (${ids.map(() => '?').join(',')})
  `).all(tenantId, ...ids) as Array<{ product_id: string; cross_number: string }>
  const matches = new Map(crosses.filter(row => looseCode(row.cross_number) === key)
    .map(row => [row.product_id, row.cross_number]))
  return rows.map(row => matches.has(row.id) ? { ...row, matched_cross_number: matches.get(row.id) } : row)
}
