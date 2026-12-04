#!/usr/bin/env node
/**
 * Повна репетиція «оновлення каси при перезапуску» — у тимчасовій теці, справжньою програмою (30.11.2026).
 *
 * Того дня оновлення при перезапуску двічі не спрацювало й зупинило касу на 17 хвилин: кроки були перевірені окремо,
 * а ланцюжок цілком — ні. Ця репетиція проганяє його весь, як на касі:
 *   програма (вікно, не фон) стартує → бачить підготовлену новішу версію → вікно «Оновлення програми…» → звіряє й копіює
 *   файли (зі справжнім asar-архівом) → запускає помічника → виходить → помічник міняє теки й пише результат.
 * Потім перевіряє: результат «installed», у теці програми нова версія, стара — у відкаті, замок прибрано;
 * і другий запуск: помічника «запустили», а він нічого не зробив — програма НЕ виходить знову, а пише «не встановлено».
 *
 *   node apps/desktop/scripts/main-till-update-rehearsal.cjs
 *
 * Запускати з копії, де зібрано apps/desktop/dist (pnpm --filter desktop build + embed-renderer + build-info),
 * ПЕРЕД кожним stage-main-till.cjs. Працює незібраною програмою (`electron .`) з власними LOCALAPPDATA й профілем у
 * %TEMP%: справжню касу, її теки, базу й фонове завдання не чіпає (мережа й планувальник заблоковані заглушкою).
 * На екрані на секунду-дві з'являється вікно «Оновлення програми…» — це репетиція, не каса.
 */
const { spawn, spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const desktopRoot = path.resolve(__dirname, '..')
const electron = path.join(desktopRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const fail = message => { console.error('РЕПЕТИЦІЯ НЕ ПРОЙШЛА: ' + message); process.exit(1) }

if (process.platform !== 'win32') fail('лише Windows')
if (!fs.existsSync(electron)) fail('немає Electron (node node_modules/electron/install.js у apps/desktop)')
let buildInfo
try { buildInfo = JSON.parse(fs.readFileSync(path.join(desktopRoot, 'dist', 'build-info.json'), 'utf8')) } catch { fail('немає dist/build-info.json — зберіть касу (build, embed-renderer, build-info)') }
const current = String(buildInfo.releaseId)
if (!/^\d{8}T\d{6}-[a-f0-9]{12}$/.test(current)) fail('некоректний releaseId збірки')
// «Новіша» версія: той самий день +1 рік у номері випуску — лише для порівняння «новіша за поточну».
const next = String(Number(current.slice(0, 4)) + 1) + current.slice(4, 16) + 'aaaaaaaaaaaa'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forsage-update-rehearsal-'))
const forsage = path.join(root, 'Forsage')
const appDir = path.join(forsage, 'app'), stage = path.join(forsage, 'updates', 'main-till'), stagedApp = path.join(stage, 'app')
const previousDir = path.join(forsage, 'old-builds', 'app-before-update')
const realAsar = path.join(path.dirname(electron), 'resources', 'default_app.asar')

function put(dir, mark) {
  fs.mkdirSync(path.join(dir, 'resources'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'Forsage.exe'), 'rehearsal ' + mark)
  fs.copyFileSync(realAsar, path.join(dir, 'resources', 'app.asar'))
}
put(appDir, 'old')
put(stagedApp, 'new')
fs.writeFileSync(path.join(stage, 'Forsage-portable.exe'), 'rehearsal portable')
const files = { 'Forsage.exe': sha(path.join(stagedApp, 'Forsage.exe')), [path.join('resources', 'app.asar')]: sha(path.join(stagedApp, 'resources', 'app.asar')) }
const writeManifest = () => fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({ protocol: 1, releaseId: next, files,
  portableSha256: sha(path.join(stage, 'Forsage-portable.exe')), portableDestination: path.join(root, 'Forsage-0.1.0-portable.exe'), stagedAt: new Date().toISOString() }))
writeManifest()

// Заглушка: жодної мережі й жодного планувальника Windows, навіть якщо програма піде далі звичайним запуском.
// 03.12.2026: спроби запустити планувальник не просто відкидаються, а записуються у файл — репетиція перевіряє, що програма,
// яка виходить заради оновлення, НЕ запускає фон (на касі запущений фон тримав теку app, і версія не ставилась).
const shim = path.join(root, 'offline-shim.cjs')
const taskAttempts = path.join(root, 'schtasks-attempts.log')
fs.writeFileSync(shim, `
globalThis.fetch = async () => { throw new Error('REHEARSAL_OFFLINE') }
const cp = require('node:child_process')
const fs = require('node:fs')
for (const name of ['spawn', 'exec', 'execFile', 'spawnSync', 'execSync', 'execFileSync']) {
  const original = cp[name]
  cp[name] = function (command, ...rest) {
    const text = String(command) + ' ' + JSON.stringify(rest[0] ?? '')
    if (text.toLowerCase().includes('schtasks')) {
      try { fs.appendFileSync(${JSON.stringify(taskAttempts)}, text + '\\n') } catch {}
      throw new Error('REHEARSAL_NO_TASKS')
    }
    return original.call(this, command, ...rest)
  }
}
`)
const tasksAttempted = () => { try { return fs.readFileSync(taskAttempts, 'utf8').trim() } catch { return '' } }
const env = { ...process.env, LOCALAPPDATA: root, FORSAGE_TEST_USER_DATA: path.join(root, 'userData'), FORSAGE_UPDATE_REHEARSAL: '1',
  NODE_OPTIONS: '--require ' + shim.replace(/\\/g, '/'), ELECTRON_RUN_AS_NODE: '' }
delete env.ELECTRON_RUN_AS_NODE

/** Запустити програму й дочекатись її виходу; не вийшла за відведений час — закрити її дерево й повернути 'timeout'. */
function runApp(limitMs) {
  return new Promise(resolve => {
    // 01.12.2026: як на касі — ярлик і фонове завдання запускають програму з робочою текою = тека програми (app).
    // Перша жива установка впала саме через це: помічник успадкував цю теку як робочу й сам тримав її зайнятою.
    // Тому й тут робоча тека — app, а програма — за повним шляхом.
    const child = spawn(electron, [desktopRoot, '--proxy-server=http://127.0.0.1:9'], { cwd: appDir, env, stdio: 'ignore', windowsHide: false })
    const started = Date.now()
    const timer = setTimeout(() => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); resolve({ outcome: 'timeout', ms: Date.now() - started }) }, limitMs)
    child.once('exit', code => { clearTimeout(timer); resolve({ outcome: 'exit', code, ms: Date.now() - started }) })
    child.once('error', error => { clearTimeout(timer); resolve({ outcome: 'error', error: String(error) }) })
  })
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(check, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (check()) return true; await sleep(250) } return false }
const result = () => { try { return JSON.parse(fs.readFileSync(path.join(stage, 'result.json'), 'utf8').replace(/^﻿/, '')) } catch { return null } }
const blackbox = () => { try { const dir = path.join(forsage, 'logs', 'blackbox'); return fs.readdirSync(dir).filter(name => name.endsWith('.jsonl')).map(name => fs.readFileSync(path.join(dir, name), 'utf8')).join('\n') } catch { return '' } }

