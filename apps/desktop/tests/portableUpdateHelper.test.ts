import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import * as childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { launchPortableUpdateAfterQuit, readPortableUpdateOutcome, type StagedUpdate } from '../src/updates/portableUpdate'
import { PORTABLE_UPDATE_POWERSHELL } from '../src/updates/portableUpdateHelper'
import { HELPER_BOOTSTRAP } from '../src/updates/helperLaunch'

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof childProcess>()
  return { ...actual, spawn: vi.fn(() => { throw Error('Unexpected helper dispatch in fixture') }) }
})

const roots: string[] = [], releaseId = '20261013T010000-bbbbbbbbbbbb'
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const platformSupported = process.platform === 'win32'
const shopOpen = platformSupported && execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^Forsage(?:-.*)?\\.exe$' }).Count"], { encoding: 'utf8', windowsHide: true, timeout: process.env.CI ? 90_000 : 20_000 }).trim() !== '0'
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'forsage-helper-test-')); roots.push(root)
  const directory = path.join(root, 'Forsage', 'updates'); mkdirSync(directory, { recursive: true })
  const destination = path.join(root, 'synthetic.exe'), bytes = Buffer.from('MZ-next-synthetic-executable'), sha256 = hash(bytes)
  writeFileSync(destination, 'MZ-previous-synthetic-executable')
  writeFileSync(path.join(root, 'forsage.db'), 'DO NOT TOUCH')
  const filePath = path.join(directory, `${sha256}.exe`); writeFileSync(filePath, bytes)
  const update: StagedUpdate = { protocol: 1, releaseId, sha256, size: bytes.length, filePath }
  const job = { protocol: 1, jobId: randomUUID(), root: directory, destination, parentPid: 2147483646,
    releaseId, sha256, size: bytes.length, previousHash: hash(readFileSync(destination)), deadline: new Date(Date.now() + 60_000).toISOString() }
  return { root, directory, destination, bytes, update, job }
}
function seedJob(f: ReturnType<typeof fixture>) {
  writeFileSync(path.join(f.directory, 'install.lock'), JSON.stringify(f.job))
  writeFileSync(f.destination + '.update-lock', JSON.stringify(f.job))
  writeFileSync(path.join(f.directory, 'last-job.json'), JSON.stringify(f.job))
}
function runHelper(f: ReturnType<typeof fixture>) {
  execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PORTABLE_UPDATE_POWERSHELL, 'utf16le').toString('base64')], {
    env: { ...process.env, FORSAGE_UPDATE_JOB: Buffer.from(JSON.stringify(f.job)).toString('base64') }, windowsHide: true, timeout: process.env.CI ? 90_000 : 20_000,
  })
}
function scriptPathCheck(filePath: string, check: 'LocalPath' | 'DirectorySafe' | 'FileSafe' = 'LocalPath') {
  // Run the actual fixed path guards only: no process query, quit, update or executable mutation.
  const guards = PORTABLE_UPDATE_POWERSHELL.slice(0, PORTABLE_UPDATE_POWERSHELL.indexOf('$job = $null;'))
  const script = guards + `\ntry { $value = ${check} $env:FORSAGE_TEST_PATH; @{ accepted=$true; value=$value } | ConvertTo-Json -Compress } catch { @{ accepted=$false; message=$_.Exception.Message } | ConvertTo-Json -Compress }`
  return JSON.parse(execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, FORSAGE_TEST_PATH: filePath }, encoding: 'utf8', windowsHide: true, timeout: process.env.CI ? 90_000 : 20_000,
  }).trim()) as { accepted: boolean; value?: string; message?: string }
}
function shortPath(filePath: string) {
  return execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:FORSAGE_TEST_PATH).ShortPath'], {
    env: { ...process.env, FORSAGE_TEST_PATH: filePath }, encoding: 'utf8', windowsHide: true, timeout: process.env.CI ? 90_000 : 20_000,
  }).trim()
}
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs()
  vi.mocked(childProcess.spawn).mockReset()
  for (const root of roots.splice(0)) if (path.dirname(root) === tmpdir() && path.basename(root).startsWith('forsage-helper-test-')) rmSync(root, { recursive: true, force: true })
})
it('uses a fixed bounded hidden helper without policy bypass, downloaded script or forced termination', () => {
  expect(Buffer.from(PORTABLE_UPDATE_POWERSHELL, 'utf16le').toString('base64').length).toBeLessThan(30_000)
  expect(PORTABLE_UPDATE_POWERSHELL).not.toMatch(/Stop-Process|taskkill|ExecutionPolicy|Invoke-WebRequest|Invoke-Expression/i)
  expect(PORTABLE_UPDATE_POWERSHELL).toContain('[IO.File]::Replace($pending, $target, $backup, $false)')
  expect(PORTABLE_UPDATE_POWERSHELL).toContain('[ForsageUpdateFile]::Restore($backup, $target)')
  expect(PORTABLE_UPDATE_POWERSHELL).toContain('File.Replace(source, destination, null, false);')
})
describe.skipIf(!platformSupported)('real Windows helper on isolated synthetic files, production gates unchanged', () => {
  it('accepts an existing 8.3 folder alias, but rejects traversal, junctions and hard-linked files', ({ skip }) => {
    const f = fixture(), alias = shortPath(f.root)
    if (alias.toLowerCase() === f.root.toLowerCase()) { skip(); return }
    const canonical = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', '[IO.Path]::GetFullPath($env:FORSAGE_TEST_PATH)'], {
      env: { ...process.env, FORSAGE_TEST_PATH: alias }, encoding: 'utf8', windowsHide: true, timeout: process.env.CI ? 90_000 : 20_000,
    }).trim()
    expect(scriptPathCheck(alias)).toEqual({ accepted: true, value: canonical })
    expect(scriptPathCheck(alias, 'DirectorySafe').accepted).toBe(true)
    for (const candidate of [alias + '\\.', alias + '\\..\\' + path.basename(alias), alias + '\\', alias + '.', alias + ' ']) {
      expect(scriptPathCheck(candidate).accepted, candidate).toBe(false)
    }
    const realFolder = path.join(f.root, 'ordinary-folder'), junction = path.join(f.root, 'redirected-folder')
    mkdirSync(realFolder); symlinkSync(realFolder, junction, 'junction')
    expect(scriptPathCheck(junction, 'DirectorySafe').accepted).toBe(false)
    linkSync(f.destination, path.join(f.root, 'second-link.exe'))
    expect(scriptPathCheck(path.join(alias, 'synthetic.exe'), 'FileSafe').accepted).toBe(false)
  }, 30_000)
  it('records a rejected synthetic update outcome when the job paths use 8.3 folder names', ({ skip }) => {
    const f = fixture(), alias = shortPath(f.root)
    if (alias.toLowerCase() === f.root.toLowerCase()) { skip(); return }
    f.job.root = path.join(alias, 'Forsage', 'updates'); f.job.destination = path.join(alias, 'synthetic.exe')
    seedJob(f); writeFileSync(f.update.filePath, 'MZ-corrupt')
    runHelper(f)
    expect(hash(readFileSync(f.destination))).toBe(f.job.previousHash)
    expect(readPortableUpdateOutcome(f.root)?.state).toBe('failed')
    expect(existsSync(f.destination + '.update-lock')).toBe(false)
    expect(existsSync(path.join(f.directory, 'install.lock'))).toBe(false)
  })
  it('rejects a modified staged executable before touching the target or any database file', () => {
    const f = fixture(); seedJob(f); writeFileSync(f.update.filePath, 'MZ-corrupt')
    runHelper(f)
    expect(hash(readFileSync(f.destination))).toBe(f.job.previousHash)
    expect(readPortableUpdateOutcome(f.root)?.state).toBe('failed')
    expect(existsSync(f.destination + '.update-lock')).toBe(false)
    expect(readFileSync(path.join(f.root, 'forsage.db'), 'utf8')).toBe('DO NOT TOUCH')
  })
  it('never installs after the allowed waiting period expires', () => {
    const f = fixture(); f.job.deadline = new Date(Date.now() - 1000).toISOString(); seedJob(f)
    runHelper(f)
    expect(hash(readFileSync(f.destination))).toBe(f.job.previousHash)
    const result = readPortableUpdateOutcome(f.root)
    expect(result?.state).toBe('failed')
    expect(result?.message).toMatch(/open|expired/i)
  })
  it.skipIf(shopOpen)('atomically installs and saves a verified rollback without touching other files', () => {
    const f = fixture(); seedJob(f); runHelper(f)
    expect(hash(readFileSync(f.destination))).toBe(f.update.sha256)
    expect(hash(readFileSync(path.join(f.directory, `rollback-${f.job.previousHash}.exe`)))).toBe(f.job.previousHash)
    expect(readPortableUpdateOutcome(f.root)?.state).toBe('installed')
    expect(readdirSync(f.root).filter(name => name.includes('pending') || name.includes('backup') || name.includes('lock'))).toEqual([])
    expect(readFileSync(path.join(f.root, 'forsage.db'), 'utf8')).toBe('DO NOT TOUCH')
  })
  it.skipIf(shopOpen)('rolls back atomically if the existing recovery destination is untrusted', () => {
    const f = fixture(); seedJob(f)
    writeFileSync(path.join(f.directory, `rollback-${f.job.previousHash}.exe`), 'MZ-corrupt-rollback')
    runHelper(f)
    const outcome = readPortableUpdateOutcome(f.root)
    const helperResult = readFileSync(path.join(f.directory, `${f.job.jobId}.result.json`), 'utf8')
    expect(hash(readFileSync(f.destination)), helperResult).toBe(f.job.previousHash)
    expect(outcome?.state).toBe('rolled-back')
    expect(readFileSync(path.join(f.directory, `rollback-${f.job.previousHash}.exe`), 'utf8')).toBe('MZ-corrupt-rollback')
    expect(readdirSync(f.root).filter(name => name.includes('pending') || name.includes('backup') || name.includes('lock'))).toEqual([])
    expect(existsSync(path.join(f.directory, 'install.lock'))).toBe(false)
    expect(readFileSync(path.join(f.root, 'forsage.db'), 'utf8')).toBe('DO NOT TOUCH')
  })
})
describe('installation preparation fails closed before spawning', () => {
  it('does not install from an unpacked build or without accepted normal quit', async () => {
    const f = fixture()
    await expect(launchPortableUpdateAfterQuit({ packaged: false, portableExecutable: f.destination, localAppData: f.root, update: f.update, quitConfirmed: true })).rejects.toThrow(/unavailable/i)
    await expect(launchPortableUpdateAfterQuit({ packaged: true, portableExecutable: f.destination, localAppData: f.root, update: f.update, quitConfirmed: false as true })).rejects.toThrow(/unavailable/i)
  })
  it('rejects a staging path supplied outside the private update directory', async () => {
    const f = fixture()
    await expect(launchPortableUpdateAfterQuit({ packaged: true, portableExecutable: f.destination, localAppData: f.root, update: { ...f.update, filePath: f.destination }, quitConfirmed: true })).rejects.toThrow(/escaped/i)
    expect(existsSync(f.destination + '.update-lock')).toBe(false)
  })
  it('does not retry an interrupted installation with an unknown result', async () => {
    const f = fixture(); f.job.deadline = new Date(Date.now() - 1000).toISOString(); seedJob(f)
    expect(readPortableUpdateOutcome(f.root)?.state).toBe('unknown')
    await expect(launchPortableUpdateAfterQuit({ packaged: true, portableExecutable: f.destination, localAppData: f.root, update: f.update, quitConfirmed: true })).rejects.toThrow(/inspection/i)
    expect(JSON.parse(readFileSync(path.join(f.directory, 'install.lock'), 'utf8')).jobId).toBe(f.job.jobId)
  })
  it('rejects a hard-linked target and retains an existing installer lock', async () => {
    const f = fixture(); linkSync(f.destination, path.join(f.root, 'alias.exe'))
    await expect(launchPortableUpdateAfterQuit({ packaged: true, portableExecutable: f.destination, localAppData: f.root, update: f.update, quitConfirmed: true })).rejects.toThrow(/link/i)
    const second = fixture(); writeFileSync(second.destination + '.update-lock', 'owned by operator installer')
    await expect(launchPortableUpdateAfterQuit({ packaged: true, portableExecutable: second.destination, localAppData: second.root, update: second.update, quitConfirmed: true })).rejects.toThrow(/EEXIST/i)
    expect(readFileSync(second.destination + '.update-lock', 'utf8')).toBe('owned by operator installer')
    expect(existsSync(path.join(second.directory, 'install.lock'))).toBe(false)
  })
  // 30.11.2026: помічник іде через прихований cmd.exe «start /b» (helperLaunch.ts). Раніше — powershell з detached: true:
  // такий PowerShell виходить, нічого не виконавши (оновлення головної каси зупинило касу).
  it('dispatches the fixed helper through a hidden cmd launcher, never detached, with no broad inherited credentials or policy override', async () => {
    const f = fixture(), child = new EventEmitter() as childProcess.ChildProcess
    vi.stubEnv('FORSAGE_SYNTHETIC_PRIVATE_TEST', 'not-to-be-forwarded')
    const spawn = vi.mocked(childProcess.spawn).mockImplementation(() => { setImmediate(() => child.emit('exit', 0)); return child })
    const result = await launchPortableUpdateAfterQuit({ packaged: true, portableExecutable: f.destination, localAppData: f.root, update: f.update, quitConfirmed: true })
    expect(spawn).toHaveBeenCalledOnce()
    const [program, args, options] = spawn.mock.calls[0] as [string, string[], childProcess.SpawnOptions]
    expect(program).toBe(path.join(path.dirname(path.dirname(path.dirname(powershell))), 'cmd.exe'))
    expect(args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    expect(args[3]).toBe('"start "" /b "' + powershell + '" -NoLogo -NoProfile -NonInteractive -EncodedCommand ' + Buffer.from(HELPER_BOOTSTRAP, 'utf16le').toString('base64') + '"')
    expect(args[3]).not.toMatch(/ExecutionPolicy|Bypass/i)
    expect(options).toMatchObject({ windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore' })
    expect(options.detached).toBeUndefined()
    // Сам скрипт — сталий, у змінній середовища помічника.
    expect(Buffer.from(String(options.env?.FORSAGE_HELPER_SCRIPT), 'base64').toString('utf8')).toBe(PORTABLE_UPDATE_POWERSHELL)
    expect(options.env?.FORSAGE_SYNTHETIC_PRIVATE_TEST).toBeUndefined()
    expect(readPortableUpdateOutcome(f.root)).toMatchObject({ state: 'waiting', jobId: result.jobId })
    expect(hash(readFileSync(f.destination))).toBe(f.job.previousHash)
    expect(existsSync(f.destination + '.update-lock')).toBe(true)
  })
  it('records a failed helper spawn as a known non-install and releases only its own locks', async () => {
    const f = fixture(), child = new EventEmitter() as childProcess.ChildProcess
    child.unref = vi.fn()
    vi.mocked(childProcess.spawn).mockImplementation(() => { setImmediate(() => child.emit('error', Error('synthetic spawn failure'))); return child })
    await expect(launchPortableUpdateAfterQuit({ packaged: true, portableExecutable: f.destination, localAppData: f.root, update: f.update, quitConfirmed: true })).rejects.toThrow(/synthetic spawn failure/)
    expect(readPortableUpdateOutcome(f.root)?.state).toBe('failed')
    expect(existsSync(f.destination + '.update-lock')).toBe(false)
    expect(existsSync(path.join(f.directory, 'install.lock'))).toBe(false)
    expect(hash(readFileSync(f.destination))).toBe(f.job.previousHash)
  })
})
