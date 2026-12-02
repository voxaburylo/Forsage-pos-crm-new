import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/updates/updateSplashWindow', () => ({ openUpdateSplash: vi.fn(async () => ({ progress: vi.fn(), close: vi.fn() })) }))
import { HELPER_BOOTSTRAP, HELPER_SCRIPT_LIMIT, helperCommandLine, helperScriptValue, helperWorkingDirectory, powershellPath } from '../src/updates/helperLaunch'
import { applyStagedMainTillAtStartup, startupUpdateInput } from '../src/updates/mainTillStartup'
import { mainTillDispatchUnfinished, mainTillPaths, type MainTillManifest } from '../src/updates/mainTillUpdate'
import { MAIN_TILL_FINISH_POWERSHELL } from '../src/updates/mainTillFinishHelper'
import { PORTABLE_UPDATE_POWERSHELL } from '../src/updates/portableUpdateHelper'

// 30.11.2026: оновлення при перезапуску зупинило касу на 17 хвилин. Помічника (PowerShell) запускали з detached: true —
// такий PowerShell виходить, нічого не виконавши; а кожен запуск каси знову «ставив оновлення» й виходив.
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const CURRENT = '20261130T135728-9fda9b1fc9e3'
const NEXT = '20261130T171152-5de845d84d0d'

describe('the update helper is launched so that it really runs and outlives the program', () => {
  const root = 'C:\\Windows'
  it('the command line is a short fixed bootstrap for a hidden cmd «start /b»; the script travels in the environment', () => {
    const line = helperCommandLine(root)
    expect(line.startsWith('start "" /b "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -NonInteractive -EncodedCommand ')).toBe(true)
    expect(Buffer.from(line.split(' ').pop()!, 'base64').toString('utf16le')).toBe(HELPER_BOOTSTRAP)
    expect(line.length).toBeLessThan(1000)
    expect(line).not.toMatch(/ExecutionPolicy|Bypass/i)
    expect(HELPER_BOOTSTRAP).toContain('$env:FORSAGE_HELPER_SCRIPT')
    // Обидва справжні скрипти вміщаються; надто довгий — відмова до запуску, а не обрізаний скрипт.
    for (const script of [MAIN_TILL_FINISH_POWERSHELL, PORTABLE_UPDATE_POWERSHELL]) {
      expect(Buffer.from(helperScriptValue(script), 'base64').toString('utf8')).toBe(script)
    }
    expect(() => helperScriptValue('x'.repeat(HELPER_SCRIPT_LIMIT))).toThrow(/limit/)
  })
  it('an unusable or unsafe Windows folder is refused', () => {
    expect(powershellPath(root)).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    for (const bad of [undefined, '', 'Windows', 'C:\\Win"dows', 'C:\\Win&dows', 'C:\\%TEMP%']) expect(() => powershellPath(bad)).toThrow()
  })
  it('no update code starts PowerShell detached any more, and the launch is checked under real Electron in CI', () => {
    const dir = path.join(__dirname, '..', 'src', 'updates')
    for (const file of readdirSync(dir).filter(name => name.endsWith('.ts'))) {
      // Лише код: у поясненнях старий спосіб згадується навмисно.
      const code = readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/).filter(line => !/^\s*(\*|\/\/|\/\*)/.test(line)).join('\n')
      expect(code, file).not.toMatch(/detached:\s*true/)
    }
    const launch = readFileSync(path.join(dir, 'helperLaunch.ts'), 'utf8')
    expect(launch).toContain("{ windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore',")
    expect(launch).toContain("child.once('exit', code =>")
    const ci = readFileSync(path.join(__dirname, '..', '..', '..', '.github', 'workflows', 'verify.yml'), 'utf8')
    expect(ci).toContain('electron scripts/update-helper-launch-electron-smoke.cjs')
    // Помічник сам дописує свій номер процесу в замок (програма його не знає: запускає проміжний cmd).
    expect(MAIN_TILL_FINISH_POWERSHELL).toContain('-NotePropertyName finisherPid -NotePropertyValue $PID')
    // 01.12.2026: перша жива установка — «тека app зайнята»: помічник успадкував її як робочу теку (ярлик каси запускає
    // програму з неї). Робоча тека помічника — Windows, і обидва скрипти першим ділом виходять із теки програми.
    expect(launch).toContain('cwd: helperWorkingDirectory(input.systemRoot),')
    expect(helperWorkingDirectory('C:\\Windows')).toBe(path.join('C:\\Windows', 'System32'))
    for (const script of [MAIN_TILL_FINISH_POWERSHELL, PORTABLE_UPDATE_POWERSHELL]) {
      expect(script.split('\n').slice(0, 4).join('\n')).toContain('Set-Location -LiteralPath $env:SystemRoot')
    }
    // Репетиція й перевірка в CI запускають програму так само — з теки програми.
    expect(readFileSync(path.join(__dirname, '..', 'scripts', 'main-till-update-rehearsal.cjs'), 'utf8')).toContain('{ cwd: appDir, env,')
    expect(readFileSync(path.join(__dirname, '..', 'scripts', 'update-helper-launch-electron-smoke.cjs'), 'utf8')).toContain('`, undefined, p.appDir)')
  })
})