;(async () => {
  try {
    // 1. Установка: програма має сама вийти, помічник — замінити теки.
    const first = await runApp(60_000)
    if (first.outcome !== 'exit') fail('програма не вийшла після запуску помічника (' + JSON.stringify(first) + '); події: ' + (blackbox().match(/"event":"main-till[^"]*"/g) ?? []).join(' '))
    if (!await waitFor(() => result() !== null, 45_000)) fail('помічник не записав результат; події: ' + (blackbox().match(/"event":"main-till[^"]*"/g) ?? []).join(' '))
    const installed = result()
    if (installed.state !== 'installed' || installed.releaseId !== next) fail('результат: ' + JSON.stringify(installed))
    if (fs.readFileSync(path.join(appDir, 'Forsage.exe'), 'utf8') !== 'rehearsal new') fail('у теці програми не нова версія')
    if (fs.readFileSync(path.join(previousDir, 'Forsage.exe'), 'utf8') !== 'rehearsal old') fail('стара версія не у відкаті')
    if (sha(path.join(appDir, 'resources', 'app.asar')) !== files[path.join('resources', 'app.asar')]) fail('app.asar після заміни не збігається')
    if (!await waitFor(() => !fs.existsSync(path.join(stage, 'apply.lock')), 10_000)) fail('замок не прибрано')
    // Після виходу заради оновлення фон запускає лише помічник (після заміни тек), а не сама програма.
    await sleep(1_500)
    if (tasksAttempted()) fail('програма, що вийшла заради оновлення, запускала планувальник Windows (фон тримав би теку app): ' + tasksAttempted())
    const events = (blackbox().match(/"event":"main-till[^"]*"/g) ?? []).map(text => text.slice(9, -1))

    // 2. Покинута установка (як 30.11): слід запуску помічника є, результату немає — програма НЕ має виходити знову.
    fs.rmSync(path.join(stage, 'result.json'), { force: true })
    fs.rmSync(appDir, { recursive: true, force: true }); put(appDir, 'old again'); put(stagedApp, 'new')
    writeManifest()
    const second = await runApp(25_000)
    const abandoned = result()
    if (!abandoned || abandoned.state !== 'failed') fail('покинуту установку не позначено «не встановлено»: ' + JSON.stringify(abandoned) + ' ' + JSON.stringify(second))
    // Програма пішла далі звичайним запуском: після «покинуто» в чорній скриньці є відкриття бази (а не вихід одразу).
    const after = blackbox().slice(blackbox().lastIndexOf('main-till-update-abandoned'))
    const later = (after.match(/"event":"[^"]*"/g) ?? []).map(text => text.slice(9, -1))
    if (!blackbox().includes('main-till-update-abandoned')) fail('немає події «установку покинуто»')
    if (!later.includes('database-opened')) fail('після покинутої установки програма не пішла далі звичайним запуском: ' + JSON.stringify(second) + ' події: ' + later.join(' '))
    if (fs.readFileSync(path.join(appDir, 'Forsage.exe'), 'utf8') !== 'rehearsal old again') fail('поточну версію зачеплено')
    if (fs.existsSync(path.join(forsage, 'app.pending'))) fail('після покинутої установки лишилась копія нової версії')

    console.log(JSON.stringify({ passed: true, build: current, staged: next, firstRunMs: first.ms, events, abandoned: abandoned.message }))
  } finally {
    for (let attempt = 0; attempt < 5; attempt++) { try { fs.rmSync(root, { recursive: true, force: true }); break } catch { await sleep(800) } }
  }
})().catch(error => fail(error && error.message ? error.message : String(error)))
