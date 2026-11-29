import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { installManagerAppFolder, managerFolderPaths, MANAGER_SHORTCUT_POWERSHELL, portableNewerThanFolder, PORTABLE_POINTER, readFolderPointer } from '../src/updates/managerAppFolder'
import { ManagerUpdateClient } from '../src/updates/managerUpdateClient'

// 28.11.2026 (власник: «на втором ПК холодный пуск секунд 50 … я устал переносить все флешкой»):
// ПК менеджера копіює розпаковану програму в постійну теку й далі стартує з неї; оновлений portable-EXE оновлює теку.
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

const RELEASE = '20261128T101500-aaaaaaaaaaaa'
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'forsage-folder-')); roots.push(root)
  const localAppData = path.join(root, 'LocalAppData'); mkdirSync(localAppData)
  // Тимчасова тека, куди portable-EXE розпакував програму (назва з літерою «s» — перевірка шляхів без зворотних слешів у даних).
  const extracted = path.join(root, 'Temp', 'forsage-unpacked-s'); mkdirSync(path.join(extracted, 'resources'), { recursive: true })
  writeFileSync(path.join(extracted, 'Forsage.exe'), 'MZ-app-v1')
  writeFileSync(path.join(extracted, 'resources', 'app.asar'), 'asar-v1')
  writeFileSync(path.join(extracted, 'resources', 'notes s.txt'), 'pages')
  const managerDir = path.join(root, 'Desktop', 'Forsage-Manager'); mkdirSync(managerDir, { recursive: true })
  const portable = path.join(managerDir, 'Forsage.exe'); writeFileSync(portable, 'MZ-portable-v1')
  return { root, localAppData, extracted, portable, ...managerFolderPaths(localAppData) }
}

