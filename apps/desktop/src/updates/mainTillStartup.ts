import { activeMainTillLock, launchMainTillFinisher, prepareMainTillSwap, readStagedMainTill, releaseMainTillLock, requestWindowAfterUpdate, takeMainTillLock, writeMainTillResult, type MainTillLock } from './mainTillUpdate'
import { openUpdateSplash, type UpdateSplash } from './updateSplashWindow'

/**
 * 28.11.2026: на старті головної каси — поставити підготовлену версію (mainTillUpdate.ts).
 * 'exit' — цей процес має вийти, нічого більше не відкриваючи (ні бази, ні мережі): або помічник запущено й він
 *   відкриє програму знову, або установку вже веде інший процес (29.11.2026) і теку app треба звільнити.
 * 'continue' — працюємо далі на поточній версії (оновлення немає або воно не вдалося; причина — у result.json).
 */
export async function applyStagedMainTillAtStartup(input: {
  packaged: boolean; background: boolean; execPath: string; env: NodeJS.ProcessEnv
  currentReleaseId: string | null | undefined; pid: number; record: (event: string, details?: unknown) => void
}): Promise<'continue' | 'exit'> {
  const localAppData = input.env.LOCALAPPDATA
  if (!input.packaged || !localAppData || process.platform !== 'win32') return 'continue'
  let manifest
  try { manifest = readStagedMainTill({ localAppData, execPath: input.execPath, currentReleaseId: input.currentReleaseId, env: input.env }) }
  catch (error) { input.record('main-till-update-read-failed', { error }); return 'continue' }
  if (!manifest) return 'continue'
  let lock: MainTillLock
  try {
    if (activeMainTillLock(localAppData)) throw Error('busy')
    lock = await takeMainTillLock(localAppData, manifest.releaseId, input.pid)
  } catch (error) {
    // Установку вже веде інший процес: виходимо, щоб не тримати теку програми. Вікно просить відкрити себе після неї.
    input.record('main-till-update-busy', { release: manifest.releaseId, error })
    if (!input.background) { try { await requestWindowAfterUpdate(localAppData) } catch { /* помічник відкриє, як було задано */ } }
    return 'exit'
  }
  input.record('main-till-update-start', { release: manifest.releaseId })
  let splash: UpdateSplash | null = null
  try {
    if (!input.background) splash = await openUpdateSplash('Оновлення програми')
    splash?.progress(0.02, 'Готую нову версію…')
    await prepareMainTillSwap(manifest, localAppData, (fraction, text) => splash?.progress(fraction, text))
    splash?.progress(0.99, 'Перезапускаю програму…')
    await launchMainTillFinisher({ localAppData, lock, parentPid: input.pid, background: input.background, systemRoot: input.env.SystemRoot })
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
