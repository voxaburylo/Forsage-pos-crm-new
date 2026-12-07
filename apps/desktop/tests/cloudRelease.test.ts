import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CloudPartStore, cloudPartsDirectory, createCloudPortableTransport, fetchCloudManifest, openCloudEnvelope, RELEASE_BUCKET, type CloudManifest, type FetchLike } from '../src/updates/cloudRelease'
import { mainTillCloudDecision, stageMainTillFromCloud } from '../src/updates/mainTillCloudUpdate'
import { mainTillPaths, prepareMainTillSwap, readStagedMainTill, validManifest } from '../src/updates/mainTillUpdate'
import { ManagerUpdateClient } from '../src/updates/managerUpdateClient'
import { downloadPortableUpdate } from '../src/updates/portableUpdate'
import { RELEASE_PUBLIC_KEY } from '../src/updates/releaseKey'

// 07.12.2026 (власник: «обновления чтоб прилетали на все ПК через сервер Supabase… после входа программа обновлялась»).
// Версія в хмарі: шматки + підписаний перелік. Програма ставить лише підписане ключем власника й звірене за SHA-256.
const publish = createRequire(import.meta.url)('../scripts/publish-release.cjs') as {
  buildCloudRelease: (input: { releaseId: string; createdAt: string; sourceCommit: string | null; portablePath: string; unpackedDir: string; outDir: string; partBytes?: number }) => CloudManifest
  signCloudManifest: (manifest: CloudManifest, key: KeyObject) => { protocol: 1; keyId: string; payload: string; signature: string }
}
const releaseKeyScript = createRequire(import.meta.url)('../scripts/release-key.cjs') as { publicKeyText: (key: KeyObject) => string }

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const CURRENT = '20261207T075053-2bdbb74a0fef'
const NEXT = '20261208T090000-aaaaaaaaaaaa'
const URL_BASE = 'https://example.supabase.co'
const PART = 512 * 1024

function keys() {
  const pair = generateKeyPairSync('ed25519')
  return { privateKey: pair.privateKey, publicKey: releaseKeyScript.publicKeyText(pair.privateKey) }
}

/** Зібрана «версія»: portable більший за кілька шматків, тека з app.asar, пробілом і літерою s у назвах. */
function release(releaseId = NEXT) {
  const root = mkdtempSync(path.join(tmpdir(), 'forsage-cloud-')); roots.push(root)
  const unpacked = path.join(root, 'win-unpacked')
  const files: Record<string, Buffer> = {
    'Forsage.exe': Buffer.from('MZ-app-' + 'x'.repeat(3000)),
    [path.join('resources', 'app.asar')]: Buffer.alloc(PART * 2 + 777, 7),
    [path.join('locales', 'uk s.pak')]: Buffer.from('pak sss'),
    'forsage-portable.json': Buffer.from('{"portableExecutable":"C:/old.exe"}'),
  }
  for (const [file, data] of Object.entries(files)) { mkdirSync(path.dirname(path.join(unpacked, file)), { recursive: true }); writeFileSync(path.join(unpacked, file), data) }
  // Різний вміст кожного шматка (однакові шматки зберігаються одним файлом — це окремий випадок).
  const portable = Buffer.concat([Buffer.from('MZ'), Buffer.from(Array.from({ length: PART * 3 + 1234 }, (_, i) => i % 251))])
  const portablePath = path.join(root, 'Forsage-0.1.0-portable.exe')
  writeFileSync(portablePath, portable)
  const outDir = path.join(root, 'cloud')
  const manifest = publish.buildCloudRelease({ releaseId, createdAt: '2026-12-08T09:00:00.000Z', sourceCommit: 'abc', portablePath, unpackedDir: unpacked, outDir, partBytes: PART })
  return { root, unpacked, files, portable, outDir, manifest }
}

