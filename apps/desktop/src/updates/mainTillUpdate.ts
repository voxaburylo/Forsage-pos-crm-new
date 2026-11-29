import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MAIN_TILL_FINISH_POWERSHELL } from './mainTillFinishHelper'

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

/** Крок 3: помічник міняє теки після виходу цього процесу й відкриває програму знову. */
export async function launchMainTillFinisher(input: { localAppData: string; releaseId: string; parentPid: number; background: boolean; systemRoot: string | undefined }) {
  if (process.platform !== 'win32' || !input.systemRoot) throw Error('Встановлення доступне лише у Windows')
  const p = mainTillPaths(input.localAppData)
  const job = { protocol: 1, pid: input.parentPid, appDir: p.appDir, pending: p.pending, previous: p.previousDir,
    result: p.result, releaseId: input.releaseId, relaunch: input.background ? 'background' : 'window',
    deadline: new Date(Date.now() + 3 * 60_000).toISOString() }
  const command = Buffer.from(MAIN_TILL_FINISH_POWERSHELL, 'utf16le').toString('base64')
  if (command.length > 30_000) throw Error('Команда помічника задовга для Windows')
  const powershell = path.join(input.systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
    windowsHide: true, detached: true, stdio: 'ignore',
    env: { ...process.env, FORSAGE_MAIN_TILL_JOB: Buffer.from(JSON.stringify(job), 'utf8').toString('base64') },
  })
  await new Promise<void>((resolve, reject) => { child.once('error', reject); child.once('spawn', resolve) })
  child.unref()
}

/**
 * Крок 4, у новій версії після заміни: portable-EXE тієї самої збірки — на місце (з відкатом і звіркою SHA-256),
 * потім прибираємо підготовлену теку. Повертає, що зроблено; null — нічого робити.
 */
export async function finishMainTillUpdate(input: { localAppData: string; currentReleaseId: string | null | undefined }): Promise<'portable-installed' | null> {
  const p = mainTillPaths(input.localAppData)
  const result = readJson<MainTillResult>(p.result)
  const manifest = validManifest(readJson(p.manifest))
  if (!result || !manifest || result.state !== 'installed' || result.portable || result.releaseId !== input.currentReleaseId || manifest.releaseId !== result.releaseId) return null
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
