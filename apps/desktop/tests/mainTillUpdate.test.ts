import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAIN_TILL_FINISH_POWERSHELL } from '../src/updates/mainTillFinishHelper'
import { activeMainTillLock, finishMainTillUpdate, mainTillFailure, mainTillPaths, prepareMainTillSwap, readStagedMainTill, releaseMainTillLock, takeMainTillLock, validManifest, type MainTillManifest } from '../src/updates/mainTillUpdate'

// 28.11.2026 (власник: «программа обновляется только при перезапуске и окно загрузки»): нову версію готує скрипт,
// а ставить сама каса при наступному запуску — зі звіркою кожного файлу, відкатом і без торкання бази.
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const CURRENT = '20261127T153629-da182bf48054'
const NEXT = '20261128T201500-aaaaaaaaaaaa'

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'forsage-main-till-')); roots.push(root)
  const localAppData = path.join(root, 'Local')
  const p = mainTillPaths(localAppData)
  const files: Record<string, string> = {
    'Forsage.exe': 'MZ-new-app', [path.join('resources', 'app.asar')]: 'asar-new', [path.join('locales', 'uk s.pak')]: 'pak',
  }
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(p.stagedApp, file)), { recursive: true }); writeFileSync(path.join(p.stagedApp, file), content)
  }
  writeFileSync(p.stagedPortable, 'MZ-portable-new')
  mkdirSync(path.join(p.appDir, 'resources'), { recursive: true }); writeFileSync(path.join(p.appDir, 'Forsage.exe'), 'MZ-old-app')
  const portableDestination = path.join(root, 'Desktop', 'Forsage-0.1.0-portable.exe')
  mkdirSync(path.dirname(portableDestination), { recursive: true }); writeFileSync(portableDestination, 'MZ-portable-old')
  const manifest: MainTillManifest = { protocol: 1, releaseId: NEXT, files: Object.fromEntries(Object.entries(files).map(([f, c]) => [f, hash(c)])),
    portableSha256: hash('MZ-portable-new'), portableDestination, stagedAt: new Date().toISOString() }
  writeFileSync(p.manifest, JSON.stringify(manifest))
  return { root, localAppData, p, manifest, portableDestination, fromApp: path.join(p.appDir, 'Forsage.exe') }
}

