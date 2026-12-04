import type { ExternalBackupStatus } from '@/lib/desktopBridge'

export type ExternalBackupNotice = { tone: 'ok' | 'warn' | 'info'; text: string }

const DAY = 24 * 60 * 60_000
const moment = (value: string) => new Date(value).toLocaleString('uk-UA')

/** Що сказати власнику про копію на флешці. null — нагадувати нічого (для головного екрана). */
export function externalBackupNotice(status: ExternalBackupStatus, now = Date.now()): ExternalBackupNotice {
  if (!status.folder) return { tone: 'info', text: status.candidates?.length
    ? `Флешку для копій не вибрано. У комп'ютері є диск ${status.candidates.join(', ')} — виберіть його, і свіжа копія записуватиметься щоразу, коли закривають касу.`
    : 'Флешку для копій не вибрано. Усі копії зараз лише на диску цього ПК. Вставте флешку й виберіть її тут.' }
  const last = status.last_copy_at ? Date.parse(status.last_copy_at) : NaN
  const age = Number.isFinite(last) ? Math.floor((now - last) / DAY) : null
  if (!status.available) {
    // Касу закривали без флешки: свіжа копія чекає в черзі — це вже привід нагадати, навіть якщо стара копія недавня.
    return { tone: status.stale || status.pending ? 'warn' : 'info', text: age === null
      ? 'Вставте флешку з копіями: копію ще не записано.'
      : `Вставте флешку з копіями: остання копія — ${moment(status.last_copy_at!)}${age >= 1 ? ` (${age} дн. тому)` : ''}${status.pending ? ', а касу після цього вже закривали' : ''}. Після підключення програма допише копію сама.` }
  }
  if (status.last_error && status.stale) return { tone: 'warn', text: `Копію на флешку не записано: ${status.last_error}` }
  if (status.stale) return { tone: 'warn', text: age === null ? 'Копію на флешку ще не записано.' : `Остання копія на флешці — ${age} дн. тому.` }
  if (status.pending) return { tone: 'info', text: `Касу закрили — свіжа копія на флешку записується. Попередня: ${moment(status.last_copy_at!)}.` }
  return { tone: 'ok', text: `Остання копія на флешці: ${moment(status.last_copy_at!)}.` }
}

/** Диск, який варто запропонувати власнику на головному екрані: флешку ще не вибрано, а диск у комп'ютері вже є. */
export function externalBackupOffer(status: ExternalBackupStatus | null, dismissed: readonly string[] = []): string | null {
  if (!status || status.folder) return null
  return status.candidates?.find(drive => !dismissed.includes(drive)) ?? null
}

/** Нагадування на головному екрані — лише коли є що робити. */
export function externalBackupReminder(status: ExternalBackupStatus | null, now = Date.now()): string | null {
  if (!status?.folder) return null
  const notice = externalBackupNotice(status, now)
  return notice.tone === 'warn' ? notice.text : null
}
