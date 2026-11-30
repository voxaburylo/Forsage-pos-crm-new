import { execFile } from 'node:child_process'
import path from 'node:path'
import { plainFs } from './plainFs'

// 30.11.2026: копія теки програми містить resources\app.asar — лише файлова система без asar (plainFs.ts).
const { existsSync, readFileSync, statSync } = plainFs()
const { cp, mkdir, readdir, rename, rm, stat, writeFile } = plainFs().promises

/**
 * 28.11.2026 (власник: «на втором ПК холодный пуск секунд 50 … я устал переносить все флешкой»).
 * ПК менеджера запускав portable-EXE, який при КОЖНОМУ запуску розпаковує ~90 МБ у тимчасову теку (і антивірус щоразу
 * перевіряє нові файли). Головна каса з 22.11 працює з постійної теки %LOCALAPPDATA%\Forsage\app — тепер і ПК менеджера:
 * запущений portable сам копіює вже розпаковану програму в цю теку (у фоні), а ярлик на робочому столі веде туди.
 * Portable-EXE лишається: його оновлює мережа з головного ПК (і флешка), а з нього тека оновлюється знову.
 */
export const PORTABLE_POINTER = 'forsage-portable.json'
export const MANAGER_SHORTCUT_NAME = 'ФОРСАЖ — ПК менеджера.lnk'

export interface ManagerFolderPointer {
  portableExecutable: string
  /** Збірка, скопійована в теку. Головна каса (install-app-folder.cjs) цих полів не пише — її тека ніколи не перезапускає portable. */
  releaseId?: string
  portableSize?: number
  portableMtimeMs?: number
}

export function managerFolderPaths(localAppData: string) {
  const root = path.join(localAppData, 'Forsage')
  return { appDir: path.join(root, 'app'), pending: path.join(root, 'app.pending'), previousDir: path.join(root, 'old-builds', 'app-before-update') }
}

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

function portableStamp(file: string) {
  const info = statSync(file)
  return { portableSize: info.size, portableMtimeMs: Math.trunc(info.mtimeMs) }
}

export function readFolderPointer(appDir: string): ManagerFolderPointer | null {
  try {
    const value = JSON.parse(readFileSync(path.join(appDir, PORTABLE_POINTER), 'utf8')) as Partial<ManagerFolderPointer>
    if (typeof value.portableExecutable !== 'string' || !path.isAbsolute(value.portableExecutable)) return null
    return {
      portableExecutable: value.portableExecutable,
      ...(typeof value.releaseId === 'string' ? { releaseId: value.releaseId } : {}),
      ...(Number.isFinite(value.portableSize) ? { portableSize: value.portableSize } : {}),
      ...(Number.isFinite(value.portableMtimeMs) ? { portableMtimeMs: value.portableMtimeMs } : {}),
    }
  } catch { return null }
}

/**
 * Запуск із постійної теки ПК менеджера, а portable-EXE тим часом замінили (оновлення з мережі встановилось при закритті
 * або власник поставив новий файл флешкою). Тоді один раз запускаємо portable — він оновить теку. Повертає шлях до нього.
 * Тека головної каси (без releaseId/розміру в покажчику) сюди не потрапляє ніколи.
 */
export function portableNewerThanFolder(input: { execPath: string; localAppData: string; env: NodeJS.ProcessEnv }): string | null {
  if (input.env.PORTABLE_EXECUTABLE_FILE) return null
  const { appDir } = managerFolderPaths(input.localAppData)
  if (!same(path.dirname(input.execPath), appDir)) return null
  const pointer = readFolderPointer(appDir)
  if (!pointer?.releaseId || pointer.portableSize === undefined || pointer.portableMtimeMs === undefined) return null
  if (!existsSync(pointer.portableExecutable)) return null
  const now = portableStamp(pointer.portableExecutable)
  return now.portableSize !== pointer.portableSize || now.portableMtimeMs !== pointer.portableMtimeMs ? pointer.portableExecutable : null
}

async function listing(root: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const walk = async (relative: string) => {
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      const rel = path.join(relative, entry.name)
      if (entry.isSymbolicLink()) throw Error('Посилання в теці програми не дозволені: ' + rel)
      if (entry.isDirectory()) await walk(rel)
      else if (entry.isFile() && rel !== PORTABLE_POINTER) out.set(rel.toLowerCase(), (await stat(path.join(root, rel))).size)
    }
  }
  await walk('')
  return out
}

function sameListing(a: Map<string, number>, b: Map<string, number>) {
  if (a.size !== b.size) return false
  for (const [file, size] of a) if (b.get(file) !== size) return false
  return true
}

export type ManagerFolderResult = { state: 'current' | 'installed'; appDir: string }

/**
 * Запущено portable-EXE на ПК менеджера: копіюємо розпаковану програму (теку, звідки працює цей процес) у постійну теку.
 * Копія — через app.pending з перевіркою переліку файлів; попередня тека стає old-builds\app-before-update (відкат).
 * Тека в цю мить не використовується: програма одна (замок одного екземпляра), і вона працює з тимчасової теки.
 */
