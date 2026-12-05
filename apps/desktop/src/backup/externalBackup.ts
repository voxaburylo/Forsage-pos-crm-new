import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync,
  statSync, statfsSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGzip, createGunzip } from 'node:zlib'
import path from 'node:path'
import { runExportWorker } from './exportWorkerHost'
import { driveCandidates, relocateExternalFolder } from './flashDrive'

/**
 * Друга копія бази поза диском C: (флешка або зовнішній диск). Рішення власника 17.11.2026.
 * Береться перевірена копія, стискається, поряд кладеться SHA-256,
 * записане читається назад і звіряється. Немає носія — не помилка, а нагадування.
 *
 * 04.12.2026, слово власника: «кожен раз коли закривається каса робиться нова копія, попередні видаляються» і
 * «флешку я вставлю пізніше». Тому: закрили зміну чи вікно каси — потрібна свіжа копія (pending_since); флешки
 * немає — копія пишеться, щойно її вставлять; на флешці лишається одна, найсвіжіша (стара зникає лише після того,
 * як нову записано й перевірено). Що саме лежить в архіві — backup/fullArchive.ts.
 *
 * 05.12.2026 (власник: «часто виходжу й заходжу в програму», копія має бути швидшою): якщо після попередньої копії
 * в базі нічого не змінилось («відбиток даних» той самий — backup/dataFingerprint.ts) і та копія ціла на флешці,
 * нова не пишеться. Раз на добу копія переписується й перечитується в будь-якому разі; «Записати копію зараз» —
 * теж завжди пише. Фото карток більше не вкладаються в знімок — вони лежать на флешці окремою текою.
 */
