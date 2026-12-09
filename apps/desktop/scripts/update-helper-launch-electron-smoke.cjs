// 30.11.2026: оновлення каси при перезапуску зупинило касу — помічника (PowerShell) запускали так, що він не виконувався
// (`detached: true`), а без detached його закриває вихід програми. Цієї перевірки тоді не було: кроки тестувались окремо,
// а запуск помічника з програми, що одразу завершується, — ні.
//
// Тут усе як на касі, але в тимчасовій теці: окремий процес ЦІЄЇ Ж програми (Electron як Node) запускає помічника
// через launchMainTillFinisher і одразу виходить; помічник має дочекатись його виходу, поміняти теки, записати
// результат і прибрати замок. Друга частина — довгий скрипт (як у оновлення ПК менеджера, ≈30 000 символів у base64):
// він іде змінною середовища й теж має виконатись після виходу батька.
//   pnpm --filter desktop exec cross-env ELECTRON_RUN_AS_NODE=1 electron scripts/update-helper-launch-electron-smoke.cjs
// Потрібна зібрана каса (apps/desktop/dist). Після заміни нічого не запускає (relaunch: 'none'); справжніх тек не чіпає.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const os = require('node:os')
const path = require('node:path')

assert.ok(process.versions.electron, 'запускати під Electron (ELECTRON_RUN_AS_NODE=1 electron …)')
const fs = require('original-fs')
const dist = path.resolve(__dirname, '..', 'dist', 'updates')
const { mainTillPaths, mainTillDispatchUnfinished, activeMainTillLock } = require(path.join(dist, 'mainTillUpdate.js'))
const { HELPER_SCRIPT_LIMIT } = require(path.join(dist, 'helperLaunch.js'))

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(check, ms, what) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) { if (check()) return; await sleep(200) }
  throw new Error('не дочекались: ' + what)
}
/** Окремий процес програми виконує код і виходить — як каса після запуску помічника. */
function runAndExit(code, env, cwd) {
  const run = spawnSync(process.execPath, ['-e', code], { cwd, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env }, encoding: 'utf8', timeout: 60_000 })
  assert.equal(run.status, 0, 'процес-запускач завершився з помилкою: ' + (run.stderr || run.stdout || run.error))
  return run
}

