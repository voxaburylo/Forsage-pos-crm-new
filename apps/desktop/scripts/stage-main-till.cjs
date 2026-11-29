#!/usr/bin/env node
/**
 * 28.11.2026 (власник: «программа обновляется только при перезапуске и окно загрузки»).
 * ГОТУЄ нову збірку для головної каси — каса при цьому працює, закривати її не треба:
 *
 *   node apps/desktop/scripts/stage-main-till.cjs <sha256-нового-exe> <шлях-до-робочого-portable-exe>
 *
 * 1) звіряє зібраний release/staged/Forsage-0.1.0-portable.exe із SHA-256;
 * 2) репетиції, як і раніше (install-rehearsal.cjs): тести на копії справжньої бази й запуск нової програми на копії;
 *    впали — нічого не готує;
 * 3) копіює release/staged/win-unpacked і portable-EXE у %LOCALAPPDATA%\Forsage\updates\main-till, перелік файлів
 *    із SHA-256 — у manifest.json (пишеться ОСТАННІМ: без нього каса нічого не ставить).
 * Ставить сама каса при наступному запуску (apps/desktop/src/updates/mainTillUpdate.ts): вікно «Оновлення програми…»,
 * звірка кожного файлу, заміна теки після виходу, відкат — old-builds. Робочу теку, ярлики й базу скрипт не чіпає.
 */
const fs = require('node:fs')
const path = require('node:path')
const { sha256 } = require('./install-release.cjs')

const [expectedHash, portableDestination] = process.argv.slice(2)
if (!/^[0-9a-f]{64}$/.test(expectedHash ?? '') || !portableDestination || !path.isAbsolute(portableDestination) || !/\.exe$/i.test(portableDestination)) {
  console.error('Використання: node apps/desktop/scripts/stage-main-till.cjs <sha256> <повний шлях до робочого portable-EXE>')
  process.exit(2)
}
const desktopRoot = path.resolve(__dirname, '..')
const source = path.join(desktopRoot, 'release', 'staged', 'Forsage-0.1.0-portable.exe')
const unpacked = path.join(desktopRoot, 'release', 'staged', 'win-unpacked')
const localAppData = process.env.LOCALAPPDATA
if (!localAppData) { console.error('Немає LOCALAPPDATA'); process.exit(2) }
const ownerRoot = path.join(localAppData, 'Forsage')
const stage = path.join(ownerRoot, 'updates', 'main-till')

if (sha256(source) !== expectedHash) { console.error('Хеш зібраного EXE не збігається з очікуваним — нічого не підготовлено.'); process.exit(1) }
const buildInfo = JSON.parse(fs.readFileSync(path.join(desktopRoot, 'dist', 'build-info.json'), 'utf8'))
if (!/^\d{8}T\d{6}-[a-f0-9]{12}$/.test(buildInfo.releaseId ?? '') || buildInfo.sourceDirty !== false) {
  console.error('build-info: немає збірки або вихідний код змінений (sourceDirty) — нічого не підготовлено.'); process.exit(1)
}
for (const required of ['Forsage.exe', path.join('resources', 'app.asar')]) {
  if (!fs.existsSync(path.join(unpacked, required))) { console.error('Неповна тека win-unpacked: ' + required); process.exit(1) }
}

// Репетиції — ті самі, що в install-main-till.cjs (на копії бази; робоча база лише читається).
const { runInstallRehearsal, runExeRehearsal } = require('./install-rehearsal.cjs')
const rehearsal = runInstallRehearsal({ repoRoot: path.resolve(desktopRoot, '../..'), dataRoot: ownerRoot })
console.log('rehearsal', rehearsal.status, rehearsal.reason ?? '')
if (rehearsal.status === 'failed') {
  console.error(String(rehearsal.output ?? '').replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).slice(-40).join('\n'))
  console.error('Не підготовлено: репетиція на копії бази не пройшла.'); process.exit(4)
}
const started = runExeRehearsal({ exe: source, dataRoot: ownerRoot })
console.log('exe-rehearsal', started.status, started.reason ?? '')
if (started.status === 'failed') { console.error('Не підготовлено: нова програма не запустилась на копії бази.'); process.exit(4) }

function listFiles(root, relative = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const rel = path.join(relative, entry.name)
    if (entry.isSymbolicLink()) throw new Error('Посилання в теці збірки не дозволені: ' + rel)
    if (entry.isDirectory()) listFiles(root, rel, out)
    else if (entry.isFile()) out.push(rel)
  }
  return out
}

// Попередню підготовлену версію (якщо є) прибираємо — каса з неї не працює (працює з теки app).
fs.mkdirSync(path.dirname(stage), { recursive: true })
const incoming = stage + '.incoming'
fs.rmSync(incoming, { recursive: true, force: true })
fs.mkdirSync(incoming, { recursive: true })
fs.cpSync(unpacked, path.join(incoming, 'app'), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })
fs.copyFileSync(source, path.join(incoming, 'Forsage-portable.exe'))
const files = {}
for (const rel of listFiles(path.join(incoming, 'app')).filter(file => file !== 'forsage-portable.json')) {
  files[rel] = sha256(path.join(incoming, 'app', rel))
  if (files[rel] !== sha256(path.join(unpacked, rel))) throw new Error('Копія не збіглася: ' + rel)
}
if (sha256(path.join(incoming, 'Forsage-portable.exe')) !== expectedHash) throw new Error('Копія portable-EXE не збіглася')
fs.rmSync(stage, { recursive: true, force: true })
fs.renameSync(incoming, stage)
const manifest = { protocol: 1, releaseId: buildInfo.releaseId, files, portableSha256: expectedHash, portableDestination: path.resolve(portableDestination), stagedAt: new Date().toISOString() }
fs.writeFileSync(path.join(stage, 'manifest.json.partial'), JSON.stringify(manifest))
fs.renameSync(path.join(stage, 'manifest.json.partial'), path.join(stage, 'manifest.json'))
console.log('staged', JSON.stringify({ releaseId: manifest.releaseId, files: Object.keys(files).length, stage, portableSha256: expectedHash }))
console.log('Каса поставить цю версію сама при наступному запуску (вікно «Оновлення програми…»). Закривати її зараз не треба.')
