import type { LocalDatabase } from '../db/localDatabase'

/**
 * «Журнал дій» з бази головного ПК (17.12.2026, слово власника «4. так як радиш»): раніше екран питав лише сервер,
 * і без інтернету писав «Помилка завантаження», хоча всі записи (audit_log) лежать тут. Лише читання.
 */
export interface LocalAuditInput { entity_type?: string; date_from?: string; date_to?: string; page?: number; per_page?: number }

const DAY = /^\d{4}-\d{2}-\d{2}$/
// Екран фільтрує «Повернення» як 'return'; каса пише customer_return.
const ENTITY_ALIASES: Record<string, string[]> = { return: ['return', 'customer_return'] }

function parse(json: unknown): Record<string, unknown> | null {
  if (typeof json !== 'string' || !json) return null
  try { const value = JSON.parse(json); return value && typeof value === 'object' && !Array.isArray(value) ? value : null } catch { return null }
}

function nextDay(day: string): string {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

export function localAuditLog(db: LocalDatabase, input: LocalAuditInput = {}) {
  const where: string[] = []
  const args: string[] = []
  const entity = typeof input.entity_type === 'string' ? input.entity_type.trim() : ''
  if (entity) {
    const list = ENTITY_ALIASES[entity] ?? [entity]
    where.push(`a.entity_type IN (${list.map(() => '?').join(',')})`)
    args.push(...list)
  }
  if (typeof input.date_from === 'string' && DAY.test(input.date_from)) { where.push('a.created_at >= ?'); args.push(input.date_from) }
  if (typeof input.date_to === 'string' && DAY.test(input.date_to)) { where.push('a.created_at < ?'); args.push(nextDay(input.date_to)) }
  const filter = where.length ? 'WHERE ' + where.join(' AND ') : ''
  const perPage = Math.max(1, Math.min(100, Math.trunc(Number(input.per_page ?? 50)) || 50))
  const page = Math.max(1, Math.trunc(Number(input.page ?? 1)) || 1)
  const total = Number((db.prepare(`SELECT count(*) AS n FROM audit_log a ${filter}`).get(...args) as { n: number }).n)
  const rows = db.prepare(`SELECT a.event_id, a.user_id, a.action, a.entity_type, a.entity_id, a.before_json, a.after_json, a.created_at,
      s.full_name AS user_name,
      CASE a.entity_type WHEN 'product' THEN p.name WHEN 'customer' THEN c.full_name END AS entity_label
    FROM audit_log a
    LEFT JOIN staff_users s ON s.id = a.user_id
    LEFT JOIN products p ON a.entity_type = 'product' AND p.id = a.entity_id
    LEFT JOIN customers c ON a.entity_type = 'customer' AND c.id = a.entity_id
    ${filter}
    ORDER BY a.sequence DESC LIMIT ? OFFSET ?`).all(...args, perPage, (page - 1) * perPage) as Array<Record<string, unknown>>
  const data = rows.map(row => {
    const after = parse(row.after_json)
    const saleNumber = row.entity_type === 'sale' && typeof after?.sale_number === 'string' ? after.sale_number : null
    return {
      id: String(row.event_id),
      user_id: String(row.user_id ?? ''),
      user_name: String(row.user_name ?? 'Система'),
      action: String(row.action),
      entity_type: String(row.entity_type),
      entity_id: row.entity_id == null ? null : String(row.entity_id),
      entity_label: (row.entity_label as string | null) ?? saleNumber,
      old_value: parse(row.before_json),
      new_value: after,
      note: null,
      created_at: String(row.created_at),
    }
  })
  return { data, pagination: { page, per_page: perPage, total, total_pages: Math.max(1, Math.ceil(total / perPage)) } }
}
