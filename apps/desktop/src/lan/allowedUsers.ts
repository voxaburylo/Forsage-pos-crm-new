/**
 * 07.12.2026, рішення власника «Дозволити кількох»: раніше головний ПК пускав з інших ПК лише одного вибраного
 * працівника (allowedUserId) і власника. Тепер — список (allowedUserIds): менеджер на одному ПК, касир на іншому.
 * Старе поле allowedUserId лишається першим зі списку — старі налаштування й екрани читаються як і раніше.
 *
 * 07.12.2026 (пізніше, власник: «я хочу установить, ввести пароль сотрудника и работать»): типово з інших ПК можуть
 * працювати ВСІ активні працівники (staffAccess 'all'; шиномонтажник у програму не входить і так). Власник може
 * перемкнути на «лише відмічені» ('list'). Старий файл налаштувань без staffAccess читається як 'all'.
 */
export const MAX_ALLOWED_USERS = 20

export type StaffAccess = 'all' | 'list'

export interface AllowedUsersConfig { allowedUserId: string; allowedUserIds?: string[]; staffAccess?: StaffAccess }

export function staffAccessOf(config: { staffAccess?: unknown }): StaffAccess {
  return config.staffAccess === 'list' ? 'list' : 'all'
}

/** Список відмічених: новий формат, а для старого файлу налаштувань — один allowedUserId. */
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
  return staffAccessOf(config) === 'all' || allowedUserIds(config).includes(userId)
}

/** Чи пускає головний ПК з інших ПК хоч когось, крім власника. */
export function anyStaffAllowed(config: AllowedUsersConfig): boolean {
  return staffAccessOf(config) === 'all' || allowedUserIds(config).length > 0
}
