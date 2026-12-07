// 30.11.2026: перше справжнє «оновлення при перезапуску» на головній касі не встановилось:
//   «ENOENT,  not found in …\updates\main-till\app\resources\app.asar».
// Причина: усередині Electron звичайний модуль fs сприймає файл *.asar як теку (архів), тож прочитати чи скопіювати
// сам файл app.asar ним не можна. Тести йшли під звичайним Node й цього не бачили.
// Ця перевірка запускає крок «звірити й скопіювати нову версію» ПІД ELECTRON (як на касі) зі справжнім asar-архівом.
//   pnpm --filter desktop exec cross-env ELECTRON_RUN_AS_NODE=1 electron scripts/main-till-update-electron-smoke.cjs
// Потрібна зібрана каса (apps/desktop/dist). Робочих тек програми не чіпає: усе в тимчасовій теці.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const os = require('node:os')
const path = require('node:path')

assert.ok(process.versions.electron, 'запускати під Electron (ELECTRON_RUN_AS_NODE=1 electron …)')
// Власні дії перевірки — звичайною файловою системою, щоб вони самі не спіткнулись об asar.
const plain = require('original-fs')
const { prepareMainTillSwap, mainTillPaths } = require('../dist/updates/mainTillUpdate.js')

const sha = file => createHash('sha256').update(plain.readFileSync(file)).digest('hex')