export const EXTERNAL_FOLDER_NAME = 'Forsage-копії'
export const EXTERNAL_CONFIG_FILE = 'external-backup.json'
export const EXTERNAL_INTERVAL_MS = 24 * 60 * 60_000
export const EXTERNAL_STALE_MS = 2 * 24 * 60 * 60_000
/** 04.12.2026: на флешці — лише остання копія (до того було 30). */
export const EXTERNAL_KEEP = 1
/** Після невдалої спроби наступна — не раніше ніж за стільки: кожна спроба робить свіжу копію бази. */
export const EXTERNAL_RETRY_MS = 10 * 60_000
/** Як часто дивимось, чи вставили флешку й чи не час писати копію. */
export const EXTERNAL_CHECK_MS = 60_000
/** Як часто звіряємо фото постачальників між ПК і флешкою, коли копія бази не потрібна. */
export const EXTERNAL_TOPUP_MS = 60 * 60_000
const MIN_KEEP_WHEN_FULL = 3
const MAX_RESTORED_DB_BYTES = 4 * 1024 * 1024 * 1024
const ARCHIVE = /^Forsage-(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-[a-f0-9]{8}\.db\.gz$/

/** Остання повністю записана копія (база й фото карток): її файл на флешці й «відбиток даних» бази в ній. */
export interface CurrentFlashCopy { file: string; sha256: string; bytes: number; fingerprint: string }
export interface ExternalBackupConfig {
  folder: string | null; last_copy_at: string | null; last_error: string | null
  /** Касу (зміну чи вікно) закрили, а свіжої копії на флешці ще немає — відколи. */
  pending_since: string | null
  /** null — невідомо (стара збірка, фото карток не дописались, флешку змінили): наступна копія пишеться завжди. */
  current: CurrentFlashCopy | null
}
export interface ExternalCopy { fileName: string; sizeBytes: number; createdAt: string; sha256: string | null }
/** unchanged — нічого не писали: у базі немає змін, на флешці лишилась та сама копія. */
export type FlashCopyResult = ExternalCopy & { unchanged?: boolean }
export interface ExternalStatus {
  folder: string | null
  available: boolean
  same_drive: boolean
  last_copy_at: string | null
  last_error: string | null
  stale: boolean
  copies: ExternalCopy[]
  /** Касу закрили, свіжа копія ще чекає флешку. */
  pending: boolean
  /** Диски, які можна вибрати одним натиском (коли флешку ще не вибрано або її не видно). */
  candidates: string[]
}

const configPath = (dataRoot: string) => path.join(dataRoot, EXTERNAL_CONFIG_FILE)
const driveOf = (value: string) => path.parse(path.resolve(value)).root.toLowerCase()

function currentCopy(raw: unknown): CurrentFlashCopy | null {
  const value = raw as Partial<CurrentFlashCopy> | null
  if (!value || typeof value !== 'object') return null
  return typeof value.file === 'string' && typeof value.sha256 === 'string' && typeof value.fingerprint === 'string'
    && typeof value.bytes === 'number' && value.bytes > 0
    ? { file: value.file, sha256: value.sha256, bytes: value.bytes, fingerprint: value.fingerprint } : null
}

export function readExternalConfig(dataRoot: string): ExternalBackupConfig {
  try {
    const raw = JSON.parse(readFileSync(configPath(dataRoot), 'utf8'))
    return {
      folder: typeof raw.folder === 'string' && path.isAbsolute(raw.folder) ? raw.folder : null,
      last_copy_at: typeof raw.last_copy_at === 'string' ? raw.last_copy_at : null,
      last_error: typeof raw.last_error === 'string' ? raw.last_error : null,
      pending_since: typeof raw.pending_since === 'string' ? raw.pending_since : null,
      current: currentCopy(raw.current),
    }
  } catch { return { folder: null, last_copy_at: null, last_error: null, pending_since: null, current: null } }
}

export function writeExternalConfig(dataRoot: string, config: ExternalBackupConfig) {
  const target = configPath(dataRoot), partial = target + '.' + randomUUID().slice(0, 8) + '.partial'
  writeFileSync(partial, JSON.stringify(config, null, 2), 'utf8')
  renameSync(partial, target)
}

/** Нова папка: лише абсолютний шлях і не всередині даних програми. */
export function setExternalFolder(dataRoot: string, folder: string | null): ExternalBackupConfig {
  const current = readExternalConfig(dataRoot)
  if (folder !== null) {
    if (!path.isAbsolute(folder)) throw new Error('Вкажіть повний шлях до папки')
    const resolved = path.resolve(folder), root = path.resolve(dataRoot)
    if ((resolved + path.sep).toLowerCase().startsWith((root + path.sep).toLowerCase()))
      throw new Error('Оберіть флешку або зовнішній диск, а не папку з даними програми')
  }
  const next: ExternalBackupConfig = { folder: folder === null ? null : path.resolve(folder),
    last_copy_at: folder === current.folder ? current.last_copy_at : null, last_error: null,
    pending_since: folder === null ? null : current.pending_since,
    // Інша флешка — на ній тієї копії немає: наступна пишеться повністю.
    current: folder === current.folder ? current.current : null }
  writeExternalConfig(dataRoot, next)
  return next
}

export function copyDirectory(folder: string) { return path.join(folder, EXTERNAL_FOLDER_NAME) }

function isAvailable(folder: string | null): boolean {
  if (!folder) return false
  try { return statSync(folder).isDirectory() } catch { return false }
}

/**
 * Де зараз флешка. Windows може дати їй іншу букву (E: → F:): тоді шукаємо ту саму папку з копіями на інших дисках
 * і запам'ятовуємо нове місце. null — носій не вибрано або його не видно.
 */
export function currentExternalFolder(dataRoot: string, roots?: () => string[]): string | null {
  const config = readExternalConfig(dataRoot)
  if (!config.folder) return null
  if (isAvailable(config.folder)) return config.folder
  const moved = relocateExternalFolder(config.folder, dataRoot, EXTERNAL_FOLDER_NAME, roots?.())
  if (!moved) return null
  writeExternalConfig(dataRoot, { ...config, folder: moved })
  return moved
}

export function listExternalCopies(folder: string): ExternalCopy[] {
  const dir = copyDirectory(folder)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && ARCHIVE.test(entry.name))
    .map(entry => {
      const filePath = path.join(dir, entry.name)
      const [, day, hh, mm] = ARCHIVE.exec(entry.name)!
      let sha256: string | null = null
      try { sha256 = /^([a-f0-9]{64})\b/.exec(readFileSync(filePath + '.sha256', 'utf8'))?.[1] ?? null } catch { /* без контрольної суми */ }
      const info = statSync(filePath)
      return { copy: { fileName: entry.name, sizeBytes: info.size, createdAt: `${day}T${hh}:${mm}`, sha256 }, writtenAt: info.mtimeMs }
    })
    // Найсвіжіша — перша. У назві час лише до хвилини, тож дві копії однієї хвилини (закрили зміну й одразу вікно)
    // розрізняємо за часом запису файлу, а не за випадковим хвостом назви.
    .sort((a, b) => b.copy.createdAt.localeCompare(a.copy.createdAt) || b.writtenAt - a.writtenAt || b.copy.fileName.localeCompare(a.copy.fileName))
    .map(item => item.copy)
}

