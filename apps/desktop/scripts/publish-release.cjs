#!/usr/bin/env node
/**
 * 07.12.2026 (власник: «обновления чтоб прилетали на все ПК через сервер Supabase»). ПУБЛІКУЄ зібрану версію в хмару —
 * усі ПК (каса, ПК менеджера, інші) самі її беруть (apps/desktop/src/updates/cloudRelease.ts). Лише на слово власника.
 *
 *   node apps/desktop/scripts/publish-release.cjs <sha256-нового-exe> --env <шлях до server/.env> [--dry-run]
 *
 * 1) звіряє release/staged/Forsage-0.1.0-portable.exe із SHA-256, build-info (без змінених файлів), теку win-unpacked;
 * 2) репетиції на копії бази — ті самі, що в stage-main-till.cjs (пропускає, якщо stage-main-till.cjs цю саму збірку
 *    вже підготував або каса її вже поставила);
 * 3) ключ підпису (release-key.cjs) має збігатися з відкритим ключем у збірці (src/updates/releaseKey.ts і dist);
 * 4) ділить файли на шматки по 2 МБ (тека програми — стиснута gzip), підписує перелік, складає все в
 *    release/cloud/<випуск> і звіряє;
 * 5) завантажує шматки в сховище forsage-releases (наявні — пропускає), потім перелік випуску й останнім — latest.json;
 * 6) перевіряє опубліковане: latest.json відкривається відкритим ключем, кожен шматок завантажується й збігається.
 * Службовий ключ Supabase береться з файлу --env і нікуди не виводиться. Старішу версію поверх новішої не публікує.
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const { sha256: fileSha256 } = require('./install-release.cjs')
const { loadReleasePrivateKey, publicKeyText } = require('./release-key.cjs')

const BUCKET = 'forsage-releases'
const PART_BYTES = 2 * 1024 * 1024
const RELEASE_ID = /^\d{8}T\d{6}-[a-f0-9]{12}$/
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex')

function listFiles(root, relative = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const rel = path.join(relative, entry.name)
    if (entry.isSymbolicLink()) throw new Error('Посилання в теці збірки не дозволені: ' + rel)
    if (entry.isDirectory()) listFiles(root, rel, out)
    else if (entry.isFile()) out.push(rel)
  }
  return out
}

/** Шматки одного файлу: кожен записується в outDir/<sha256>.bin (однакові шматки — один файл). */
function splitIntoParts(data, releaseId, outDir, partBytes = PART_BYTES) {
  const parts = []
  for (let offset = 0; offset < data.length; offset += partBytes) {
    const chunk = data.subarray(offset, offset + partBytes)
    const hash = sha256(chunk)
    const target = path.join(outDir, hash + '.bin')
    if (!fs.existsSync(target)) fs.writeFileSync(target, chunk)
    parts.push({ key: `releases/${releaseId}/${hash}.bin`, sha256: hash, size: chunk.length })
  }
  return parts
}

/**
 * Перелік версії (формат — CloudManifest у cloudRelease.ts) і шматки в outDir. Порожній файл стискається (gzip
 * порожнього вмісту — непорожній), тому кожен файл теки має хоча б один шматок.
 */
function buildCloudRelease({ releaseId, createdAt, sourceCommit, portablePath, unpackedDir, outDir, partBytes = PART_BYTES }) {
  if (!RELEASE_ID.test(releaseId)) throw new Error('Неправильний номер випуску: ' + releaseId)
  fs.mkdirSync(outDir, { recursive: true })
  const portableData = fs.readFileSync(portablePath)
  const portable = { path: 'Forsage-portable.exe', sha256: sha256(portableData), size: portableData.length, gzip: false, parts: splitIntoParts(portableData, releaseId, outDir, partBytes) }
  const app = listFiles(unpackedDir).filter(file => file !== 'forsage-portable.json').sort().map(rel => {
    const data = fs.readFileSync(path.join(unpackedDir, rel))
    const packed = zlib.gzipSync(data, { level: 9 })
    return { path: rel.split(path.sep).join('/'), sha256: sha256(data), size: data.length, gzip: true, parts: splitIntoParts(packed, releaseId, outDir, partBytes) }
  })
  return { protocol: 1, releaseId, createdAt, sourceCommit: sourceCommit || null, partBytes, portable, app }
}

function keyIdOf(publicKeyBase64) { return sha256(Buffer.from(publicKeyBase64, 'base64')).slice(0, 16) }

function signCloudManifest(manifest, privateKey) {
  const payload = JSON.stringify(manifest)
  return { protocol: 1, keyId: keyIdOf(publicKeyText(privateKey)), payload, signature: crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('base64') }
}

