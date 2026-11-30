import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { MAIN_TILL_FINISH_POWERSHELL } from './mainTillFinishHelper'
import { plainFs } from './plainFs'
import { launchSurvivingPowerShell } from './helperLaunch'

// 30.11.2026: лише файлова система без asar (plainFs.ts) — звичайний fs у Electron не може прочитати файл app.asar,
// через це перше оновлення при перезапуску не встановилось.
const { createReadStream, existsSync, readFileSync } = plainFs()
const { copyFile, mkdir, readdir, rename, rm, stat, writeFile } = plainFs().promises

/**
 * 28.11.2026 (власник: «программа обновляется только при перезапуске и окно загрузки» — відповідь на питання 27.11
 * «автооновлення каси при перезапуску з полосою завантаження»).
 *
 * Раніше нову збірку ставив скрипт install-main-till.cjs, і лише коли власник закрив касу («закрыл»).
 * Тепер скрипт stage-main-till.cjs лише ГОТУЄ версію (репетиція на копії бази, перевірені файли в
 * %LOCALAPPDATA%\Forsage\updates\main-till) — каса при цьому працює. Встановлення — при наступному запуску:
 *  1) запуск бачить підготовлену новішу версію → вікно «Оновлення програми…» з полосою (фон — без вікна);
 *  2) звіряє кожен файл за SHA-256 і копіює в app.pending (робоча тека не чіпається);
 *  3) виходить; помічник (mainTillFinishHelper) чекає, поки жоден процес не працює з теки app, міняє теки місцями
 *     (стара → old-builds\app-before-update, відкат) і запускає програму знову (фон — завданням Windows);
 *  4) нова версія при першому запуску ставить новий portable-EXE (з його копією-відкатом, звірка SHA-256) — з нього
 *     оновлюється ПК менеджера.
 * Не вдалося на будь-якому кроці — каса працює на старій версії, причина в result.json і журналі проблем; повторно сама
 * не пробує (щоб не зациклитись). База даних не чіпається взагалі.
 */
const RELEASE_ID = /^\d{8}T\d{6}-[a-f0-9]{12}$/
const SHA256 = /^[a-f0-9]{64}$/

export interface MainTillManifest {
  protocol: 1
  releaseId: string
  /** Відносний шлях → SHA-256 кожного файлу теки програми. */
  files: Record<string, string>
  portableSha256: string
  /** Куди ставити portable-EXE (з нього оновлюється ПК менеджера і він — відкат). */
  portableDestination: string
  stagedAt: string
}
export interface MainTillResult { protocol: 1; releaseId: string; state: 'installed' | 'failed'; message?: string; portable?: 'installed' | 'failed'; finishedAt: string }

export function mainTillPaths(localAppData: string) {
  const root = path.join(localAppData, 'Forsage')
  const stage = path.join(root, 'updates', 'main-till')
  return {
    root, stage, manifest: path.join(stage, 'manifest.json'), stagedApp: path.join(stage, 'app'),
    stagedPortable: path.join(stage, 'Forsage-portable.exe'), result: path.join(stage, 'result.json'),
    // 29.11.2026: замок однієї установки й прохання «після установки відкрий вікно» (див. activeMainTillLock).
    lock: path.join(stage, 'apply.lock'), openWindow: path.join(stage, 'open-window.request'),
    // 30.11.2026: слід «помічника запущено» — щоб невдала установка не повторювалась при кожному запуску.
    dispatched: path.join(stage, 'dispatched.json'),
    // Позначка «ця каса вміє ставити оновлення при перезапуску» — поза текою stage (її очищає stage-main-till.cjs).
    ready: path.join(root, 'updates', 'main-till-ready.json'),
    appDir: path.join(root, 'app'), pending: path.join(root, 'app.pending'),
    previousDir: path.join(root, 'old-builds', 'app-before-update'),
    rollbackPortable: path.join(root, 'old-builds', 'Forsage-before-update.exe'),
  }
}

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null }
}

export function validManifest(value: unknown): MainTillManifest | null {
  const m = value as Partial<MainTillManifest> | null
  if (!m || m.protocol !== 1 || typeof m.releaseId !== 'string' || !RELEASE_ID.test(m.releaseId)) return null
  if (typeof m.portableSha256 !== 'string' || !SHA256.test(m.portableSha256)) return null
  if (typeof m.portableDestination !== 'string' || !path.isAbsolute(m.portableDestination) || !/\.exe$/i.test(m.portableDestination)) return null
  if (!m.files || typeof m.files !== 'object') return null
  const entries = Object.entries(m.files)
  if (!entries.length || entries.length > 5000) return null
  for (const [file, hash] of entries) {
    if (typeof hash !== 'string' || !SHA256.test(hash) || path.isAbsolute(file) || file.split(/[\\/]/).some(part => !part || part === '..' || part === '.')) return null
  }
  if (!m.files['Forsage.exe'] || !m.files[path.join('resources', 'app.asar')]) return null
  return m as MainTillManifest
}