describe('manager PC fast start from a permanent folder', () => {
  it('copies the unpacked program into the folder with a pointer to the portable file, then reports it current', async () => {
    const f = fixture()
    expect(await installManagerAppFolder({ extractedDir: f.extracted, portableExecutable: f.portable, releaseId: RELEASE, localAppData: f.localAppData }))
      .toEqual({ state: 'installed', appDir: f.appDir })
    expect(readFileSync(path.join(f.appDir, 'resources', 'notes s.txt'), 'utf8')).toBe('pages')
    expect(readFolderPointer(f.appDir)).toMatchObject({ portableExecutable: f.portable, releaseId: RELEASE, portableSize: 'MZ-portable-v1'.length })
    expect(existsSync(f.pending)).toBe(false)
    expect((await installManagerAppFolder({ extractedDir: f.extracted, portableExecutable: f.portable, releaseId: RELEASE, localAppData: f.localAppData })).state).toBe('current')
  })

  it('a new release replaces the folder and keeps the previous one for rollback; a stale pending copy is redone', async () => {
    const f = fixture()
    await installManagerAppFolder({ extractedDir: f.extracted, portableExecutable: f.portable, releaseId: RELEASE, localAppData: f.localAppData })
    mkdirSync(f.pending); writeFileSync(path.join(f.pending, 'junk.txt'), 'left from a power cut')
    writeFileSync(path.join(f.extracted, 'resources', 'app.asar'), 'asar-v2-longer')
    const next = '20261129T090000-bbbbbbbbbbbb'
    expect((await installManagerAppFolder({ extractedDir: f.extracted, portableExecutable: f.portable, releaseId: next, localAppData: f.localAppData })).state).toBe('installed')
    expect(readFileSync(path.join(f.appDir, 'resources', 'app.asar'), 'utf8')).toBe('asar-v2-longer')
    expect(existsSync(path.join(f.appDir, 'junk.txt'))).toBe(false)
    expect(readFileSync(path.join(f.previousDir, 'resources', 'app.asar'), 'utf8')).toBe('asar-v1')
    expect(readFolderPointer(f.appDir)?.releaseId).toBe(next)
  })

  it('refuses an incomplete unpacked program and leaves no folder behind', async () => {
    const f = fixture()
    rmSync(path.join(f.extracted, 'resources', 'app.asar'))
    await expect(installManagerAppFolder({ extractedDir: f.extracted, portableExecutable: f.portable, releaseId: RELEASE, localAppData: f.localAppData })).rejects.toThrow(/неповна/)
    expect(existsSync(f.appDir)).toBe(false)
  })

  it('the folder program opens the portable file once after it was replaced (network update or flash drive)', async () => {
    const f = fixture()
    await installManagerAppFolder({ extractedDir: f.extracted, portableExecutable: f.portable, releaseId: RELEASE, localAppData: f.localAppData })
    const fromFolder = { execPath: path.join(f.appDir, 'Forsage.exe'), localAppData: f.localAppData, env: {} }
    expect(portableNewerThanFolder(fromFolder)).toBeNull()
    writeFileSync(f.portable, 'MZ-portable-v2-new'); utimesSync(f.portable, new Date(), new Date(Date.now() + 60_000))
    expect(portableNewerThanFolder(fromFolder)).toBe(f.portable)
    // Сам portable ніколи не перезапускає себе, і програма не з цієї теки — теж ні.
    expect(portableNewerThanFolder({ ...fromFolder, env: { PORTABLE_EXECUTABLE_FILE: f.portable } })).toBeNull()
    expect(portableNewerThanFolder({ ...fromFolder, execPath: path.join(f.extracted, 'Forsage.exe') })).toBeNull()
    rmSync(f.portable)
    expect(portableNewerThanFolder(fromFolder)).toBeNull()
  })

  it('never redirects the main PC: its folder pointer (install-app-folder.cjs) has no release or file stamp', () => {
    const f = fixture()
    mkdirSync(f.appDir, { recursive: true })
    writeFileSync(path.join(f.appDir, PORTABLE_POINTER), JSON.stringify({ portableExecutable: f.portable }))
    writeFileSync(f.portable, 'MZ-other-size-now')
    expect(portableNewerThanFolder({ execPath: path.join(f.appDir, 'Forsage.exe'), localAppData: f.localAppData, env: {} })).toBeNull()
  })

  it('the shortcut script only retargets links that pointed to the portable file and creates one when none exists', () => {
    expect(MANAGER_SHORTCUT_POWERSHELL).toContain('$link.TargetPath, $portable')
    expect(MANAGER_SHORTCUT_POWERSHELL).toContain('if (-not $present)')
    expect(MANAGER_SHORTCUT_POWERSHELL).not.toMatch(/Remove-Item|Delete\(/)
  })
})

// 28.11.2026 (власник: «окно загрузки»): portable-EXE показує картинку, поки розпаковує програму (~50 с на ПК менеджера).
it('the portable build shows a loading picture while it unpacks', () => {
  const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'))
  expect(pkg.build.portable.splashImage).toBe('build/splash.bmp')
  const bmp = readFileSync(path.join(__dirname, '..', 'build', 'splash.bmp'))
  expect(bmp.subarray(0, 2).toString('ascii')).toBe('BM')
})

describe('manager update client', () => {
  const deps = (env: NodeJS.ProcessEnv, execPath: string) => ({ packaged: true, releaseId: RELEASE, env, execPath,
    isClient: () => true, busy: () => false, session: () => null, network: () => null, record: () => undefined })

  it('works from the permanent folder: the portable file comes from the pointer, and the screen says fast start', async () => {
    const f = fixture()
    await installManagerAppFolder({ extractedDir: f.extracted, portableExecutable: f.portable, releaseId: RELEASE, localAppData: f.localAppData })
    const client = new ManagerUpdateClient(deps({ LOCALAPPDATA: f.localAppData }, path.join(f.appDir, 'Forsage.exe')))
    expect(client.portableExecutable()).toBe(f.portable)
    expect(client.report()).toMatchObject({ portable: true, executable: f.portable, fastStart: true, staged: null })
  })

  it('«Update now» needs a downloaded version; without one nothing closes', () => {
    const f = fixture()
    const client = new ManagerUpdateClient(deps({ LOCALAPPDATA: f.localAppData, PORTABLE_EXECUTABLE_FILE: f.portable }, path.join(f.extracted, 'Forsage.exe')))
    expect(() => client.requestRelaunch()).toThrow(/ще не завантажено/)
    expect(client.report()).toMatchObject({ portable: true, fastStart: false })
  })

  it('copies itself into the folder only on the manager PC', async () => {
    const f = fixture()
    const env = { LOCALAPPDATA: f.localAppData, PORTABLE_EXECUTABLE_FILE: f.portable }
    const mainPc = new ManagerUpdateClient({ ...deps(env, path.join(f.extracted, 'Forsage.exe')), isClient: () => false })
    expect(await mainPc.syncFolder()).toBeNull()
    expect(existsSync(f.appDir)).toBe(false)
    const manager = new ManagerUpdateClient(deps(env, path.join(f.extracted, 'Forsage.exe')))
    expect((await manager.syncFolder())?.state).toBe('installed')
    expect(existsSync(path.join(f.appDir, 'Forsage.exe'))).toBe(true)
  })

  // 29.11.2026: теку міг тримати щойно клацнутий ярлик — копію пробуємо ще, а не чекаємо наступного запуску Forsage.exe.
  it('retries the folder copy after a failure and stops after a success', async () => {
    const f = fixture()
    const client = new ManagerUpdateClient(deps({ LOCALAPPDATA: f.localAppData, PORTABLE_EXECUTABLE_FILE: f.portable }, path.join(f.extracted, 'Forsage.exe')))
    const outcomes: Array<'failed' | 'installed'> = ['failed', 'installed', 'failed']
    let calls = 0
    client.syncFolder = async () => ({ state: outcomes[calls++] ?? 'failed' })
    client.scheduleFolderSync([1, 1, 1])
    await new Promise(resolve => setTimeout(resolve, 120))
    expect(calls).toBe(2)
  })
})
