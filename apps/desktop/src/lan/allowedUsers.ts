/**
 * 07.12.2026, рішення власника «Дозволити кількох»: раніше головний ПК пускав з інших ПК лише одного вибраного
 * працівника (allowedUserId) і власника. Тепер — список (allowedUserIds): менеджер на одному ПК, касир на іншому.
 * Старе поле allowedUserId лишається першим зі списку — старі налаштування й екрани читаються як і раніше.
 */
export const MAX_ALLOWED_USERS = 20

export interface AllowedUsersConfig { allowedUserId: string; allowedUserIds?: string[] }

/** Список дозволених: новий формат, а для старого файлу налаштувань — один allowedUserId. */
export function allowedUserIds(config: AllowedUsersConfig): string[] {
  const list = Array.isArray(config.allowedUserIds) ? config.allowedUserIds : []
  return normalizeAllowedUserIds(list.length ? list : [config.allowedUserId])
}

export function normalizeAllowedUserIds(value: unknown): string[] {
  const seen = new Set<string>()
  for (const item of Array.isArray(value) ? value : []) {
    const id = typeof item === 'string' ? item.trim() : ''
    if (id && id.length <= 64 && !seen.has(id)) seen.add(id)
    if (seen.size >= MAX_ALLOWED_USERS) break
  }
  return [...seen]
}

export function isAllowedUser(config: AllowedUsersConfig, userId: string): boolean {
  return allowedUserIds(config).includes(userId)
}