;(async () => {
  if (process.platform !== 'win32') { console.log(JSON.stringify({ passed: true, skipped: 'лише Windows' })); return }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forsage-helper-launch-'))
  try {
    // 1. Заміна тек головної каси.
    const p = mainTillPaths(root)
    for (const dir of [p.appDir, p.pending, p.stage]) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(p.appDir, 'Forsage.exe'), 'old build s')
    fs.writeFileSync(path.join(p.pending, 'Forsage.exe'), 'new build s')
    const lock = { protocol: 1, jobId: 'smoke-job-1', releaseId: '20261130T120000-aaaaaaaaaaaa', pid: 1, startedAt: new Date().toISOString() }
    fs.writeFileSync(p.lock, JSON.stringify(lock))
    const started = Date.now()
    runAndExit(`
      const { launchMainTillFinisher } = require(${JSON.stringify(path.join(dist, 'mainTillUpdate.js'))})
      launchMainTillFinisher({ localAppData: ${JSON.stringify(root)}, lock: ${JSON.stringify(lock)}, parentPid: process.pid, background: false,
        systemRoot: process.env.SystemRoot, relaunch: 'none' }).then(() => process.exit(0), error => { console.error(error); process.exit(1) })
    `, undefined, p.appDir) // 01.12.2026: як на касі — робоча тека = тека програми, яку помічник міняє
    // Запускач уже завершився (spawnSync повернувся) — тепер має відпрацювати помічник.
    assert.equal(fs.existsSync(p.dispatched), true, 'слід «помічника запущено» записано до запуску')
    // 09.12.2026 (PR №173): на раннері GitHub помічник двічі не вклався в 45 с, а файл, що вже існує, ще може дописуватись —
    // чекаємо до 90 с, доки result.json прочитається цілим JSON.
    const readResult = () => { try { return JSON.parse(fs.readFileSync(p.result, 'utf8')) } catch { return null } }
    await waitFor(() => readResult() !== null, 90_000, 'result.json від помічника')
    const result = readResult()
    assert.equal(result.state, 'installed', JSON.stringify(result))
    assert.equal(result.releaseId, lock.releaseId)
    assert.equal(fs.readFileSync(path.join(p.appDir, 'Forsage.exe'), 'utf8'), 'new build s', 'у теці програми — нова версія')
    assert.equal(fs.readFileSync(path.join(p.previousDir, 'Forsage.exe'), 'utf8'), 'old build s', 'стара версія — у відкаті')
    assert.equal(fs.existsSync(p.pending), false)
    await waitFor(() => !fs.existsSync(p.lock), 10_000, 'помічник прибрав замок')
    assert.equal(mainTillDispatchUnfinished(root, lock.releaseId), false, 'з результатом установка не вважається покинутою')
    const swapMs = Date.now() - started

    // 2. Помічника «запустили», але він нічого не зробив (так було 30.11): наступний запуск каси має це побачити.
    fs.rmSync(p.result, { force: true })
    assert.equal(activeMainTillLock(root), null)
    assert.equal(mainTillDispatchUnfinished(root, lock.releaseId), true, 'слід є, результату немає, помічник не працює — установку покинуто')
    assert.equal(mainTillDispatchUnfinished(root, '20261201T120000-bbbbbbbbbbbb'), false, 'інша версія — інша спроба')

    // 3. Довгий скрипт (як в оновленні ПК менеджера): іде змінною середовища, виконується після виходу батька.
    const mark = path.join(root, 'long-script-ran.txt')
    // 02.12.2026: на раннері GitHub цей крок двічі поспіль не дочекався 30 с (локально проходить). Щоб знати, чи PowerShell
    // узагалі стартував і скільки йому треба, скрипт першим рядком пише «started» без модулів PowerShell.
    const startedMark = path.join(root, 'long-script-started.txt')
    const body = "[IO.File]::WriteAllText('" + startedMark + "', 'started')\nStart-Sleep -Milliseconds 1500\n'ran ' + $env:FORSAGE_PROBE | Out-File -LiteralPath '" + mark + "' -Encoding ascii\n"
    const long = body + '<#' + 'x'.repeat(Math.floor(HELPER_SCRIPT_LIMIT * 3 / 4) - body.length - 200) + '#>\n'
    runAndExit(`
      const { launchSurvivingPowerShell } = require(${JSON.stringify(path.join(dist, 'helperLaunch.js'))})
      launchSurvivingPowerShell({ systemRoot: process.env.SystemRoot, script: ${JSON.stringify(long)},
        env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: '.COM;.EXE;.BAT;.CMD', TEMP: process.env.TEMP, TMP: process.env.TMP, FORSAGE_PROBE: 'env-ok' } })
        .then(() => process.exit(0), error => { console.error(error); process.exit(1) })
    `)
    assert.equal(fs.existsSync(mark), false, 'скрипт ще спить — батько вже вийшов')
    const longStarted = Date.now()
    let startedMs = null
    try {
      // 03.12.2026: на раннері GitHub PowerShell стартує за ~0,2 с, але Out-File дописує файл лише через ~30 с (перші
      // запуски модулів), — рівно на межі 30 с, тож тест падав через раз (PR №142, №143). Перевіряємо тут «скрипт
      // виконався ПІСЛЯ виходу батька», а не швидкість, тому чекаємо до 90 с; фактичний час — у підсумку (longRanMs).
      // 09.12.2026 (PR №173): Out-File спершу створює порожній файл, потім пише — раз прочитали «порожньо» й упали.
      // Готово, коли у файлі вже є рядок «ran …».
      const markWritten = () => { try { return /^ran /.test(fs.readFileSync(mark, 'utf8')) } catch { return false } }
      await waitFor(() => { if (startedMs === null && fs.existsSync(startedMark)) startedMs = Date.now() - longStarted; return markWritten() }, 90_000, 'довгий скрипт виконався після виходу батька')
    } catch (error) {
      // Ще хвилину чекаємо, щоб відрізнити «повільно» від «не запустився взагалі», і пишемо, що бачимо.
      const late = await waitFor(() => fs.existsSync(mark), 60_000, 'x').then(() => Date.now() - longStarted, () => null)
      console.error(JSON.stringify({ longScript: 'not in 90 s', started: fs.existsSync(startedMark), startedMs, ranAfterMs: late }))
      throw error
    }
    assert.match(fs.readFileSync(mark, 'utf8'), /^ran env-ok/)

    console.log(JSON.stringify({ passed: true, electron: process.versions.electron, swapMs, longScriptChars: long.length, longStartedMs: startedMs, longRanMs: Date.now() - longStarted }))
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* тимчасова тека лишиться в %TEMP% */ }
  }
})().catch(error => { console.error('FAIL:', error && error.message ? error.message : error); process.exit(1) })