describe('main till installs a prepared version at start', () => {
  it('only a newer version, only for the program running from the till folder, never twice after a failure', () => {
    const f = fixture()
    const read = (over: Partial<Parameters<typeof readStagedMainTill>[0]> = {}) =>
      readStagedMainTill({ localAppData: f.localAppData, execPath: f.fromApp, currentReleaseId: CURRENT, env: {}, ...over })
    expect(read()?.releaseId).toBe(NEXT)
    expect(read({ currentReleaseId: NEXT })).toBeNull()
    expect(read({ env: { PORTABLE_EXECUTABLE_FILE: f.portableDestination } })).toBeNull()
    expect(read({ execPath: path.join(f.root, 'Temp', 'Forsage.exe') })).toBeNull()
    writeFileSync(f.p.result, JSON.stringify({ protocol: 1, releaseId: NEXT, state: 'failed', message: 'Файл зайнятий s' }))
    expect(read()).toBeNull()
    expect(mainTillFailure(f.localAppData, CURRENT)).toContain('Файл зайнятий s')
  })

  it('rejects a manifest that escapes the folder or lacks the program', () => {
    const f = fixture()
    expect(validManifest(f.manifest)).not.toBeNull()
    expect(validManifest({ ...f.manifest, files: { ...f.manifest.files, [path.join('..', 'evil.dll')]: hash('x') } })).toBeNull()
    expect(validManifest({ ...f.manifest, files: { 'Forsage.exe': hash('x') } })).toBeNull()
    expect(validManifest({ ...f.manifest, portableDestination: 'relative.exe' })).toBeNull()
  })

  it('copies a verified version beside the working folder and leaves the working folder alone', async () => {
    const f = fixture()
    const steps: number[] = []
    await prepareMainTillSwap(f.manifest, f.localAppData, fraction => steps.push(fraction))
    expect(readFileSync(path.join(f.p.pending, 'resources', 'app.asar'), 'utf8')).toBe('asar-new')
    expect(JSON.parse(readFileSync(path.join(f.p.pending, 'forsage-portable.json'), 'utf8'))).toEqual({ portableExecutable: f.portableDestination })
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app')
    expect(steps.at(-1)).toBeGreaterThan(0.9)
  })

  it('a damaged prepared file stops the install before anything is copied', async () => {
    const f = fixture()
    writeFileSync(path.join(f.p.stagedApp, 'resources', 'app.asar'), 'asar-damaged')
    await expect(prepareMainTillSwap(f.manifest, f.localAppData)).rejects.toThrow(/пошкоджено/)
    expect(existsSync(f.p.pending)).toBe(false)
  })

  it('the new version puts its portable file in place with a rollback copy, then frees the prepared folder', async () => {
    const f = fixture()
    writeFileSync(f.p.result, JSON.stringify({ protocol: 1, releaseId: NEXT, state: 'installed', finishedAt: new Date().toISOString() }))
    expect(await finishMainTillUpdate({ localAppData: f.localAppData, currentReleaseId: CURRENT })).toBeNull()
    expect(await finishMainTillUpdate({ localAppData: f.localAppData, currentReleaseId: NEXT })).toBe('portable-installed')
    expect(readFileSync(f.portableDestination, 'utf8')).toBe('MZ-portable-new')
    expect(readFileSync(f.p.rollbackPortable, 'utf8')).toBe('MZ-portable-old')
    expect(existsSync(f.p.stagedApp)).toBe(false)
    expect(JSON.parse(readFileSync(f.p.result, 'utf8')).portable).toBe('installed')
    expect(await finishMainTillUpdate({ localAppData: f.localAppData, currentReleaseId: NEXT })).toBeNull()
  })

  it('a damaged prepared portable file never replaces the working one', async () => {
    const f = fixture()
    writeFileSync(f.p.result, JSON.stringify({ protocol: 1, releaseId: NEXT, state: 'installed', finishedAt: new Date().toISOString() }))
    writeFileSync(f.p.stagedPortable, 'MZ-broken')
    await expect(finishMainTillUpdate({ localAppData: f.localAppData, currentReleaseId: NEXT })).rejects.toThrow(/пошкоджено/)
    expect(readFileSync(f.portableDestination, 'utf8')).toBe('MZ-portable-old')
    expect(JSON.parse(readFileSync(f.p.result, 'utf8')).portable).toBe('failed')
    // Наступний запуск пробує знову (файл могли звільнити чи полагодити) — і цього разу ставить.
    writeFileSync(f.p.stagedPortable, 'MZ-portable-new')
    expect(await finishMainTillUpdate({ localAppData: f.localAppData, currentReleaseId: NEXT })).toBe('portable-installed')
    expect(readFileSync(f.portableDestination, 'utf8')).toBe('MZ-portable-new')
  })

  // 29.11.2026: одна установка за раз — другий запуск під час установки не починає другу.
  it('one install at a time: a live lock blocks a second one, an abandoned lock is taken over', async () => {
    const f = fixture()
    const lock = await takeMainTillLock(f.localAppData, NEXT, process.pid)
    expect(activeMainTillLock(f.localAppData)?.jobId).toBe(lock.jobId)
    await expect(takeMainTillLock(f.localAppData, NEXT, process.pid)).rejects.toThrow(/вже встановлюється/)
    // Власник зник (ПК вимкнули посеред установки) — замок нічий.
    expect(activeMainTillLock(f.localAppData, () => false)).toBeNull()
    // Живий лише помічник — замок діє.
    writeFileSync(f.p.lock, JSON.stringify({ ...lock, pid: 1, finisherPid: 4242 }))
    expect(activeMainTillLock(f.localAppData, pid => pid === 4242)?.jobId).toBe(lock.jobId)
    // Старший 10 хв — нічий, навіть якщо номер процесу зайняв хтось інший.
    expect(activeMainTillLock(f.localAppData, () => true, Date.now() + 11 * 60_000)).toBeNull()
    await releaseMainTillLock(f.localAppData, 'someone-else')
    expect(existsSync(f.p.lock)).toBe(true)
    await releaseMainTillLock(f.localAppData, lock.jobId)
    expect(existsSync(f.p.lock)).toBe(false)
  })

  it('the finisher script fits the helper environment variable and never kills processes', () => {
    // 30.11.2026: скрипт іде змінною середовища (helperLaunch.ts), а не командним рядком.
    expect(Buffer.from(MAIN_TILL_FINISH_POWERSHELL, 'utf8').toString('base64').length).toBeLessThan(30_000)
    expect(MAIN_TILL_FINISH_POWERSHELL).not.toMatch(/Stop-Process|taskkill|ExecutionPolicy|Invoke-Expression|Invoke-WebRequest/i)
  })
})