describe.skipIf(process.platform !== 'win32')('a prepared version at the start of the till', () => {
  function fixture() {
    const root = mkdtempSync(path.join(tmpdir(), 'forsage-update-start-')); roots.push(root)
    const localAppData = path.join(root, 'Local')
    const p = mainTillPaths(localAppData)
    const files: Record<string, string> = { 'Forsage.exe': 'MZ-new-app s', [path.join('resources', 'app.asar')]: 'asar-new s' }
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(p.stagedApp, file)), { recursive: true }); writeFileSync(path.join(p.stagedApp, file), content)
    }
    mkdirSync(p.appDir, { recursive: true }); writeFileSync(path.join(p.appDir, 'Forsage.exe'), 'MZ-old-app s')
    const manifest: MainTillManifest = { protocol: 1, releaseId: NEXT, files: Object.fromEntries(Object.entries(files).map(([f, c]) => [f, hash(c)])),
      portableSha256: hash('portable'), portableDestination: path.join(root, 'Forsage-0.1.0-portable.exe'), stagedAt: new Date().toISOString() }
    writeFileSync(p.manifest, JSON.stringify(manifest))
    const events: string[] = []
    const start = (background: boolean) => applyStagedMainTillAtStartup({ packaged: true, background, execPath: path.join(p.appDir, 'Forsage.exe'),
      env: { LOCALAPPDATA: localAppData, SystemRoot: process.env.SystemRoot }, currentReleaseId: CURRENT, pid: process.pid, record: event => { events.push(event) } })
    return { localAppData, p, events, start }
  }

  it('a background start never installs: it leaves the prepared version for the window and keeps working', async () => {
    const f = fixture()
    expect(await f.start(true)).toBe('continue')
    expect(f.events).toEqual(['main-till-update-waits-for-window'])
    // Нічого не зачеплено: ні замка, ні копії, ні результату — вікно поставить версію пізніше.
    expect(existsSync(f.p.lock)).toBe(false)
    expect(existsSync(f.p.pending)).toBe(false)
    expect(existsSync(f.p.result)).toBe(false)
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app s')
    // Каса сама записала, що вміє ставити оновлення при перезапуску, — скрипт підготовки без цього відмовляє.
    expect(JSON.parse(readFileSync(f.p.ready, 'utf8'))).toMatchObject({ protocol: 2, releaseId: CURRENT })
  })

  it('the staging script prepares a version only for a till that confirmed protocol 2, and rehearses the whole update first', () => {
    const script = readFileSync(path.join(__dirname, '..', 'scripts', 'stage-main-till.cjs'), 'utf8')
    const guard = script.indexOf("if (!ready || !(Number(ready.protocol) >= 2) || !running || ready.releaseId !== running)")
    expect(guard).toBeGreaterThan(0)
    // Відмова — до будь-якої підготовки: раніше за звірку EXE, репетиції й запис маніфесту.
    expect(guard).toBeLessThan(script.indexOf('sha256(source) !== expectedHash'))
    expect(script.slice(guard, guard + 900)).toContain('process.exit(3)')
    const rehearsal = script.indexOf("'main-till-update-rehearsal.cjs'")
    expect(rehearsal).toBeGreaterThan(guard)
    expect(rehearsal).toBeLessThan(script.indexOf("'manifest.json.partial'"))
    const full = readFileSync(path.join(__dirname, '..', 'scripts', 'main-till-update-rehearsal.cjs'), 'utf8')
    expect(full).toContain("FORSAGE_UPDATE_REHEARSAL: '1'")
    expect(full).toContain("includes('schtasks')")
  })

  it('an install that was dispatched and never finished does not block the till: the next start opens the current version', async () => {
    const f = fixture()
    // Так лишилось 30.11: слід запуску помічника і покинутий замок, результату немає, помічник не працює.
    writeFileSync(f.p.dispatched, JSON.stringify({ protocol: 1, releaseId: NEXT, jobId: 'gone', at: new Date().toISOString() }))
    writeFileSync(f.p.lock, JSON.stringify({ protocol: 1, jobId: 'gone', releaseId: NEXT, pid: 999_999_1, finisherPid: 999_999_2, startedAt: new Date().toISOString() }))
    expect(mainTillDispatchUnfinished(f.localAppData, NEXT, () => false)).toBe(true)
    expect(await f.start(false)).toBe('continue')
    expect(f.events).toEqual(['main-till-update-abandoned'])
    expect(JSON.parse(readFileSync(f.p.result, 'utf8'))).toMatchObject({ releaseId: NEXT, state: 'failed' })
    expect(existsSync(f.p.pending)).toBe(false)
    // І наступні запуски цю версію вже не пробують (є результат «не встановлено»).
    f.events.length = 0
    expect(await f.start(false)).toBe('continue')
    expect(f.events).toEqual([])
    expect(readFileSync(path.join(f.p.appDir, 'Forsage.exe'), 'utf8')).toBe('MZ-old-app s')
  })

  it('while the helper of another start is alive the install is not started twice', () => {
    const f = fixture()
    writeFileSync(f.p.dispatched, JSON.stringify({ protocol: 1, releaseId: NEXT, jobId: 'live', at: new Date().toISOString() }))
    writeFileSync(f.p.lock, JSON.stringify({ protocol: 1, jobId: 'live', releaseId: NEXT, pid: 1, finisherPid: 4242, startedAt: new Date().toISOString() }))
    expect(mainTillDispatchUnfinished(f.localAppData, NEXT, pid => pid === 4242)).toBe(false)
    // Слід іншої версії нічого не означає для цієї.
    writeFileSync(f.p.dispatched, JSON.stringify({ protocol: 1, releaseId: CURRENT, jobId: 'old', at: new Date().toISOString() }))
    expect(mainTillDispatchUnfinished(f.localAppData, NEXT, () => false)).toBe(false)
  })
})

describe('the rehearsal switch cannot touch the real till', () => {
  it('works only in a not-packaged program with its own LOCALAPPDATA; a packaged till ignores it', () => {
    const env = { FORSAGE_UPDATE_REHEARSAL: '1', LOCALAPPDATA: 'C:\\Temp\\rehearsal' }
    expect(startupUpdateInput({ isPackaged: true }, env, 'C:\\till\\Forsage.exe')).toEqual({ packaged: true, execPath: 'C:\\till\\Forsage.exe' })
    expect(startupUpdateInput({ isPackaged: false }, {}, 'C:\\dev\\electron.exe')).toEqual({ packaged: false, execPath: 'C:\\dev\\electron.exe' })
    expect(startupUpdateInput({ isPackaged: false }, { FORSAGE_UPDATE_REHEARSAL: '1' }, 'C:\\dev\\electron.exe')).toEqual({ packaged: false, execPath: 'C:\\dev\\electron.exe' })
    expect(startupUpdateInput({ isPackaged: false }, env, 'C:\\dev\\electron.exe')).toEqual({ packaged: true, execPath: path.join('C:\\Temp\\rehearsal', 'Forsage', 'app', 'Forsage.exe'), relaunch: 'none' })
  })
})