/** Відкрите сховище: latest.json і шматки з теки outDir; лічить запити. */
function storage(outDir: string, envelope: unknown, broken: Set<string> = new Set()) {
  const requests: string[] = []
  const fetchImpl: FetchLike = async url => {
    requests.push(url)
    const prefix = `${URL_BASE}/storage/v1/object/public/${RELEASE_BUCKET}/`
    const key = url.slice(prefix.length).split('?')[0]
    const body = key === 'latest.json' ? Buffer.from(JSON.stringify(envelope))
      : existsSync(path.join(outDir, path.basename(key))) ? readFileSync(path.join(outDir, path.basename(key))) : null
    if (!url.startsWith(prefix) || !body) return { ok: false, status: 400, arrayBuffer: async () => new ArrayBuffer(0) }
    const data = broken.has(key) ? Buffer.from(body).fill(0, 0, 1) : body
    return { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer }
  }
  return { fetchImpl, requests }
}

describe('a signed cloud release', () => {
  it('opens only with the owner key and only unchanged', () => {
    const k = keys(), r = release()
    const envelope = publish.signCloudManifest(r.manifest, k.privateKey)
    const opened = openCloudEnvelope(envelope, k.publicKey)
    expect(opened.releaseId).toBe(NEXT)
    expect(opened.app.map(file => file.path).sort()).toEqual(['Forsage.exe', 'locales/uk s.pak', 'resources/app.asar'])
    expect(opened.portable.parts).toHaveLength(4)
    // Чужий ключ, змінений перелік, підпис від іншого переліку — не відкриваються.
    expect(() => openCloudEnvelope(envelope, keys().publicKey)).toThrow(/іншим ключем/)
    const other = keys()
    expect(() => openCloudEnvelope({ ...publish.signCloudManifest(r.manifest, other.privateKey), keyId: envelope.keyId }, k.publicKey)).toThrow(/Підпис/)
    const tampered = JSON.parse(envelope.payload) as CloudManifest
    tampered.portable.sha256 = hash('evil')
    expect(() => openCloudEnvelope({ ...envelope, payload: JSON.stringify(tampered) }, k.publicKey)).toThrow(/Підпис/)
  })

  it('rejects signed lists with unsafe paths, foreign part keys or a missing app.asar', () => {
    const k = keys(), r = release()
    const sign = (change: (m: CloudManifest) => void) => {
      const copy = JSON.parse(JSON.stringify(r.manifest)) as CloudManifest
      change(copy)
      return publish.signCloudManifest(copy, k.privateKey)
    }
    expect(() => openCloudEnvelope(sign(m => { m.app[0]!.path = '../evil.exe' }), k.publicKey)).toThrow()
    expect(() => openCloudEnvelope(sign(m => { m.app[0]!.path = 'C:/evil.exe' }), k.publicKey)).toThrow()
    expect(() => openCloudEnvelope(sign(m => { m.app[0]!.parts[0]!.key = 'releases/other/' + m.app[0]!.parts[0]!.sha256 + '.bin' }), k.publicKey)).toThrow()
    expect(() => openCloudEnvelope(sign(m => { m.app = m.app.filter(file => file.path !== 'resources/app.asar') }), k.publicKey)).toThrow(/неповний/)
    expect(() => openCloudEnvelope(sign(m => { m.portable.parts[0]!.size -= 1 }), k.publicKey)).toThrow()
  })

  it('the key in the program is the owner key the publish script checks', () => {
    expect(Buffer.from(RELEASE_PUBLIC_KEY, 'base64')).toHaveLength(44)
    const script = readFileSync(path.join(__dirname, '..', 'scripts', 'publish-release.cjs'), 'utf8')
    expect(script).toContain("RELEASE_PUBLIC_KEY = '([^']+)'")
  })
})

