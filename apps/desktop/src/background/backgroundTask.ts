import { spawnSync } from 'node:child_process'
import { BACKGROUND_TASK } from './tillOwner'

type Run = (command: string, args: string[], options: { windowsHide: boolean; timeout: number; stdio: 'ignore' }) => { status: number | null }

/**
 * Чи встановлено фоновий режим каси (задача планувальника Windows «Forsage\TillBackground»).
 * Потрібно, закриваючи вікно: якщо після вікна запуститься фон, копію на флешку допише він, і чекати її не треба.
 * Будь-яка непевність (не Windows, планувальник не відповів) — «ні»: тоді копія пишеться по-старому, до закриття.
 */
export function backgroundTaskInstalled(run: Run = spawnSync, platform: string = process.platform): boolean {
  if (platform !== 'win32') return false
  try { return run('schtasks.exe', ['/Query', '/TN', BACKGROUND_TASK], { windowsHide: true, timeout: 4_000, stdio: 'ignore' }).status === 0 }
  catch { return false }
}