describe.skipIf(process.platform !== 'win32')('finisher on real PowerShell (synthetic folders, no relaunch)', () => {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const deadPid = () => { const child = spawnSync(process.execPath, ['-e', '0']); return child.pid ?? 1 }
  function run(f: ReturnType<typeof fixture>, options: { lockJobId?: string | null } = {}) {
    const jobId = 'job-1'
    // lockJobId: чий замок лежить на диску (за замовчуванням — цього помічника; null — замка немає).
    if (options.lockJobId !== null) writeFileSync(f.p.lock, JSON.stringify({ protocol: 1, jobId: options.lockJobId ?? jobId, releaseId: NEXT, pid: 1, startedAt: new Date().toISOString() }))
    const job = { protocol: 1, jobId, pid: deadPid(), appDir: f.p.appDir, pending: f.p.pending, previous: f.p.previousDir, result: f.p.result,
      lock: f.p.lock, openWindow: f.p.openWindow, releaseId: NEXT, relaunch: 'none', deadline: new Date(Date.now() + 60_000).toISOString() }
    execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(MAIN_TILL_FINISH_POWERSHELL, 'utf16le').toString('base64')], {
      env: { ...process.env, FORSAGE_MAIN_TILL_JOB: Buffer.from(JSON.stringify(job), 'utf8').toString('base64') }, windowsHide: true, timeout: 90_000,
    })
    return existsSync(f.p.result) ? JSON.parse(readFileSync(f.p.result, 'utf8').replace(/^\uFEFF/, '')) : null
  }
  it('swaps the folders and keeps the old one for rollback', async () => {
    const f = fixture()
    await prepareMainTillSwap(f.manifest, f.localAppData)
    expect(run(f)).toMatchObject({ releaseId: NEXT, state: 'installed' })
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-new-app')
    expect(readFileSync(path.join(f.p.previousDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app')
    expect(existsSync(f.p.pending)).toBe(false)
    expect(existsSync(f.p.lock)).toBe(false)
  }, 120_000)
  // 29.11.2026: \u0434\u0432\u0430 \u043F\u043E\u043C\u0456\u0447\u043D\u0438\u043A\u0438 \u043D\u0435 \u043C\u0456\u043D\u044F\u044E\u0442\u044C \u0442\u0435\u043A\u0438 \u043D\u0430\u0432\u043F\u0435\u0440\u0435\u0431\u0456\u0439 \u2014 \u0447\u0443\u0436\u0438\u0439 \u0447\u0438 \u0432\u0456\u0434\u0441\u0443\u0442\u043D\u0456\u0439 \u0437\u0430\u043C\u043E\u043A \u043E\u0437\u043D\u0430\u0447\u0430\u0454 \u00AB\u043D\u0435 \u0447\u0456\u043F\u0430\u0439\u00BB.
  it('a helper without its own lock touches nothing: no swap, no result', async () => {
    const f = fixture()
    await prepareMainTillSwap(f.manifest, f.localAppData)
    expect(run(f, { lockJobId: 'another-install' })).toBeNull()
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app')
    expect(existsSync(f.p.pending)).toBe(true)
    expect(JSON.parse(readFileSync(f.p.lock, 'utf8')).jobId).toBe('another-install')
    rmSync(f.p.lock)
    expect(run(f, { lockJobId: null })).toBeNull()
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app')
  }, 120_000)
  it('a window that asked to be opened after the install is noted and cleared by the helper', async () => {
    const f = fixture()
    await prepareMainTillSwap(f.manifest, f.localAppData)
    writeFileSync(f.p.openWindow, 'x')
    expect(run(f)).toMatchObject({ state: 'installed' })
    expect(existsSync(f.p.openWindow)).toBe(false)
  }, 120_000)
  it('without a prepared folder nothing moves and the reason is written', () => {
    const f = fixture()
    expect(run(f)).toMatchObject({ state: 'failed' })
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app')
  }, 120_000)
})
