import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAIN_TILL_FINISH_POWERSHELL } from '../src/updates/mainTillFinishHelper'
import { finishMainTillUpdate, mainTillFailure, mainTillPaths, prepareMainTillSwap, readStagedMainTill, validManifest, type MainTillManifest } from '../src/updates/mainTillUpdate'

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
  })

  it('the finisher script fits the Windows command line and never kills processes', () => {
    expect(Buffer.from(MAIN_TILL_FINISH_POWERSHELL, 'utf16le').toString('base64').length).toBeLessThan(30_000)
    expect(MAIN_TILL_FINISH_POWERSHELL).not.toMatch(/Stop-Process|taskkill|ExecutionPolicy|Invoke-Expression|Invoke-WebRequest/i)
  })
})

describe.skipIf(process.platform !== 'win32')('finisher on real PowerShell (synthetic folders, no relaunch)', () => {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const deadPid = () => { const child = spawnSync(process.execPath, ['-e', '0']); return child.pid ?? 1 }
  function run(f: ReturnType<typeof fixture>) {
    const job = { protocol: 1, pid: deadPid(), appDir: f.p.appDir, pending: f.p.pending, previous: f.p.previousDir, result: f.p.result,
      releaseId: NEXT, relaunch: 'none', deadline: new Date(Date.now() + 60_000).toISOString() }
    execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(MAIN_TILL_FINISH_POWERSHELL, 'utf16le').toString('base64')], {
      env: { ...process.env, FORSAGE_MAIN_TILL_JOB: Buffer.from(JSON.stringify(job), 'utf8').toString('base64') }, windowsHide: true, timeout: 90_000,
    })
    return JSON.parse(readFileSync(f.p.result, 'utf8').replace(/^\uFEFF/, ''))
  }
  it('swaps the folders and keeps the old one for rollback', async () => {
    const f = fixture()
    await prepareMainTillSwap(f.manifest, f.localAppData)
    expect(run(f)).toMatchObject({ releaseId: NEXT, state: 'installed' })
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-new-app')
    expect(readFileSync(path.join(f.p.previousDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app')
    expect(existsSync(f.p.pending)).toBe(false)
  }, 120_000)
  it('without a prepared folder nothing moves and the reason is written', () => {
    const f = fixture()
    expect(run(f)).toMatchObject({ state: 'failed' })
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app')
  }, 120_000)
})