export function externalStatus(dataRoot: string, now = Date.now(), roots?: () => string[]): ExternalStatus {
  const folder = currentExternalFolder(dataRoot, roots)
  const config = readExternalConfig(dataRoot)
  const available = folder !== null
  const last = config.last_copy_at ? Date.parse(config.last_copy_at) : NaN
  return {
    folder: config.folder,
    available,
    same_drive: Boolean(config.folder) && driveOf(config.folder!) === driveOf(dataRoot),
    last_copy_at: config.last_copy_at,
    last_error: config.last_error,
    stale: Boolean(config.folder) && (!Number.isFinite(last) || now - last > EXTERNAL_STALE_MS),
    copies: available ? listExternalCopies(config.folder!) : [],
    pending: Boolean(config.folder) && config.pending_since !== null,
    candidates: available ? [] : driveCandidates(dataRoot, roots?.()),
  }
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

function removeQuietly(file: string) { try { if (existsSync(file)) unlinkSync(file) } catch { /* залишиться тимчасовий файл */ } }

/**
 * Файл → стиснений файл на носії + SHA-256 поруч; записане читається назад і звіряється.
 * Файл із такою самою назвою, якщо вже є, замінюється лише після звірки нового.
 */
export async function gzipVerified(source: string, finalPath: string): Promise<string> {
  const partial = finalPath + '.partial'
  removeQuietly(partial)
  try {
    const hash = createHash('sha256')
    const tap = new Transform({ transform(chunk, _enc, done) { hash.update(chunk); done(null, chunk) } })
    await pipeline(createReadStream(source), createGzip({ level: 6 }), tap, createWriteStream(partial, { flags: 'wx' }))
    const written = hash.digest('hex')
    // Флешка може «прийняти» запис і втратити його: звіряємо те, що реально лежить на носії.
    if (await sha256File(partial) !== written) throw new Error('Копія на носії не збігається із записаною. Перевірте флешку.')
    writeFileSync(finalPath + '.sha256', `${written}  ${path.basename(finalPath)}\n`, 'utf8')
    renameSync(partial, finalPath)
    return written
  } catch (error) {
    removeQuietly(partial)
    throw error
  }
}

/** Стисла копія + SHA-256 на носій; записане читається назад і звіряється. */
export async function writeExternalCopy(sourceDb: string, folder: string, now = new Date()): Promise<ExternalCopy> {
  const dir = copyDirectory(folder)
  mkdirSync(dir, { recursive: true })
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString()
  const fileName = `Forsage-${local.slice(0, 10)}_${local.slice(11, 13)}-${local.slice(14, 16)}-${randomUUID().slice(0, 8)}.db.gz`
  const finalPath = path.join(dir, fileName)
  try {
    const written = await gzipVerified(sourceDb, finalPath)
    return { fileName, sizeBytes: statSync(finalPath).size, createdAt: local.slice(0, 16), sha256: written }
  } catch (error) {
    removeQuietly(finalPath + '.sha256')
    throw error
  }
}

/** Недописані файли попередньої спроби (флешку витягли, ПК вимкнули) — прибираємо перед новою. */
export function removeStalePartials(folder: string): string[] {
  const dir = copyDirectory(folder)
  if (!existsSync(dir)) return []
  const stale = readdirSync(dir).filter(name => name.endsWith('.partial'))
  for (const name of stale) removeQuietly(path.join(dir, name))
  return stale
}

/** Excel на флешці потрібен лише свіжий: лишаємо останні `keep` файлів кожного виду. */
export function pruneExcelFiles(dir: string, keep = 1): string[] {
  const removed: string[] = []
  for (const kind of ['Товари', 'Клієнти']) {
    const files = readdirSync(dir).filter(name => name.startsWith(kind + '_') && name.endsWith('.xlsx')).sort().reverse()
    for (const name of files.slice(keep)) { removeQuietly(path.join(dir, name)); removed.push(name) }
  }
  return removed
}

/**
 * Лишаємо `keep` найсвіжіших; якщо місця мало — прибираємо старі, але не менше трьох копій.
 * justWritten — щойно записана й перевірена копія: вона лишається за будь-якого порядку (годинник ПК могли перевести).
 */
export function pruneExternalCopies(folder: string, keep = EXTERNAL_KEEP, freeBytes?: () => number, justWritten?: string): string[] {
  const listed = listExternalCopies(folder)
  const copies = justWritten ? [...listed.filter(copy => copy.fileName === justWritten), ...listed.filter(copy => copy.fileName !== justWritten)] : listed
  const removed: string[] = []
  const remove = (copy: ExternalCopy) => {
    const file = path.join(copyDirectory(folder), copy.fileName)
    unlinkSync(file); removeQuietly(file + '.sha256'); removed.push(copy.fileName)
  }
  for (const copy of copies.slice(Math.max(1, keep))) remove(copy)
  const left = copies.slice(0, Math.max(1, keep))
  const newest = left[0]
  const free = freeBytes ?? (() => { const s = statfsSync(folder); return Number(s.bavail) * Number(s.bsize) })
  while (newest && left.length > MIN_KEEP_WHEN_FULL && free() < newest.sizeBytes * 2) remove(left.pop()!)
  return removed
}

/**
 * Копія з носія → файл у папці копій цього ПК; далі штатне «Відновити» (як для хмарної копії).
 * Без збігу контрольної суми файл не використовується.
 */
export async function importExternalCopy(folder: string, fileName: string, backupsDir: string,
  assertUsable: (file: string) => void, now = new Date(),
  /** Що додати в розпаковану копію до її перевірки: фото карток із теки на флешці (backup/cardPhotosFolder.ts). */
  attach?: (file: string) => Promise<unknown>): Promise<{ fileName: string; sizeBytes: number }> {
  if (!ARCHIVE.test(fileName)) throw new Error('Некоректна назва копії')
  const source = path.join(copyDirectory(folder), fileName)
  const copy = listExternalCopies(folder).find(item => item.fileName === fileName)
  if (!copy) throw new Error('Копію на носії не знайдено')
  if (!copy.sha256) throw new Error('Поруч із копією немає контрольної суми (.sha256). Файл не використано.')
  if (await sha256File(source) !== copy.sha256) throw new Error('Контрольна сума копії не збігається. Файл не використано.')
  mkdirSync(backupsDir, { recursive: true })
  const target = `Forsage-${now.toISOString().slice(0, 10)}_usb-${fileName.slice(-14, -6)}.db`
  const finalPath = path.join(backupsDir, target), partial = finalPath + '.partial'
  if (existsSync(finalPath)) return { fileName: target, sizeBytes: statSync(finalPath).size }
  try {
    let total = 0
    const limit = new Transform({ transform(chunk, _enc, done) {
      total += chunk.length
      done(total > MAX_RESTORED_DB_BYTES ? new Error('Розпакована база неприпустимо велика') : null, chunk)
    } })
    await pipeline(createReadStream(source), createGunzip(), limit, createWriteStream(partial, { flags: 'wx' }))
    await attach?.(partial)
    assertUsable(partial)
    renameSync(partial, finalPath)
    return { fileName: target, sizeBytes: statSync(finalPath).size }
  } finally { for (const suffix of ['', '-journal', '-wal', '-shm']) removeQuietly(partial + suffix) }
}

/** Копія, описана в налаштуваннях, досі лежить на флешці: той самий файл, розмір і контрольна сума поруч. */
export function sameCopyOnFlash(folder: string, current: CurrentFlashCopy): ExternalCopy | null {
  const copy = listExternalCopies(folder).find(item => item.fileName === current.file)
  return copy && copy.sizeBytes === current.bytes && copy.sha256 === current.sha256 ? copy : null
}

type BackupSource = { listBackups(): Array<{ filePath: string; createdAt: string }>; backupNow(): Promise<string> }

/** Чим повний архів відрізняється від самої копії бази (backup/fullArchive.ts). Без цього — лише база й Excel. */
export interface FlashArchiveParts {
  /** «Відбиток даних» знімка бази (backup/dataFingerprint.ts): той самий, що в попередньої копії, — база не змінилась. */
  fingerprint?: (snapshot: string) => Promise<string>
  /** Фото карток зі знімка — у теку на флешці (backup/cardPhotosFolder.ts). Помилка = копія неповна. */
  cardPhotos?: (snapshot: string, copyDir: string) => Promise<unknown>
  /** Що кладеться поруч із копією бази: прайси й фото постачальників. quick — касу закривають, лише швидке. */
  extras?: (copyDir: string, mode: { quick: boolean; skipPhotos: boolean }) => Promise<void>
  /** Раз на годину, коли флешка вставлена, а копія бази не потрібна: звірка фото постачальників в обидва боки. */
  topUp?: (copyDir: string) => Promise<unknown>
  /** Для тестів: диски, на яких шукаємо флешку з іншою буквою. */
  roots?: () => string[]
  onEvent?: (event: string, details: Record<string, unknown>) => void
}

/** unchanged — флешка на місці, але в базі немає змін після попередньої копії: нічого не писали. */
export type TillClosedOutcome = 'not-configured' | 'no-flash' | 'done' | 'unchanged' | 'failed' | 'timeout'

/**
 * Свіжа копія — після кожного закриття каси (зміни чи вікна) і раз на добу, якщо касу не закривали.
 * Флешки немає — перевіряємо щохвилини: вставлена пізніше флешка дописується сама.
 */
export class ExternalBackupService {
  private timer: NodeJS.Timeout | null = null
  private running: Promise<FlashCopyResult> | null = null
  private failedAt = 0
  private topUpAt = 0
  private topUpTask: Promise<unknown> | null = null
  private abandoned = false
  /** Після abandon() незавершена копія обривається разом із програмою — це не збій, у журнал проблем не пишемо. */
  private readonly onError = (error: unknown) => { if (!this.abandoned) this.reportError(error) }
  constructor(private readonly dataRoot: string, private readonly database: BackupSource,
    private readonly reportError: (error: unknown) => void,
    /** Для тестів: замість окремого потоку. */
    private readonly excelExporter?: (input: { snapshot: string; output: string; stamp: string; capturedAt: string }) => Promise<unknown>,
    private readonly parts: FlashArchiveParts = {}) {}

  /** initialDelayMs — 25.11.2026: копія на флешку не в мить запуску каси. Коли копія вже чекає — раніше. */
  start(initialDelayMs = 0) {
    const delay = readExternalConfig(this.dataRoot).pending_since ? Math.min(initialDelayMs, 20_000) : initialDelayMs
    if (delay > 0) setTimeout(() => { void this.runIfDue() }, delay).unref?.()
    else void this.runIfDue()
    this.timer = setInterval(() => { void this.runIfDue() }, EXTERNAL_CHECK_MS)
    this.timer.unref?.()
  }

  async stop() { if (this.timer) clearInterval(this.timer); this.timer = null; await this.running?.catch(() => null) }

  /**
   * 04.12.2026 (власник: «часто виходжу й заходжу, щоразу чекати копію по 30 секунд — довго»): програма завершується,
   * а копію допише інший запуск (фон або наступне вікно). Копію, що вже йде, НЕ чекаємо: вона обривається, недописаний
   * файл прибере наступна спроба, а позначка «потрібна свіжа копія» лишається — тому нічого не губиться.
   */
  abandon() {
    this.abandoned = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  status(now = Date.now()): ExternalStatus & { running: boolean } {
    return { ...externalStatus(this.dataRoot, now, this.parts.roots), running: this.running !== null }
  }

  /** Касу закрили: потрібна свіжа копія. false — флешку для копій ще не вибрано. */
  markPending(now = new Date()): boolean {
    const config = readExternalConfig(this.dataRoot)
    if (!config.folder) return false
    if (!config.pending_since) writeExternalConfig(this.dataRoot, { ...config, pending_since: now.toISOString() })
    return true
  }

  /** Закрили зміну: свіжа копія за кілька секунд (вікно каси ще відкрите), а без флешки — щойно її вставлять. */
  requestFresh(delayMs = 5_000): boolean {
    if (!this.markPending()) return false
    this.failedAt = 0
    setTimeout(() => { void this.runIfDue() }, delayMs).unref?.()
    return true
  }

  runIfDue(now = Date.now()): Promise<FlashCopyResult | null> {
    if (this.running) return Promise.resolve(null)
    if (now - this.failedAt < EXTERNAL_RETRY_MS) return Promise.resolve(null)
    const folder = currentExternalFolder(this.dataRoot, this.parts.roots)
    if (!folder) return Promise.resolve(null)
    const config = readExternalConfig(this.dataRoot)
    const last = config.last_copy_at ? Date.parse(config.last_copy_at) : NaN
    if (!config.pending_since && Number.isFinite(last) && now - last < EXTERNAL_INTERVAL_MS) {
      this.topUpIfDue(folder, now)
      return Promise.resolve(null)
    }
    return this.runNow().catch(error => { this.onError(error); return null })
  }

  /** Копія бази свіжа — раз на годину дописуємо на флешку нові фото постачальників (і повертаємо на ПК відсутні). */
  private topUpIfDue(folder: string, now: number) {
    if (!this.parts.topUp || this.topUpTask || now - this.topUpAt < EXTERNAL_TOPUP_MS) return
    this.topUpAt = now
    const task = this.parts.topUp(copyDirectory(folder)).catch(error => { this.onError(error) })
    this.topUpTask = task
    void task.finally(() => { if (this.topUpTask === task) this.topUpTask = null })
  }

  /**
   * Вікно каси закривається. Є флешка — пишемо свіжу копію зараз (не довше capMs); немає — копія лишається в черзі
   * й запишеться, щойно флешку вставлять (у вікні каси чи у фоновому режимі). onStart — показати «пишу копію».
   */
  async tillClosed(capMs: number, onStart?: () => void): Promise<TillClosedOutcome> {
    if (!this.markPending()) return 'not-configured'
    if (!currentExternalFolder(this.dataRoot, this.parts.roots)) return 'no-flash'
    onStart?.()
    let timer: NodeJS.Timeout | null = null
    const cap = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), capMs) })
    const work = (async (): Promise<'done' | 'unchanged' | 'failed'> => {
      // Копія, що вже йде (щойно закрили зміну), — дочекатись і зробити свіжу: після неї могли ще продавати.
      await this.running?.catch(() => null)
      try { return (await this.runNow({ fresh: true, quick: true })).unchanged ? 'unchanged' : 'done' }
      catch (error) { this.onError(error); return 'failed' }
    })()
    try {
      const outcome = await Promise.race([work, cap])
      // Флешка зависла: завершення програми її не чекає. Недописаний файл прибере наступна спроба.
      if (outcome === 'timeout') this.running = null
      return outcome
    } finally { if (timer) clearTimeout(timer) }
  }

  /** Excel будується в окремому потоці, щоб каса не завмирала. */
  private excel(snapshot: string, output: string, createdAt: string): Promise<unknown> {
    const input = { snapshot, output, stamp: createdAt.replace(/[:T]/g, '-'), capturedAt: new Date().toISOString() }
    if (this.excelExporter) return this.excelExporter(input)
    return runExportWorker({ ...input, excelOnly: true }, 120_000, 'Перевищено час створення Excel', 'Створення Excel перервано')
  }

  /** «Відбиток даних» знімка; не порахувався — копія просто пишеться, як раніше (у журнал подій, не в помилки). */
  private async fingerprintOf(snapshot: string): Promise<string | null> {
    if (!this.parts.fingerprint) return null
    try { return await this.parts.fingerprint(snapshot) }
    catch (error) {
      this.parts.onEvent?.('flash-fingerprint-failed', { error: (error instanceof Error ? error.message : String(error)).slice(0, 200) })
      return null
    }
  }

  /**
   * fresh — не брати погодинну копію, а зробити нову; quick — касу закривають: лише швидкі частини архіву;
   * force — писати, навіть якщо в базі немає змін (кнопка «Записати копію зараз», вибір флешки).
   */
  runNow(options: { fresh?: boolean; quick?: boolean; force?: boolean } = {}): Promise<FlashCopyResult> {
    if (this.running) return this.running
    const task = (async (): Promise<FlashCopyResult> => {
      const startedAt = new Date().toISOString()
      const before = readExternalConfig(this.dataRoot)
      if (!before.folder) throw new Error('Папку для копій не вибрано')
      const folder = currentExternalFolder(this.dataRoot, this.parts.roots)
      if (!folder) throw new Error('Флешку або диск не підключено')
      try {
        // Береться перевірена копія, а не робоча база: каса може писати під час запису на флешку.
        // Після закриття каси — завжди нова; у добовому режимі годиться й погодинна, якщо їй менше двох годин.
        const recent = this.database.listBackups()[0]
        const source = !options.fresh && !before.pending_since && recent && Date.now() - Date.parse(recent.createdAt) < 2 * 60 * 60_000
          ? recent.filePath : await this.database.backupNow()
        const fingerprint = await this.fingerprintOf(source)
        // У базі нічого не змінилось, і та сама копія ціла на флешці — не переписуємо. Не довше доби: раз на добу
        // копія пишеться й перечитується в будь-якому разі (заодно перевіряється сама флешка).
        const age = before.last_copy_at ? Date.now() - Date.parse(before.last_copy_at) : NaN
        const same = !options.force && fingerprint !== null && before.current?.fingerprint === fingerprint
          && age >= 0 && age < EXTERNAL_INTERVAL_MS ? sameCopyOnFlash(folder, before.current) : null
        if (same) {
          const after = readExternalConfig(this.dataRoot)
          const pending = after.pending_since && after.pending_since > startedAt ? after.pending_since : null
          writeExternalConfig(this.dataRoot, { ...after, last_error: null, pending_since: pending })
          this.failedAt = 0
          this.parts.onEvent?.('flash-copy-unchanged', { file: same.fileName, quick: options.quick === true })
          return { ...same, unchanged: true }
        }
        removeStalePartials(folder)
        const copy = await writeExternalCopy(source, folder)
        // Попередні копії зникають лише тепер: нову записано, прочитано назад і звірено.
        const removed = pruneExternalCopies(folder, EXTERNAL_KEEP, undefined, copy.fileName)
        // Фото карток — окремою текою поруч. Не дописались — копія бази лишається, але «повною» не вважається:
        // наступного разу копія пишеться знову, навіть якщо база не змінилась.
        let complete = true
        try { await this.parts.cardPhotos?.(source, copyDirectory(folder)) }
        catch (error) { complete = false; this.onError(error) }
        // Поряд — Excel «Товари» і «Клієнти» (рішення власника 20.11.2026). Збій Excel не скасовує копію бази.
        try { await this.excel(source, copyDirectory(folder), copy.createdAt); pruneExcelFiles(copyDirectory(folder)) }
        catch (error) { this.onError(error) }
        // Прайси й фото постачальників — так само: їх збій не скасовує копію бази.
        // Фонова звірка фото вже йде: звичайна копія її дочекається, а закриття каси фото не чіпає (звірка допише).
        if (options.quick !== true) await this.topUpTask
        try { await this.parts.extras?.(copyDirectory(folder), { quick: options.quick === true, skipPhotos: this.topUpTask !== null }) }
        catch (error) { this.onError(error) }
        const after = readExternalConfig(this.dataRoot)
        // Якщо касу закрили ще раз, поки копія писалась, — черга лишається: наступна копія буде свіжішою.
        const pending = after.pending_since && after.pending_since > startedAt ? after.pending_since : null
        writeExternalConfig(this.dataRoot, { ...after, last_copy_at: new Date().toISOString(), last_error: null, pending_since: pending,
          current: complete && fingerprint !== null && copy.sha256 ? { file: copy.fileName, sha256: copy.sha256, bytes: copy.sizeBytes, fingerprint } : null })
        this.failedAt = 0
        this.parts.onEvent?.('flash-copy-done', { file: copy.fileName, bytes: copy.sizeBytes, removed: removed.length, quick: options.quick === true })
        return copy
      } catch (error) {
        // Програма вже завершується (abandon): обрив копії — не збій, «помилку» у налаштування не пишемо.
        if (this.abandoned) throw error
        const message = error instanceof Error ? error.message : String(error)
        this.failedAt = Date.now()
        writeExternalConfig(this.dataRoot, { ...readExternalConfig(this.dataRoot), last_error: message.slice(0, 300) })
        this.parts.onEvent?.('flash-copy-failed', { error: message.slice(0, 300) })
        throw error
      }
    })()
    this.running = task
    void task.finally(() => { if (this.running === task) this.running = null }).catch(() => {})
    return task
  }
}
