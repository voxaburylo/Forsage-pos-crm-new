import { cloudPartsDirectory, CloudPartStore, createCloudPortableTransport, fetchCloudManifest } from './cloudRelease'
import { MainTillCloudUpdater } from './mainTillCloudUpdate'
import { ManagerUpdateClient, type ManagerUpdateDeps } from './managerUpdateClient'

/**
 * 07.12.2026: усі автооновлення програми в одному місці (винесено з main.ts).
 * - ПК менеджера (та будь-який інший ПК): нова версія з головного ПК у мережі, а якщо там немає новішої чи він
 *   недоступний — з хмари; ставиться після закриття або кнопкою «Оновити зараз».
 * - Головна каса: нова версія з хмари готується у фоні, ставиться лише при наступному відкритті каси.
 */
export function createDesktopUpdates(deps: Omit<ManagerUpdateDeps, 'cloud'> & { isMainTill: () => boolean; supabaseUrl: () => string | null }) {
  const managerUpdates = new ManagerUpdateClient({ ...deps, cloud: signal => {
    const supabaseUrl = deps.supabaseUrl(), localAppData = deps.env.LOCALAPPDATA
    if (!supabaseUrl || !localAppData) return null
    const parts = new CloudPartStore({ supabaseUrl, directory: cloudPartsDirectory(localAppData), signal })
    return createCloudPortableTransport({ manifest: () => fetchCloudManifest({ supabaseUrl, signal }), parts })
  } })
  const tillCloud = new MainTillCloudUpdater({ packaged: deps.packaged, releaseId: deps.releaseId, env: deps.env, execPath: deps.execPath,
    isMainTill: deps.isMainTill, busy: deps.busy, supabaseUrl: deps.supabaseUrl, record: deps.record })
  return { managerUpdates, tillCloud }
}