/**
 * Чи є підготовлена новіша версія для ЦІЄЇ програми (запущеної з постійної теки головної каси).
 * Ту саму збірку, що вже не вдалося поставити, повторно не пробуємо.
 */
export function readStagedMainTill(input: { localAppData: string; execPath: string; currentReleaseId: string | null | undefined; env: NodeJS.ProcessEnv }): MainTillManifest | null {
  if (input.env.PORTABLE_EXECUTABLE_FILE || !input.currentReleaseId || !RELEASE_ID.test(input.currentReleaseId)) return null
  const p = mainTillPaths(input.localAppData)
  if (!same(path.dirname(input.execPath), p.appDir) || !existsSync(p.manifest)) return null
  const manifest = validManifest(readJson(p.manifest))
  if (!manifest || manifest.releaseId.slice(0, 15) <= input.currentReleaseId.slice(0, 15)) return null
  const result = readJson<MainTillResult>(p.result)
  if (result?.releaseId === manifest.releaseId) return null
  return manifest
}

async function fileHash(file: string) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) digest.update(chunk)
  return digest.digest('hex')
}

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (relative: string) => {
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      const rel = path.join(relative, entry.name)
      if (entry.isSymbolicLink()) throw Error('Посилання в теці оновлення не дозволені: ' + rel)
      if (entry.isDirectory()) await walk(rel)
      else if (entry.isFile()) out.push(rel)
    }
  }
  await walk('')
  return out
}

export type Progress = (fraction: number, text: string) => void

/** Кроки 2: звірка й копія в app.pending. Робоча тека й база не змінюються. */
export async function prepareMainTillSwap(manifest: MainTillManifest, localAppData: string, progress: Progress = () => undefined): Promise<void> {
  const p = mainTillPaths(localAppData)
  const files = Object.entries(manifest.files)
  const staged = new Set((await listFiles(p.stagedApp)).map(file => file.toLowerCase()))
  if (staged.size !== files.length || files.some(([file]) => !staged.has(path.normalize(file).toLowerCase()))) throw Error('Підготовлена тека не збігається з переліком файлів')
  let done = 0
  for (const [file, hash] of files) {
    if (await fileHash(path.join(p.stagedApp, file)) !== hash) throw Error('Файл оновлення пошкоджено: ' + file)
    progress(0.05 + 0.45 * (++done / files.length), 'Перевіряю файли нової версії…')
  }
  await rm(p.pending, { recursive: true, force: true })
  done = 0
  for (const [file] of files) {
    const target = path.join(p.pending, file)
    await mkdir(path.dirname(target), { recursive: true })
    await copyFile(path.join(p.stagedApp, file), target)
    progress(0.5 + 0.4 * (++done / files.length), 'Копіюю нову версію…')
  }
  done = 0
  for (const [file, hash] of files) {
    const copied = path.join(p.pending, file)
    if ((await stat(copied)).size !== (await stat(path.join(p.stagedApp, file))).size) throw Error('Копія файлу неповна: ' + file)
    if (++done % 25 === 0 || file === 'Forsage.exe' || file.endsWith('app.asar')) {
      if (await fileHash(copied) !== hash) throw Error('Копія файлу не збіглася: ' + file)
    }
    progress(0.9 + 0.08 * (done / files.length), 'Перевіряю копію…')
  }
  await writeFile(path.join(p.pending, 'forsage-portable.json'), JSON.stringify({ portableExecutable: manifest.portableDestination }))
}

export async function writeMainTillResult(localAppData: string, result: Omit<MainTillResult, 'protocol' | 'finishedAt'>) {
  const p = mainTillPaths(localAppData)
  await mkdir(p.stage, { recursive: true })
  await writeFile(p.result, JSON.stringify({ protocol: 1, ...result, finishedAt: new Date().toISOString() }))
}