;(async () => {
  const root = plain.mkdtempSync(path.join(os.tmpdir(), 'forsage-main-till-asar-'))
  try {
    const paths = mainTillPaths(root)
    const resources = path.join(paths.stagedApp, 'resources')
    plain.mkdirSync(resources, { recursive: true })
    // Справжній asar-архів (той, що йде з Electron) під іменем app.asar — як у підготовленій теці каси.
    const realAsar = path.join(path.dirname(process.execPath), 'resources', 'default_app.asar')
    assert.ok(plain.existsSync(realAsar), 'немає default_app.asar поруч з electron.exe')
    plain.copyFileSync(realAsar, path.join(resources, 'app.asar'))
    plain.writeFileSync(path.join(paths.stagedApp, 'Forsage.exe'), 'not a real program s')
    plain.writeFileSync(path.join(resources, 'elevate.exe'), 'helper s')
    const files = {}
    for (const file of ['Forsage.exe', path.join('resources', 'app.asar'), path.join('resources', 'elevate.exe')]) files[file] = sha(path.join(paths.stagedApp, file))
    const manifest = { protocol: 1, releaseId: '20261130T120000-aaaaaaaaaaaa', files, portableSha256: 'a'.repeat(64),
      portableDestination: path.join(root, 'Forsage-portable.exe'), stagedAt: new Date().toISOString() }

    const steps = []
    await prepareMainTillSwap(manifest, root, (fraction, text) => { steps.push(text) })

    // Скопійовано як ФАЙЛ, байт у байт, а не розгорнуто як теку.
    const copied = path.join(paths.pending, 'resources', 'app.asar')
    assert.equal(plain.statSync(copied).isFile(), true, 'app.asar у новій теці — файл')
    assert.equal(sha(copied), files[path.join('resources', 'app.asar')], 'app.asar скопійовано без змін')
    assert.equal(sha(path.join(paths.pending, 'Forsage.exe')), files['Forsage.exe'])
    assert.deepEqual(plain.readdirSync(path.join(paths.pending, 'resources')).sort(), ['app.asar', 'elevate.exe'])
    assert.equal(JSON.parse(plain.readFileSync(path.join(paths.pending, 'forsage-portable.json'), 'utf8')).portableExecutable, manifest.portableDestination)
    assert.ok(steps.includes('Перевіряю копію…'))

    // Пошкоджений архів помічаємо, а не ставимо.
    plain.appendFileSync(path.join(resources, 'app.asar'), 'x')
    await assert.rejects(prepareMainTillSwap(manifest, root), /Файл оновлення пошкоджено: resources.app\.asar/)

    // Те саме для ПК менеджера: запущений portable копіює розпаковану програму (з app.asar) у постійну теку.
    const { installManagerAppFolder, managerFolderPaths } = require('../dist/updates/managerAppFolder.js')
    const managerRoot = path.join(root, 'manager-pc')
    const extracted = path.join(root, 'extracted')
    plain.mkdirSync(path.join(extracted, 'resources'), { recursive: true })
    plain.copyFileSync(realAsar, path.join(extracted, 'resources', 'app.asar'))
    plain.writeFileSync(path.join(extracted, 'Forsage.exe'), 'not a real program s')
    const portable = path.join(root, 'Forsage-0.1.0-portable.exe')
    plain.writeFileSync(portable, 'portable s')
    const installed = await installManagerAppFolder({ extractedDir: extracted, portableExecutable: portable, releaseId: '20261130T120000-aaaaaaaaaaaa', localAppData: managerRoot })
    assert.equal(installed.state, 'installed')
    const managerAsar = path.join(managerFolderPaths(managerRoot).appDir, 'resources', 'app.asar')
    assert.equal(plain.statSync(managerAsar).isFile(), true, 'ПК менеджера: app.asar — файл, а не розгорнута тека')
    assert.equal(sha(managerAsar), sha(realAsar), 'ПК менеджера: app.asar скопійовано без змін')

    // 07.12.2026: каса бере нову версію з хмари (mainTillCloudUpdate.ts) — шматки стиснутого app.asar збираються в
    // ФАЙЛ app.asar підготовленої теки, і та сама установка при відкритті його приймає.
    const zlib = require('node:zlib')
    const { stageMainTillFromCloud } = require('../dist/updates/mainTillCloudUpdate.js')
    const { CloudPartStore } = require('../dist/updates/cloudRelease.js')
    const cloudRoot = path.join(root, 'cloud-till')
    const releaseId = '20261208T090000-bbbbbbbbbbbb'
    const objects = new Map()
    const cloudFile = (relative, data, gzip) => {
      const stored = gzip ? zlib.gzipSync(data) : data
      const parts = []
      for (let offset = 0; offset < stored.length; offset += 512 * 1024) {
        const chunk = stored.subarray(offset, offset + 512 * 1024)
        const hash = createHash('sha256').update(chunk).digest('hex')
        objects.set(`releases/${releaseId}/${hash}.bin`, chunk)
        parts.push({ key: `releases/${releaseId}/${hash}.bin`, sha256: hash, size: chunk.length })
      }
      return { path: relative, sha256: createHash('sha256').update(data).digest('hex'), size: data.length, gzip, parts }
    }
    const asarData = plain.readFileSync(realAsar)
    const cloudManifest = { protocol: 1, releaseId, createdAt: new Date().toISOString(), sourceCommit: null, partBytes: 512 * 1024,
      portable: cloudFile('Forsage-portable.exe', Buffer.from('MZ portable s'), false),
      app: [cloudFile('Forsage.exe', Buffer.from('MZ app s'), true), cloudFile('resources/app.asar', asarData, true)] }
    const fakeFetch = async url => {
      const data = objects.get(url.split('/forsage-releases/')[1])
      return data ? { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) } : { ok: false, status: 400, arrayBuffer: async () => new ArrayBuffer(0) }
    }
    await stageMainTillFromCloud({ localAppData: cloudRoot, manifest: cloudManifest, portableDestination: path.join(root, 'till-portable.exe'),
      parts: new CloudPartStore({ supabaseUrl: 'https://example.supabase.co', directory: path.join(cloudRoot, 'parts'), fetch: fakeFetch }) })
    const cloudPaths = mainTillPaths(cloudRoot)
    const cloudAsar = path.join(cloudPaths.stagedApp, 'resources', 'app.asar')
    assert.equal(plain.statSync(cloudAsar).isFile(), true, 'з хмари: app.asar — файл')
    assert.equal(sha(cloudAsar), sha(realAsar), 'з хмари: app.asar зібрано без змін')
    const stagedManifest = JSON.parse(plain.readFileSync(cloudPaths.manifest, 'utf8'))
    await prepareMainTillSwap(stagedManifest, cloudRoot)
    assert.equal(sha(path.join(cloudPaths.pending, 'resources', 'app.asar')), sha(realAsar), 'з хмари: установка при відкритті приймає версію')
    console.log(JSON.stringify({ passed: true, electron: process.versions.electron, asarBytes: plain.statSync(realAsar).size }))
  } finally {
    // Electron може ще тримати відкритим архів, який сам розкрив (до виправлення) — прибирання не має ховати справжню помилку.
    try { plain.rmSync(root, { recursive: true, force: true }) } catch { /* тимчасова тека лишиться в %TEMP% */ }
  }
})().catch(error => { console.error('FAIL:', error && error.message ? error.message : error); process.exit(1) })