describe('manager PC takes the portable program from the cloud', () => {
  function local(r: ReturnType<typeof release>) {
    const localAppData = path.join(r.root, 'Local')
    mkdirSync(localAppData, { recursive: true })
    return localAppData
  }

  it('downloads, checks every part and keeps parts on disk for a resumed download', async () => {
    const k = keys(), r = release()
    const envelope = publish.signCloudManifest(r.manifest, k.privateKey)
    const localAppData = local(r)
    const first = storage(r.outDir, envelope, new Set([r.manifest.portable.parts[2]!.key]))
    const transport = (fetchImpl: FetchLike) => createCloudPortableTransport({
      manifest: () => fetchCloudManifest({ supabaseUrl: URL_BASE, fetch: fetchImpl, publicKey: k.publicKey }),
      parts: new CloudPartStore({ supabaseUrl: URL_BASE, directory: cloudPartsDirectory(localAppData), fetch: fetchImpl }) })
    // Зіпсований шматок у сховищі: нічого не ставиться, а два цілі шматки вже лежать на диску.
    await expect(downloadPortableUpdate({ localAppData, currentReleaseId: CURRENT, transport: transport(first.fetchImpl) })).rejects.toThrow(/пошкоджено/)
    expect(readdirSync(cloudPartsDirectory(localAppData))).toHaveLength(2)
    const second = storage(r.outDir, envelope)
    const result = await downloadPortableUpdate({ localAppData, currentReleaseId: CURRENT, transport: transport(second.fetchImpl) })
    expect(result.state).toBe('ready')
    if (result.state !== 'ready') return
    expect(readFileSync(result.update.filePath).equals(r.portable)).toBe(true)
    // Друга спроба не качала заново шматки, що вже були на диску.
    expect(second.requests.filter(url => !url.includes('latest.json'))).toHaveLength(2)
    // Ця сама версія — «новішої немає».
    expect(await downloadPortableUpdate({ localAppData, currentReleaseId: NEXT, transport: transport(second.fetchImpl) })).toEqual({ state: 'current' })
  })

  it('tries the main PC first, then the cloud; reports a plain error only when neither answered', async () => {
    const k = keys(), r = release()
    const envelope = publish.signCloudManifest(r.manifest, k.privateKey)
    const localAppData = local(r)
    const portableFile = path.join(r.root, 'Manager', 'Forsage.exe')
    mkdirSync(path.dirname(portableFile), { recursive: true }); writeFileSync(portableFile, Buffer.from('MZ-old'))
    const events: string[] = []
    const make = (fetchImpl: FetchLike, lan: 'current' | 'offline') => new ManagerUpdateClient({
      packaged: true, releaseId: CURRENT, env: { LOCALAPPDATA: localAppData, PORTABLE_EXECUTABLE_FILE: portableFile }, execPath: path.join(r.root, 'tmp', 'Forsage.exe'),
      isClient: () => true, busy: () => false, record: event => events.push(event),
      session: () => ({ id: 'u', tenant_id: 't', role: 'manager' }) as never,
      network: () => ({
        requestUpdateMetadata: async () => { if (lan === 'offline') throw Error('головний ПК не відповів'); return { protocol: 1, releaseId: CURRENT, sha256: hash('MZ-old'), size: 6 } },
        requestUpdateChunk: async () => { throw Error('не потрібно') },
      }) as never,
      cloud: signal => createCloudPortableTransport({
        manifest: () => fetchCloudManifest({ supabaseUrl: URL_BASE, fetch: fetchImpl, publicKey: k.publicKey, signal }),
        parts: new CloudPartStore({ supabaseUrl: URL_BASE, directory: cloudPartsDirectory(localAppData), fetch: fetchImpl, signal }) }),
    })
    const both = make(async () => ({ ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) }), 'offline')
    await both.check()
    expect(both.report().error).toMatch(/головний ПК: головний ПК не відповів; хмара: Хмара відповіла 503/)
    expect(both.stagedReleaseId()).toBeNull()
    const current = make(async () => ({ ok: false, status: 400, arrayBuffer: async () => new ArrayBuffer(0) }), 'current')
    await current.check()
    expect(current.report().error).toBeNull()
    const cloud = make(storage(r.outDir, envelope).fetchImpl, 'current')
    await cloud.check()
    expect(cloud.stagedReleaseId()).toBe(NEXT)
    expect(cloud.report().source).toBe('cloud')
    expect(events).toContain('lan-update-ready')
  })
})

