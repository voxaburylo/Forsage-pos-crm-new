import { launchMainTillFinisher, prepareMainTillSwap, readStagedMainTill, writeMainTillResult } from './mainTillUpdate'
import { openUpdateSplash, type UpdateSplash } from './updateSplashWindow'

/**
 * 28.11.2026: на старті головної каси — поставити підготовлену версію (mainTillUpdate.ts).
 * true — помічник запущено, цей процес має вийти, нічого більше не відкриваючи (ні бази, ні мережі).
 * false — працюємо далі на поточній версії (оновлення немає або воно не вдалося; причина — у result.json).
 */
export async function applyStagedMainTillAtStartup(input: {
  packaged: boolean; background: boolean; execPath: string; env: NodeJS.ProcessEnv
  currentReleaseId: string | null | undefined; pid: number; record: (event: string, details?: unknown) => void
}): Promise<boolean> {
  const localAppData = input.env.LOCALAPPDATA
  if (!input.packaged || !localAppData || process.platform !== 'win32') return false
  let manifest
  try { manifest = readStagedMainTill({ localAppData, execPath: input.execPath, currentReleaseId: input.currentReleaseId, env: input.env }) }
  catch (error) { input.record('main-till-update-read-failed', { error }); return false }
  if (!manifest) return false
  input.record('main-till-update-start', { release: manifest.releaseId })
  let splash: UpdateSplash | null = null
  try {
    if (!input.background) splash = await openUpdateSplash('Оновлення програми')
    splash?.progress(0.02, 'Готую нову версію…')
    await prepareMainTillSwap(manifest, localAppData, (fraction, text) => splash?.progress(fraction, text))
    splash?.progress(0.99, 'Перезапускаю програму…')
    await launchMainTillFinisher({ localAppData, releaseId: manifest.releaseId, parentPid: input.pid, background: input.background, systemRoot: input.env.SystemRoot })
    input.record('main-till-update-dispatched', { release: manifest.releaseId })
    return true
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500)
    input.record('main-till-update-failed', { release: manifest.releaseId, error })
    try { await writeMainTillResult(localAppData, { releaseId: manifest.releaseId, state: 'failed', message }) } catch { /* причина в чорній скриньці */ }
    return false
  } finally {
    splash?.close()
  }
}
