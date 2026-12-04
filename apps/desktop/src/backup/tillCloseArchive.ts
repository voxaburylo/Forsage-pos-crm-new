import type { TillClosedOutcome } from './externalBackup'

/**
 * Вікно каси закривається — свіжа копія на флешку (04.12.2026, слово власника: «кожен раз коли закривається каса
 * робиться нова копія, попередні видаляються»).
 *
 * Чому тут, а не «колись у фоні»: касу закривають наприкінці дня й одразу вимикають комп'ютер. Тому копія пишеться,
 * поки програма завершується, а на екрані стоїть маленьке вікно «Копія на флешку… не вимикайте комп'ютер».
 * Флешки немає — нічого не показуємо й не чекаємо: копія лишається в черзі й запишеться, щойно флешку вставлять.
 * Флешка зависла — чекаємо не довше межі; каса все одно закривається, копія дописується при наступному запуску.
 */
export const TILL_CLOSE_CAP_MS = 3 * 60_000

export interface TillCloseNotice { progress(fraction: number, text: string): void; close(): void }

export interface TillCloseArchiveDeps {
  service: { tillClosed(capMs: number, onStart?: () => void): Promise<TillClosedOutcome> }
  openNotice: () => Promise<TillCloseNotice>
  capMs?: number
  record?: (event: string, details: Record<string, unknown>) => void
  wait?: (ms: number) => Promise<void>
}

const RESULT: Record<Exclude<TillClosedOutcome, 'not-configured' | 'no-flash'>, { text: string; holdMs: number }> = {
  done: { text: 'записано й перевірено', holdMs: 1_500 },
  failed: { text: 'не записано — програма повторить при наступному запуску', holdMs: 4_000 },
  timeout: { text: 'флешка не відповідає — копію буде дописано при наступному запуску', holdMs: 4_000 },
}

/** Ніколи не кидає помилку: закриття каси не має зірватись через флешку. */
export async function archiveOnTillClose(deps: TillCloseArchiveDeps): Promise<TillClosedOutcome> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) }))
  let notice: Promise<TillCloseNotice | null> | null = null
  const startedAt = Date.now()
  let outcome: TillClosedOutcome = 'failed'
  try {
    outcome = await deps.service.tillClosed(deps.capMs ?? TILL_CLOSE_CAP_MS, () => {
      // Вікно відкриваємо лише тоді, коли справді є що писати: флешку вибрано й вона на місці.
      notice = deps.openNotice().then(opened => { opened.progress(0.5, 'записую, не виймайте флешку'); return opened }).catch(() => null)
    })
  } catch { outcome = 'failed' }
  deps.record?.('flash-copy-on-close', { outcome, ms: Date.now() - startedAt })
  const opened = notice ? await (notice as Promise<TillCloseNotice | null>) : null
  if (opened) {
    const result = outcome === 'done' || outcome === 'failed' || outcome === 'timeout' ? RESULT[outcome] : null
    try {
      if (result) { opened.progress(1, result.text); await wait(result.holdMs) }
    } finally { opened.close() }
  }
  return outcome
}