function readEnvFile(file) {
  const text = fs.readFileSync(file, 'utf8')
  const value = name => ((text.match(new RegExp('^' + name + '=(.*)$', 'm')) || [])[1] || '').trim().replace(/^["']|["']$/g, '')
  return { url: value('SUPABASE_URL').replace(/\/$/, ''), key: value('SUPABASE_SERVICE_KEY') || value('SUPABASE_SERVICE_ROLE_KEY') }
}

module.exports = { buildCloudRelease, signCloudManifest, splitIntoParts, keyIdOf, PART_BYTES }

async function withRetry(label, work) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await work() } catch (error) {
      if (attempt >= 4) throw new Error(label + ': ' + (error instanceof Error ? error.message : String(error)))
      await new Promise(resolve => setTimeout(resolve, attempt * 3000))
    }
  }
}

async function main() {
  const args = process.argv.slice(2)
  const expectedHash = args[0]
  const envFile = args[args.indexOf('--env') + 1]
  const dryRun = args.includes('--dry-run')
  if (!/^[0-9a-f]{64}$/.test(expectedHash ?? '') || (!dryRun && (args.indexOf('--env') < 0 || !envFile))) {
    console.error('Використання: node apps/desktop/scripts/publish-release.cjs <sha256> --env <шлях до server/.env> [--dry-run]')
    process.exit(2)
  }
  const desktopRoot = path.resolve(__dirname, '..')
  const source = path.join(desktopRoot, 'release', 'staged', 'Forsage-0.1.0-portable.exe')
  const unpacked = path.join(desktopRoot, 'release', 'staged', 'win-unpacked')
  if (fileSha256(source) !== expectedHash) { console.error('Хеш зібраного EXE не збігається з очікуваним — нічого не опубліковано.'); process.exit(1) }
  const buildInfo = JSON.parse(fs.readFileSync(path.join(desktopRoot, 'dist', 'build-info.json'), 'utf8'))
  if (!RELEASE_ID.test(buildInfo.releaseId ?? '') || buildInfo.sourceDirty !== false) { console.error('build-info: немає збірки або вихідний код змінений (sourceDirty) — нічого не опубліковано.'); process.exit(1) }
  for (const required of ['Forsage.exe', path.join('resources', 'app.asar')]) {
    if (!fs.existsSync(path.join(unpacked, required))) { console.error('Неповна тека win-unpacked: ' + required); process.exit(1) }
  }

  // Ключ: закритий на цьому ПК = відкритий у коді й у зібраній програмі.
  const privateKey = loadReleasePrivateKey()
  if (!privateKey) { console.error('На цьому ПК немає ключа підпису (node apps/desktop/scripts/release-key.cjs).'); process.exit(1) }
  const embedded = (fs.readFileSync(path.join(desktopRoot, 'src', 'updates', 'releaseKey.ts'), 'utf8').match(/RELEASE_PUBLIC_KEY = '([^']+)'/) || [])[1]
  const built = fs.readFileSync(path.join(desktopRoot, 'dist', 'updates', 'releaseKey.js'), 'utf8')
  if (!embedded || embedded !== publicKeyText(privateKey) || !built.includes(embedded)) { console.error('Ключ підпису не збігається з ключем у збірці — нічого не опубліковано.'); process.exit(1) }

  // Репетиції: stage-main-till.cjs їх уже пройшов для цієї збірки, або каса її вже поставила — інакше проганяємо тут.
  const ownerRoot = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Forsage') : null
  const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
  const staged = ownerRoot ? readJson(path.join(ownerRoot, 'updates', 'main-till', 'manifest.json')) : null
  const result = ownerRoot ? readJson(path.join(ownerRoot, 'updates', 'main-till', 'result.json')) : null
  const rehearsed = (staged?.releaseId === buildInfo.releaseId && staged?.portableSha256 === expectedHash) || (result?.releaseId === buildInfo.releaseId && result?.state === 'installed')
  if (rehearsed) console.log('rehearsal', 'skipped', 'цю збірку вже перевірено stage-main-till.cjs або поставлено на касі')
  else if (ownerRoot) {
    const { runInstallRehearsal, runExeRehearsal } = require('./install-rehearsal.cjs')
    const rehearsal = runInstallRehearsal({ repoRoot: path.resolve(desktopRoot, '../..'), dataRoot: ownerRoot })
    console.log('rehearsal', rehearsal.status, rehearsal.reason ?? '')
    if (rehearsal.status === 'failed') { console.error('Не опубліковано: репетиція на копії бази не пройшла.'); process.exit(4) }
    const started = runExeRehearsal({ exe: source, dataRoot: ownerRoot })
    console.log('exe-rehearsal', started.status, started.reason ?? '')
    if (started.status === 'failed') { console.error('Не опубліковано: нова програма не запустилась на копії бази.'); process.exit(4) }
  }

  const outDir = path.join(desktopRoot, 'release', 'cloud', buildInfo.releaseId)
  const manifest = buildCloudRelease({ releaseId: buildInfo.releaseId, createdAt: new Date().toISOString(), sourceCommit: buildInfo.sourceCommit,
    portablePath: source, unpackedDir: unpacked, outDir })
  if (manifest.portable.sha256 !== expectedHash) throw new Error('portable-EXE змінився під час підготовки')
  const envelope = signCloudManifest(manifest, privateKey)
  if (!crypto.verify(null, Buffer.from(envelope.payload, 'utf8'), crypto.createPublicKey({ key: Buffer.from(embedded, 'base64'), format: 'der', type: 'spki' }), Buffer.from(envelope.signature, 'base64'))) throw new Error('Підпис не перевіряється відкритим ключем')
  const parts = new Map()
  for (const file of [manifest.portable, ...manifest.app]) for (const part of file.parts) parts.set(part.key, part)
  for (const part of parts.values()) if (fileSha256(path.join(outDir, part.sha256 + '.bin')) !== part.sha256) throw new Error('Шматок пошкоджено: ' + part.key)
  fs.writeFileSync(path.join(outDir, 'release.json'), JSON.stringify(envelope))
  const totalBytes = [...parts.values()].reduce((sum, part) => sum + part.size, 0)
  console.log('prepared', JSON.stringify({ releaseId: manifest.releaseId, files: manifest.app.length, parts: parts.size, megabytes: Math.round(totalBytes / 1048576), outDir }))
  if (dryRun) { console.log('dry-run: у хмару нічого не завантажено.'); return }

  const { url, key } = readEnvFile(envFile)
  if (!/^https:\/\//.test(url) || !key) { console.error('У файлі --env немає SUPABASE_URL або службового ключа.'); process.exit(2) }
  const auth = { authorization: 'Bearer ' + key, apikey: key }
  const publicUrl = objectKey => `${url}/storage/v1/object/public/${BUCKET}/${objectKey}`
  // Старішу версію поверх новішої не публікуємо.
  const current = await fetch(publicUrl('latest.json') + '?t=' + Date.now(), { cache: 'no-store' })
  if (current.ok) {
    const previous = JSON.parse(JSON.parse(await current.text()).payload)
    if (String(previous.releaseId).slice(0, 15) > manifest.releaseId.slice(0, 15) && !args.includes('--force')) { console.error('У хмарі вже новіша версія ' + previous.releaseId + ' — нічого не опубліковано.'); process.exit(3) }
  }
  const upload = (objectKey, body, contentType, cacheControl) => withRetry('Завантаження ' + objectKey, async () => {
    const response = await fetch(`${url}/storage/v1/object/${BUCKET}/${objectKey}`, { method: 'POST', body,
      headers: { ...auth, 'content-type': contentType, 'x-upsert': 'true', 'cache-control': cacheControl } })
    if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + (await response.text()).slice(0, 200))
  })
  let uploaded = 0, skipped = 0
  for (const part of parts.values()) {
    const head = await fetch(publicUrl(part.key), { method: 'HEAD' }).catch(() => null)
    if (head?.ok && Number(head.headers.get('content-length')) === part.size) { skipped += 1; continue }
    await upload(part.key, fs.readFileSync(path.join(outDir, part.sha256 + '.bin')), 'application/octet-stream', 'max-age=31536000')
    uploaded += 1
    if (uploaded % 25 === 0) console.log('uploaded', uploaded, 'of', parts.size - skipped)
  }
  console.log('parts', JSON.stringify({ uploaded, skipped }))
  await upload(`releases/${manifest.releaseId}/release.json`, JSON.stringify(envelope), 'application/json', 'max-age=31536000')
  await upload('latest.json', JSON.stringify(envelope), 'application/json', 'max-age=30')

  // Перевірка опублікованого — так, як її робитиме програма.
  const live = await fetch(publicUrl('latest.json') + '?t=' + Date.now(), { cache: 'no-store' })
  if (!live.ok || (await live.text()) !== JSON.stringify(envelope)) throw new Error('latest.json у хмарі не збігся з опублікованим')
  let verified = 0
  for (const part of parts.values()) {
    const data = await withRetry('Перевірка ' + part.key, async () => {
      const response = await fetch(publicUrl(part.key))
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return Buffer.from(await response.arrayBuffer())
    })
    if (data.length !== part.size || sha256(data) !== part.sha256) throw new Error('Опублікований шматок не збігся: ' + part.key)
    verified += 1
  }
  console.log('published', JSON.stringify({ releaseId: manifest.releaseId, portableSha256: expectedHash, verifiedParts: verified }))
  console.log('Усі ПК візьмуть цю версію самі: каса — при наступному відкритті, інші — після закриття або «Оновити зараз».')
}

if (require.main === module) main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1) })