export async function installManagerAppFolder(input: { extractedDir: string; portableExecutable: string; releaseId: string; localAppData: string }): Promise<ManagerFolderResult> {
  const { appDir, pending, previousDir } = managerFolderPaths(input.localAppData)
  const extractedDir = path.resolve(input.extractedDir)
  if (same(extractedDir, appDir)) return { state: 'current', appDir }
  for (const required of ['Forsage.exe', path.join('resources', 'app.asar')])
    if (!existsSync(path.join(extractedDir, required))) throw Error('Розпакована програма неповна: ' + required)
  if (!existsSync(input.portableExecutable)) throw Error('Не знайдено файл програми: ' + input.portableExecutable)
  const pointer: ManagerFolderPointer = { portableExecutable: path.resolve(input.portableExecutable), releaseId: input.releaseId, ...portableStamp(input.portableExecutable) }
  const current = readFolderPointer(appDir)
  if (current?.releaseId === input.releaseId && existsSync(path.join(appDir, 'Forsage.exe'))) {
    // Та сама збірка вже в теці (наприклад, той самий EXE перенесли в іншу теку) — лише оновлюємо покажчик.
    if (!same(current.portableExecutable, pointer.portableExecutable) || current.portableSize !== pointer.portableSize || current.portableMtimeMs !== pointer.portableMtimeMs)
      await writeFile(path.join(appDir, PORTABLE_POINTER), JSON.stringify(pointer))
    return { state: 'current', appDir }
  }
  // Незавершена копія з минулого разу — наша (власна назва в нашій теці), прибираємо й копіюємо заново.
  await rm(pending, { recursive: true, force: true })
  await cp(extractedDir, pending, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })
  try {
    if (!sameListing(await listing(extractedDir), await listing(pending))) throw Error('Копія програми не збіглася з оригіналом')
    await writeFile(path.join(pending, PORTABLE_POINTER), JSON.stringify(pointer))
  } catch (error) {
    await rm(pending, { recursive: true, force: true })
    throw error
  }
  await mkdir(path.dirname(previousDir), { recursive: true })
  const hadPrevious = existsSync(appDir)
  if (hadPrevious) {
    await rm(previousDir, { recursive: true, force: true })
    await rename(appDir, previousDir)
  }
  try {
    await rename(pending, appDir)
  } catch (error) {
    // Повертаємо попередню теку; нова лишається в app.pending і буде скопійована знову при наступному запуску.
    if (hadPrevious && !existsSync(appDir)) await rename(previousDir, appDir)
    throw error
  }
  return { state: 'installed', appDir }
}

/** Ярлики на робочому столі, що вели на portable-EXE, тепер ведуть у постійну теку; немає жодного — створюємо один. */
export const MANAGER_SHORTCUT_POWERSHELL = String.raw`
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath('Desktop')
$app = $env:FORSAGE_APP; $portable = $env:FORSAGE_PORTABLE; $dir = [IO.Path]::GetDirectoryName($app)
$changed = 0; $present = $false
foreach ($file in @(Get-ChildItem -LiteralPath $desktop -Filter '*.lnk' -File -ErrorAction SilentlyContinue)) {
  $link = $shell.CreateShortcut($file.FullName)
  if ([string]::Equals($link.TargetPath, $app, [StringComparison]::OrdinalIgnoreCase)) { $present = $true; continue }
  if ([string]::Equals($link.TargetPath, $portable, [StringComparison]::OrdinalIgnoreCase)) {
    $link.TargetPath = $app; $link.WorkingDirectory = $dir; $link.IconLocation = $app + ',0'; $link.Save()
    $changed++; $present = $true
  }
}
if (-not $present) {
  $link = $shell.CreateShortcut((Join-Path $desktop $env:FORSAGE_NAME))
  $link.TargetPath = $app; $link.WorkingDirectory = $dir; $link.IconLocation = $app + ',0'; $link.Save()
  $changed++
}
Write-Output $changed
`

/** Скільки ярликів змінено чи створено. Без Windows — нічого не робить. */
export function ensureManagerShortcut(input: { appExe: string; portableExecutable: string; systemRoot?: string }): Promise<number> {
  if (process.platform !== 'win32' || !input.systemRoot) return Promise.resolve(0)
  const powershell = path.join(input.systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve, reject) => {
    execFile(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', MANAGER_SHORTCUT_POWERSHELL], {
      windowsHide: true, timeout: 30_000,
      env: { ...process.env, FORSAGE_APP: input.appExe, FORSAGE_PORTABLE: input.portableExecutable, FORSAGE_NAME: MANAGER_SHORTCUT_NAME },
    }, (error, stdout) => error ? reject(error) : resolve(Number.parseInt(String(stdout).trim(), 10) || 0))
  })
}
