import path from 'node:path'
import {
  copyDirectory, currentExternalFolder, ExternalBackupService, importExternalCopy, readExternalConfig, setExternalFolder,
  type FlashArchiveParts,
} from './externalBackup'
import { driveCandidates } from './flashDrive'
import { attachCardPhotosFromFlash, mirrorCardPhotos } from './cardPhotosFolder'
import { fingerprintInWorker, flashExtras, stagePricesFromFlash, syncSupplierPhotos } from './fullArchive'
import { countLocalPhotos } from '../supplierCopy/photoMirror'

/**
 * Копії на флешку: створення служби й команди екрана «Налаштування → ПК → Копії на флешку».
 * Винесено з main.ts 04.12.2026 (main.ts понад 1 500 рядків) разом із новим: повний архів, вибір флешки одним натиском.
 */
export interface ExternalBackupWiringDeps {
  onError: (error: unknown) => void
  onEvent?: (event: string, details: Record<string, unknown>) => void
}

/**
 * Служба з повним архівом: база, поруч фото карток окремою текою, прайси й фото постачальників.
 * 05.12.2026: база без змін після попередньої копії — копія не переписується (fingerprint).
 */
export function createExternalBackups(dataRoot: string, database: ConstructorParameters<typeof ExternalBackupService>[1],
  deps: ExternalBackupWiringDeps): ExternalBackupService {
  const parts: FlashArchiveParts = {
    fingerprint: fingerprintInWorker,
    cardPhotos: async (snapshot, copyDir) => {
      const photos = await mirrorCardPhotos(snapshot, dataRoot, copyDir)
      deps.onEvent?.('flash-card-photos', { ...photos })
    },
    extras: flashExtras(dataRoot, deps.onEvent),
    topUp: async copyDir => {
      const synced = await syncSupplierPhotos(dataRoot, copyDir)
      if (synced.toFlash.copied || synced.toPc.copied) deps.onEvent?.('flash-photos-synced', { to_flash: synced.toFlash.copied, to_pc: synced.toPc.copied })
    },
    onEvent: deps.onEvent,
  }
  return new ExternalBackupService(dataRoot, database, deps.onError, undefined, parts)
}

export interface ExternalBackupIpcDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handle: (channel: string, handler: (event: any, ...args: any[]) => unknown) => void
  service: () => ExternalBackupService | null
  dataRoot: () => string | null
  /** Вікно вибору папки; null — власник скасував. */
  pickFolder: (current: string | null) => Promise<string | null>
  assertUsable: (file: string) => void
  diagnostic: (event: string, details: unknown) => void
}

export function registerExternalBackupIpc(deps: ExternalBackupIpcDeps): void {
  const ready = () => {
    const service = deps.service(), dataRoot = deps.dataRoot()
    if (!service || !dataRoot) throw new Error('LOCAL_DATA_ROOT_NOT_READY')
    return { service, dataRoot }
  }
  // Разом зі станом копій — скільки фото постачальників уже лежить на цьому ПК (вони теж ідуть на флешку).
  const status = () => { const { service, dataRoot } = ready(); return { ...service.status(), supplier_photos: countLocalPhotos(dataRoot) } }
  // Перша копія — одразу, щоб власник побачив результат.
  const choose = async (folder: string) => {
    const { service, dataRoot } = ready()
    setExternalFolder(dataRoot, folder)
    await service.runNow({ fresh: true, force: true }).catch(error => deps.diagnostic('external-backup-failed', error))
    return status()
  }
  // Друга копія на флешці / зовнішньому диску (рішення власника 17.11.2026).
  deps.handle('desktop:backup:external-status', () => status())
  deps.handle('desktop:backup:external-choose', async () => {
    const { service, dataRoot } = ready()
    const picked = await deps.pickFolder(readExternalConfig(dataRoot).folder)
    return picked ? choose(picked) : status()
  })
  // 04.12.2026: «флешку я вставлю пізніше» — диск, що з'явився в комп'ютері, вибирається одним натиском.
  deps.handle('desktop:backup:external-use', async (_event, drive: string) => {
    const { dataRoot } = ready()
    const wanted = driveCandidates(dataRoot).find(root => root.toLowerCase() === String(drive).toLowerCase())
    if (!wanted) throw new Error('Цей диск зараз не підключено. Вставте флешку й спробуйте ще раз.')
    return choose(wanted)
  })
  deps.handle('desktop:backup:external-clear', () => {
    const { service, dataRoot } = ready()
    setExternalFolder(dataRoot, null)
    return status()
  })
  deps.handle('desktop:backup:external-run', async () => {
    const { service } = ready()
    // Кнопка «Записати копію зараз» пише завжди, навіть якщо в базі немає змін: власник хоче бачити свіжий файл.
    await service.runNow({ fresh: true, force: true })
    return status()
  })
  deps.handle('desktop:backup:external-import', async (_event, fileName: string) => {
    const dataRoot = deps.dataRoot()
    const folder = dataRoot ? currentExternalFolder(dataRoot) : null
    if (!dataRoot || !folder) throw new Error('Папку з копіями не вибрано або флешку не підключено')
    // Фото карток лежать на флешці окремою текою: вкладаємо їх у розпаковану копію, далі їх повертає штатне «Відновити».
    let photos: unknown = null
    const result = await importExternalCopy(folder, String(fileName), path.join(dataRoot, 'backups'), deps.assertUsable, new Date(),
      async file => { photos = await attachCardPhotosFromFlash(file, copyDirectory(folder)) })
    // Разом із базою повертаємо прайси постачальників: програма візьме їх після перезапуску, якщо своїх немає.
    // Фото постачальників повертає щогодинна звірка з флешкою. Збій тут не скасовує відновлення бази.
    const prices = await stagePricesFromFlash(copyDirectory(folder), dataRoot).catch(() => false)
    deps.diagnostic('external-backup-imported', { fileName: result.fileName, sizeBytes: result.sizeBytes, prices, photos })
    return result
  })
}
