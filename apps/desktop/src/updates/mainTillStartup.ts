import path from 'node:path'
import { activeMainTillLock, launchMainTillFinisher, mainTillDispatchUnfinished, mainTillPaths, prepareMainTillSwap, writeMainTillReady, readStagedMainTill, releaseMainTillLock, requestWindowAfterUpdate, takeMainTillLock, writeMainTillResult, type MainTillLock } from './mainTillUpdate'
import { openUpdateSplash, type UpdateSplash } from './updateSplashWindow'

/**
 * 28.11.2026: на старті головної каси — поставити підготовлену версію (mainTillUpdate.ts).
 * 'exit' — цей процес має вийти, нічого більше не відкриваючи (ні бази, ні мережі): або помічник запущено й він
 *   відкриє програму знову, або установку вже веде інший процес (29.11.2026) і теку app треба звільнити.
 * 'continue' — працюємо далі на поточній версії (оновлення немає або воно не вдалося; причина — у result.json).
 *
 * 30.11.2026 — після простою каси (помічник не виконувався, а кожен запуск знову «ставив оновлення» й виходив):
 *  - ФОНОВИЙ запуск версію НЕ ставить. Оновлення — лише коли касу відкривають вікном (власник так і просив:
 *    «обновляется только при перезапуске и окно загрузки»); фон працює далі на поточній версії;
 *  - невдала установка НЕ блокує запуск: якщо попередній запуск уже відправив помічника, а результату немає й помічник
 *    не працює, — версію позначаємо «не встановлено» й відкриваємо касу на поточній. Друга спроба — лише після нового
 *    stage-main-till.cjs (він очищає підготовлену теку).
 */
export async function applyStagedMainTillAtStartup(input: {
  packaged: boolean; background: boolean; execPath: string; env: NodeJS.ProcessEnv
  currentReleaseId: string | null | undefined; pid: number; record: (event: string, details?: unknown) => void
  /** Лише для репетицій: після заміни тек нічого не запускати. */
  relaunch?: 'none'
}): Promise<'continue' | 'exit'> {
  const localAppData = input.env.LOCALAPPDATA
  if (!input.packaged || !localAppData || process.platform !== 'win32') return 'continue'
  // Каса з постійної теки повідомляє скрипту підготовки, що вона вміє ставити оновлення при перезапуску (протокол 2).
  if (input.currentReleaseId && path.resolve(path.dirname(input.execPath)).toLowerCase() === path.resolve(mainTillPaths(localAppData).appDir).toLowerCase()) {
    try { await writeMainTillReady(localAppData, input.currentReleaseId) } catch (error) { input.record('main-till-ready-mark-failed', { error }) }
  }
  let manifest
  try { manifest = readStagedMainTill({ localAppData, execPath: input.execPath, currentReleaseId: input.currentReleaseId, env: input.env }) }
  catch (error) { input.record('main-till-update-read-failed', { error }); return 'continue' }
  if (!manifest) return 'continue'
  if (input.background) {
    input.record('main-till-update-waits-for-window', { release: manifest.releaseId })
    return 'continue'
  }
  try {
    if (mainTillDispatchUnfinished(localAppData, manifest.releaseId)) {
      input.record('main-till-update-abandoned', { release: manifest.releaseId })
      await writeMainTillResult(localAppData, { releaseId: manifest.releaseId, state: 'failed', message: 'Помічник установки не завершив роботу — версію не встановлено' })
      return 'continue'
    }
  } catch (error) { input.record('main-till-update-read-failed', { error }); return 'continue' }
  let lock: MainTillLock
  try {
    if (activeMainTillLock(localAppData)) throw Error('busy')
    lock = await takeMainTillLock(localAppData, manifest.releaseId, input.pid)
  } catch (error) {
    // Установку вже веде інший процес: виходимо, щоб не тримати теку програми. Вікно просить відкрити себе після неї.
    input.record('main-till-update-busy', { release: manifest.releaseId, error })
    try { await requestWindowAfterUpdate(localAppData) } catch { /* помічник відкриє, як було задано */ }
    return 'exit'
  }
  input.record('main-till-update-start', { release: manifest.releaseId })
  let splash: UpdateSplash | null = null
  try {
    splash = await openUpdateSplash('Оновлення програми')
    splash?.progress(0.02, 'Готую нову версію…')
    await prepareMainTillSwap(manifest, localAppData, (fraction, text) => splash?.progress(fraction, text))
    splash?.progress(0.99, 'Перезапускаю програму…')
    await launchMainTillFinisher({ localAppData, lock, parentPid: input.pid, background: false, systemRoot: input.env.SystemRoot, relaunch: input.relaunch })
    input.record('main-till-update-dispatched', { release: manifest.releaseId })
    return 'exit'
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500)
    input.record('main-till-update-failed', { release: manifest.releaseId, error })
    try { await writeMainTillResult(localAppData, { releaseId: manifest.releaseId, state: 'failed', message }) } catch { /* причина в чорній скриньці */ }
    try { await releaseMainTillLock(localAppData, lock.jobId) } catch { /* покинутий замок знімається сам */ }
    return 'continue'
  } finally {
    splash?.close()
  }
}

/**
 * Звідки й як запущено програму — для оновлення при старті. Звичайний запуск: як є.
 * Репетиція (scripts/main-till-update-rehearsal.cjs): НЕ зібрана програма (`electron .`) з FORSAGE_UPDATE_REHEARSAL=1 і
 * своїм LOCALAPPDATA у тимчасовій теці поводиться як каса з теки %LOCALAPPDATA%\Forsage\app і після заміни тек нічого не
 * запускає. У зібраній програмі цей перемикач не діє: справжню касу ним не зачепити.
 */
export function startupUpdateInput(app: { isPackaged: boolean }, env: NodeJS.ProcessEnv, execPath: string): { packaged: boolean; execPath: string; relaunch?: 'none' } {
  if (app.isPackaged || env.FORSAGE_UPDATE_REHEARSAL !== '1' || !env.LOCALAPPDATA) return { packaged: app.isPackaged, execPath }
  return { packaged: true, execPath: path.join(env.LOCALAPPDATA, 'Forsage', 'app', 'Forsage.exe'), relaunch: 'none' }
}