/**
 * 29.11.2026 (самоперевірка): одна установка за раз. Без замка другий запуск програми під час установки (нетерплячий
 * подвійний клік, або вікно й фон одночасно після ввімкнення ПК) починав другу установку: два помічники міняли теки
 * навперебій — аж до стану «теки програми немає». Тепер:
 *  - установку починає лише той, хто створив замок (apply.lock, виключне створення);
 *  - хто бачить чужий живий замок — нічого не ставить і одразу виходить (щоб не тримати теку app), а вікно лишає
 *    прохання «після установки відкрий вікно»;
 *  - помічник міняє теки, лише якщо замок — його (jobId), і сам прибирає замок;
 *  - замок без живого власника (ПК вимкнули посеред установки) чи старший 10 хв — нічий, його можна забрати.
 */
export interface MainTillLock { protocol: 1; jobId: string; releaseId: string; pid: number; finisherPid?: number; startedAt: string }
const LOCK_MAX_MS = 10 * 60_000

function pidAlive(pid: number | undefined): boolean {
  if (!Number.isSafeInteger(pid) || Number(pid) < 1) return false
  try { process.kill(Number(pid), 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Чужа установка, що ще триває; null — нікого немає (або замок покинутий). */
export function activeMainTillLock(localAppData: string, alive: (pid: number | undefined) => boolean = pidAlive, now = Date.now()): MainTillLock | null {
  const lock = readJson<MainTillLock>(mainTillPaths(localAppData).lock)
  if (!lock || lock.protocol !== 1 || typeof lock.jobId !== 'string') return null
  const started = Date.parse(String(lock.startedAt))
  if (!Number.isFinite(started) || now - started > LOCK_MAX_MS || now < started - 60_000) return null
  return alive(lock.pid) || alive(lock.finisherPid) ? lock : null
}

/** Забрати замок (покинутий прибираємо). Кидає помилку, якщо його саме зараз узяв інший процес. */
export async function takeMainTillLock(localAppData: string, releaseId: string, pid: number): Promise<MainTillLock> {
  const p = mainTillPaths(localAppData)
  if (activeMainTillLock(localAppData)) throw Error('Оновлення вже встановлюється')
  await rm(p.lock, { force: true })
  const lock: MainTillLock = { protocol: 1, jobId: randomUUID(), releaseId, pid, startedAt: new Date().toISOString() }
  await writeFile(p.lock, JSON.stringify(lock), { flag: 'wx' })
  return lock
}

export async function releaseMainTillLock(localAppData: string, jobId: string): Promise<void> {
  const p = mainTillPaths(localAppData)
  if (readJson<MainTillLock>(p.lock)?.jobId === jobId) await rm(p.lock, { force: true })
}

/** Вікно, яке застало чужу установку: після неї програму треба відкрити вікном (а не лише фоном). */
export async function requestWindowAfterUpdate(localAppData: string): Promise<void> {
  await writeFile(mainTillPaths(localAppData).openWindow, new Date().toISOString())
}

/**
 * 30.11.2026: версія способу оновлення при перезапуску. 2 — помічник запускається через helperLaunch.ts, фон версію не
 * ставить, покинута установка не блокує запуск. Збірки до цього (протокол 1) після підготовленого оновлення НЕ
 * запускались узагалі, тому stage-main-till.cjs готує версію лише касі, яка при останньому запуску записала позначку
 * з протоколом 2 і тим самим випуском, що зараз працює. Старішим збіркам — лише install-main-till.cjs.
 */
export const MAIN_TILL_SELF_UPDATE_PROTOCOL = 2
export async function writeMainTillReady(localAppData: string, releaseId: string): Promise<void> {
  const p = mainTillPaths(localAppData)
  await mkdir(path.dirname(p.ready), { recursive: true })
  await writeFile(p.ready, JSON.stringify({ protocol: MAIN_TILL_SELF_UPDATE_PROTOCOL, releaseId, at: new Date().toISOString() }))
}

/** Крок 3: помічник міняє теки після виходу цього процесу й відкриває програму знову. */
export async function launchMainTillFinisher(input: { localAppData: string; lock: MainTillLock; parentPid: number; background: boolean; systemRoot: string | undefined
  /** Лише для репетицій і перевірок: після заміни тек нічого не запускати. */
  relaunch?: 'none' }) {
  if (process.platform !== 'win32' || !input.systemRoot) throw Error('Встановлення доступне лише у Windows')
  const p = mainTillPaths(input.localAppData)
  const job = { protocol: 1, jobId: input.lock.jobId, pid: input.parentPid, appDir: p.appDir, pending: p.pending, previous: p.previousDir,
    result: p.result, lock: p.lock, openWindow: p.openWindow, releaseId: input.lock.releaseId, relaunch: input.relaunch ?? (input.background ? 'background' : 'window'),
    deadline: new Date(Date.now() + 3 * 60_000).toISOString() }
  // Позначка «помічника запущено»: якщо наступний запуск каси побачить її без результату й без живого помічника —
  // установка не вдалась, і каса має відкритись на старій версії, а не пробувати знову (mainTillStartup.ts).
  await writeFile(p.dispatched, JSON.stringify({ protocol: 1, releaseId: input.lock.releaseId, jobId: input.lock.jobId, at: new Date().toISOString() }))
  // 30.11.2026: запуск через helperLaunch.ts. Раніше — spawn(powershell, { detached: true }): такий PowerShell виходить,
  // нічого не виконавши, і каса після підготовленого оновлення не запускалась узагалі.
  // Свій номер процесу помічник дописує в замок сам (mainTillFinishHelper.ts).
  await launchSurvivingPowerShell({ systemRoot: input.systemRoot, script: MAIN_TILL_FINISH_POWERSHELL,
    env: { ...process.env, FORSAGE_MAIN_TILL_JOB: Buffer.from(JSON.stringify(job), 'utf8').toString('base64') } })
}

/**
 * Попередня спроба поставити цю версію запустила помічника, але результату немає, і помічник уже не працює:
 * установка не відбулась. true — більше не пробувати (каса відкривається на поточній версії).
 */
export function mainTillDispatchUnfinished(localAppData: string, releaseId: string, alive: (pid: number | undefined) => boolean = pidAlive): boolean {
  const p = mainTillPaths(localAppData)
  const mark = readJson<{ releaseId?: string }>(p.dispatched)
  if (!mark || mark.releaseId !== releaseId) return false
  if (readJson<MainTillResult>(p.result)?.releaseId === releaseId) return false
  return activeMainTillLock(localAppData, alive) === null
}

/**
 * Крок 4, у новій версії після заміни: portable-EXE тієї самої збірки — на місце (з відкатом і звіркою SHA-256),
 * потім прибираємо підготовлену теку. Повертає, що зроблено; null — нічого робити.
 */
export async function finishMainTillUpdate(input: { localAppData: string; currentReleaseId: string | null | undefined }): Promise<'portable-installed' | null> {
  const p = mainTillPaths(input.localAppData)
  const result = readJson<MainTillResult>(p.result)
  const manifest = validManifest(readJson(p.manifest))
  // Невдалу заміну portable-EXE пробуємо знову при кожному запуску (файл міг бути тимчасово зайнятий) — це безпечно.
  if (!result || !manifest || result.state !== 'installed' || result.portable === 'installed' || result.releaseId !== input.currentReleaseId || manifest.releaseId !== result.releaseId) return null
  const destination = manifest.portableDestination
  try {
    if (await fileHash(p.stagedPortable) !== manifest.portableSha256) throw Error('Підготовлений portable-EXE пошкоджено')
    await mkdir(path.dirname(p.rollbackPortable), { recursive: true })
    if (existsSync(destination)) {
      const current = await fileHash(destination)
      if (current !== manifest.portableSha256) {
        await copyFile(destination, p.rollbackPortable + '.partial')
        if (await fileHash(p.rollbackPortable + '.partial') !== current) throw Error('Копія відкату не збіглася')
        await rename(p.rollbackPortable + '.partial', p.rollbackPortable)
      }
    }
    await copyFile(p.stagedPortable, destination + '.forsage-new')
    if (await fileHash(destination + '.forsage-new') !== manifest.portableSha256) throw Error('Новий portable-EXE скопійовано з помилкою')
    await rename(destination + '.forsage-new', destination)
    if (await fileHash(destination) !== manifest.portableSha256) throw Error('Після заміни portable-EXE не збігся')
    await writeFile(p.result, JSON.stringify({ ...result, portable: 'installed' }))
  } catch (error) {
    await writeFile(p.result, JSON.stringify({ ...result, portable: 'failed', message: error instanceof Error ? error.message : String(error) }))
    throw error
  }
  // Місце на диску: підготовлену теку більше не потрібно (відкат — old-builds).
  await rm(p.stagedApp, { recursive: true, force: true })
  await rm(p.stagedPortable, { force: true })
  return 'portable-installed'
}

/** Підготовлену версію не вдалося поставити — повідомлення для журналу проблем (каса працює на старій). */
export function mainTillFailure(localAppData: string, currentReleaseId: string | null | undefined): string | null {
  const result = readJson<MainTillResult>(mainTillPaths(localAppData).result)
  if (!result || result.state !== 'failed' || result.releaseId === currentReleaseId) return null
  return `Нову версію ${result.releaseId} не встановлено: ${result.message || 'невідома причина'}. Каса працює на попередній версії.`
}
