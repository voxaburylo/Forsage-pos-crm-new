import { api } from '@/lib/api'
import { desktopBridge } from '@/lib/desktopBridge'
import type { PaginatedAuditLog } from '@/types/auditLog'

interface AuditFilters {
  entity_type?: string
  date_from?:   string
  date_to?:     string
  page?:        number
  per_page?:    number
}

function buildQuery(f: AuditFilters): string {
  const p = new URLSearchParams()
  Object.entries(f).forEach(([k, v]) => {
    if (v !== undefined && v !== '') p.set(k, String(v))
  })
  return p.toString() ? '?' + p.toString() : ''
}

export const auditApi = {
  // 17.12.2026: на касі й ПК менеджера — з бази головного ПК (працює без інтернету); у браузері — як було, сервер.
  list: (filters: AuditFilters = {}): Promise<PaginatedAuditLog> => {
    const local = desktopBridge()?.audit?.list
    if (local) return local(filters) as Promise<PaginatedAuditLog>
    return api.get<PaginatedAuditLog>('/api/v1/audit' + buildQuery(filters))
  },
}
