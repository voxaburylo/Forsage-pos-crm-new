/**
 * 21.11.2026 (план: «чистий журнал проблем»). Записи на кшталт «Команда каси «desktop:pos:checkout»
 * завершилась помилкою» показуємо людською мовою, а записи, які не повторювались понад 14 днів,
 * за замовчуванням ховаємо (вони лишаються в журналі, кнопка «Показати старі»).
 */
const CHANNEL_NAMES: Array<[RegExp, string]> = [
  [/^desktop:pos:checkout$/, 'Продаж на касі'],
  [/^desktop:pos:(open|close)-shift$/, 'Відкриття/закриття зміни'],
  [/^desktop:print:labels-tspl$/, 'Друк етикеток'],
  [/^desktop:print:/, 'Друк'],
  [/^desktop:inventory:scan$/, 'Сканування в ревізії'],
  [/^desktop:inventory:/, 'Ревізія'],
  [/^desktop:supply:commit-receiving$/, 'Проведення накладної'],
  [/^desktop:supply:/, 'Накладні'],
  [/^desktop:sync:/, 'Обмін із сервером'],
  [/^desktop:auth:/, 'Вхід у програму'],
  [/^desktop:backup:/, 'Резервна копія'],
  [/^desktop:catalog:/, 'Товари'],
  [/^desktop:orders:/, 'Замовлення'],
]

export const STALE_PROBLEM_DAYS = 14

export function problemTitle(title: string): string {
  const match = /^Команда каси «([^»]+)» завершилась помилкою$/.exec(title.trim())
  if (!match) return title
  const name = CHANNEL_NAMES.find(([pattern]) => pattern.test(match[1]))?.[1]
  return name ? `${name}: помилка` : title
}

export function problemDetail(detail: string | null | undefined): string | null {
  if (!detail) return null
  const fingerprint = /Відбиток: ([0-9a-f]+)/.exec(detail)?.[1]
  if (/^Технічна помилка/.test(detail.trim())) {
    return 'Причина не розпізнана. Якщо повторюється — повідомте розробнику' + (fingerprint ? ` (код ${fingerprint.slice(0, 8)}).` : '.')
  }
  return detail.replace(/\s*\[[a-z-]+\]\.?/g, '.').replace(/\s*Відбиток: [0-9a-f]+\.?/, '').replace(/\.\.+/g, '.').trim()
}

export function isStaleProblem(lastSeenAt: string, now = Date.now()): boolean {
  const time = Date.parse(lastSeenAt)
  return Number.isFinite(time) && now - time > STALE_PROBLEM_DAYS * 24 * 60 * 60 * 1000
}

/**
 * 05.12.2026 (власник: «купа помилок довгим списком»): однакові записи (та сама назва й пояснення, напр. два рядки
 * «Синхронізація завершилась помилкою» з тим самим відбитком) показуються одним рядком із сумою повторів.
 */
export type ProblemGroup<T extends { id: string; title: string; detail?: string | null; occurrences: number; last_seen_at: string; resolved_at?: string | null }> =
  T & { ids: string[] }

export function groupProblems<T extends { id: string; title: string; detail?: string | null; occurrences: number; last_seen_at: string; resolved_at?: string | null }>(rows: readonly T[]): Array<ProblemGroup<T>> {
  const groups = new Map<string, ProblemGroup<T>>()
  for (const row of rows) {
    const key = [row.resolved_at ? 'closed' : 'open', problemTitle(row.title), problemDetail(row.detail) ?? ''].join('\u0000')
    const group = groups.get(key)
    if (!group) { groups.set(key, { ...row, ids: [row.id] }); continue }
    group.ids.push(row.id)
    group.occurrences += row.occurrences
    if (row.last_seen_at > group.last_seen_at) group.last_seen_at = row.last_seen_at
  }
  return [...groups.values()]
}