describe('main till prepares the cloud version for the next opening', () => {
  function till(r: ReturnType<typeof release>) {
    const localAppData = path.join(r.root, 'Local')
    const p = mainTillPaths(localAppData)
    mkdirSync(p.appDir, { recursive: true }); writeFileSync(path.join(p.appDir, 'Forsage.exe'), 'MZ-old')
    const portableDestination = path.join(r.root, 'Desktop', 'Forsage-0.1.0-portable.exe')
    return { localAppData, p, portableDestination }
  }

  it('stages exactly the signed files; the till installs them at start as before', async () => {
    const k = keys(), r = release()
    const envelope = publish.signCloudManifest(r.manifest, k.privateKey)
    const t = till(r)
    const s = storage(r.outDir, envelope)
    const manifest = await fetchCloudManifest({ supabaseUrl: URL_BASE, fetch: s.fetchImpl, publicKey: k.publicKey })
    expect(mainTillCloudDecision({ localAppData: t.localAppData, manifest, currentReleaseId: CURRENT })).toBe('download')
    expect(mainTillCloudDecision({ localAppData: t.localAppData, manifest, currentReleaseId: NEXT })).toBe('current')
    await stageMainTillFromCloud({ localAppData: t.localAppData, manifest, portableDestination: t.portableDestination,
      parts: new CloudPartStore({ supabaseUrl: URL_BASE, directory: cloudPartsDirectory(t.localAppData), fetch: s.fetchImpl }) })
    const staged = validManifest(JSON.parse(readFileSync(t.p.manifest, 'utf8')))
    expect(staged?.releaseId).toBe(NEXT)
    expect(staged?.portableDestination).toBe(path.resolve(t.portableDestination))
    // Покажчик forsage-portable.json зі збірки не переноситься (його пише сама установка).
    expect(Object.keys(staged!.files).sort()).toEqual(['Forsage.exe', path.join('locales', 'uk s.pak'), path.join('resources', 'app.asar')].sort())
    for (const [file, data] of Object.entries(r.files)) if (file !== 'forsage-portable.json') expect(readFileSync(path.join(t.p.stagedApp, file)).equals(data)).toBe(true)
    expect(readFileSync(t.p.stagedPortable).equals(r.portable)).toBe(true)
    expect(readStagedMainTill({ localAppData: t.localAppData, execPath: path.join(t.p.appDir, 'Forsage.exe'), currentReleaseId: CURRENT, env: {} })?.releaseId).toBe(NEXT)
    await prepareMainTillSwap(staged!, t.localAppData)
    expect(readFileSync(path.join(t.p.pending, 'resources', 'app.asar')).equals(r.files[path.join('resources', 'app.asar')]!)).toBe(true)
    // Уже підготовлено — вдруге не качаємо; невдалу установку не повторюємо.
    expect(mainTillCloudDecision({ localAppData: t.localAppData, manifest, currentReleaseId: CURRENT })).toBe('staged')
    rmSync(t.p.manifest)
    writeFileSync(t.p.result, JSON.stringify({ protocol: 1, releaseId: NEXT, state: 'failed', finishedAt: new Date().toISOString() }))
    expect(mainTillCloudDecision({ localAppData: t.localAppData, manifest, currentReleaseId: CURRENT })).toBe('failed-before')
  })

  it('a damaged part leaves the prepared version untouched', async () => {
    const k = keys(), r = release()
    const envelope = publish.signCloudManifest(r.manifest, k.privateKey)
    const t = till(r)
    mkdirSync(t.p.stage, { recursive: true }); writeFileSync(t.p.manifest, 'earlier')
    const asar = r.manifest.app.find(file => file.path === 'resources/app.asar')!
    const s = storage(r.outDir, envelope, new Set([asar.parts[0]!.key]))
    const manifest = await fetchCloudManifest({ supabaseUrl: URL_BASE, fetch: s.fetchImpl, publicKey: k.publicKey })
    await expect(stageMainTillFromCloud({ localAppData: t.localAppData, manifest, portableDestination: t.portableDestination,
      parts: new CloudPartStore({ supabaseUrl: URL_BASE, directory: null, fetch: s.fetchImpl }) })).rejects.toThrow(/пошкоджено/)
    expect(readFileSync(t.p.manifest, 'utf8')).toBe('earlier')
  })
})
