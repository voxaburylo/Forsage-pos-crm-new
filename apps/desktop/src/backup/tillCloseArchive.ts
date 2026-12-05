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
  // 05.12.2026: у базі нічого не змінилось після попередньої копії — нічого не писали, вікно не затримуємо.
  unchanged: { text: 'змін немає — копія на флешці вже свіжа', holdMs: 700 },
  failed: { text: 'не записано — програма повторить при наступному запуску', holdMs: 4_000 },
  timeout: { text: 'флешка не відповідає — копію буде дописано при наступному запуску', holdMs: 4_000 },
}

/**
 * 04.12.2026 (власник: «часто виходжу й заходжу в програму, щоразу чекати копію по 30 секунд — довго»).
 * Що робити з копією на флешку, коли програма завершується:
 *  - 'leave' — копію допише інший запуск, цей не чекає нічого: закривається вікно головної каси, а після нього
 *    працює фон (він пише копію за 20 секунд після старту); або завершується сам фон (відкривають вікно каси —
 *    воно допише). Позначку «потрібна свіжа копія» вже поставлено, тож копія не губиться;
 *  - 'wait' — фонового режиму немає: після вікна програма не працює, тому копію пишемо зараз, з вікном
 *    «не вимикайте комп'ютер» (як було);
 *  - 'finish' — ПК менеджера або вихід заради оновлення: свіжа копія не потрібна, чекаємо лише ту, що вже йде.
 */
export type TillCloseCopyMode = 'leave' | 'wait' | 'finish'

export function tillCloseCopyMode(input: { mainTillWindow: boolean; backgroundMode: boolean; backgroundInstalled: () => boolean }): TillCloseCopyMode {
  if (input.backgroundMode) return 'leave'
  if (!input.mainTillWindow) return 'finish'
  return input.backgroundInstalled() ? 'leave' : 'wait'
}

export interface TillCloseCopyDeps extends Omit<TillCloseArchiveDeps, 'service'> {
  service: TillCloseArchiveDeps['service'] & { stop(): Promise<void>; abandon(): void }
  mode: TillCloseCopyMode
}

/** Крок завершення програми «копія на флешку». Ніколи не кидає помилку. */
export async function finishFlashCopyOnQuit(deps: TillCloseCopyDeps): Promise<TillCloseCopyMode> {
  try {
    if (deps.mode === 'leave') {
      deps.service.abandon()
      deps.record?.('flash-copy-left-to-next-run', {})
      return deps.mode
    }
    if (deps.mode === 'wait') await archiveOnTillClose(deps)
    await deps.service.stop()
  } catch { /* закриття каси не має зірватись через флешку */ }
  return deps.mode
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
      notice = deps.openNotice().then(opened => { opened.progress(0.5, 'перевіряю й записую, не виймайте флешку'); return opened }).catch(() => null)
    })
  } catch { outcome = 'failed' }
  deps.record?.('flash-copy-on-close', { outcome, ms: Date.now() - startedAt })
  const opened = notice ? await (notice as Promise<TillCloseNotice | null>) : null
  if (opened) {
    const result = outcome === 'done' || outcome === 'unchanged' || outcome === 'failed' || outcome === 'timeout' ? RESULT[outcome] : null
    try {
      if (result) { opened.progress(1, result.text); await wait(result.holdMs) }
    } finally { opened.close() }
  }
  return outcome
}
