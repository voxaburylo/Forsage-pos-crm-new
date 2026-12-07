import { createHash, createPublicKey, verify } from 'node:crypto'
import path from 'node:path'
import { RELEASE_PUBLIC_KEY } from './releaseKey'
import { plainFs } from './plainFs'
import { UPDATE_CHUNK_BYTES, type UpdateTransport } from './portableUpdate'

/**
 * 07.12.2026 (власник: «обновления чтоб прилетали на все ПК через сервер Supabase… раз установил программу на все ПК и
 * потом после каждых правок после входа программа обновлялась»).
 *
 * Нова версія лежить у відкритому сховищі Supabase `forsage-releases` (окремо від Vercel — його призупинено до 06.01):
 *  - releases/<випуск>/<sha256>.bin — шматки файлів (до 2 МБ: на повільному інтернеті кожен устигає; завантажені
 *    шматки лежать на диску — обірване завантаження продовжується, а не починається з нуля);
 *  - latest.json — ПІДПИСАНИЙ перелік останньої версії: кожен файл програми, його SHA-256 і шматки.
 * Програма бере з хмари лише перелік, підписаний ключем власника (releaseKey.ts), і кожен шматок звіряє з ним.
 * Підмінений файл у сховищі, чужий перелік чи старіша версія не ставляться. Публікує — scripts/publish-release.cjs.
 * Далі працюють наявні шляхи установки: каса — при відкритті (mainTillCloudUpdate.ts → mainTillUpdate.ts),
 * ПК менеджера — portable-EXE після закриття або «Оновити зараз» (managerUpdateClient.ts → portableUpdate.ts).
 */
export const RELEASE_BUCKET = 'forsage-releases'
export const LATEST_OBJECT = 'latest.json'
export const CLOUD_PART_BYTES = 2 * 1024 * 1024
const MAX_PART_BYTES = 16 * 1024 * 1024
const MAX_FILE_BYTES = 1024 * 1024 * 1024
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024
const MAX_ENVELOPE_BYTES = 2 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 2 * 60_000
const RELEASE_ID = /^\d{8}T\d{6}-[a-f0-9]{12}$/
const SHA256 = /^[a-f0-9]{64}$/

export interface CloudPart { key: string; sha256: string; size: number }
/** Файл версії: path — відносний, через «/»; sha256/size — самого файлу; gzip — шматки є стиснутим файлом. */
export interface CloudFile { path: string; sha256: string; size: number; gzip: boolean; parts: CloudPart[] }
export interface CloudManifest {
  protocol: 1
  releaseId: string
  createdAt: string
  sourceCommit: string | null
  partBytes: number
  /** portable-EXE: з нього оновлюються ПК менеджера; у касі він — відкат і джерело для мережі. */
  portable: CloudFile
  /** Тека програми (win-unpacked) — для каси, що працює з постійної теки. */
  app: CloudFile[]
}
export interface CloudEnvelope { protocol: 1; keyId: string; payload: string; signature: string }

export type FetchResponse = { ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }
export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; cache?: 'no-store' }) => Promise<FetchResponse>

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

export function releaseKeyId(publicKey = RELEASE_PUBLIC_KEY): string {
  return sha256(Buffer.from(publicKey, 'base64')).slice(0, 16)
}

/** Відносний шлях файлу програми: лише «/», без «..», дисків і службових символів. */
export function safeReleasePath(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 260 || value.includes('\\') || value.includes(':') || value.startsWith('/')) return false
  if ([...value].some(char => char.charCodeAt(0) < 32)) return false
  return value.split('/').every(part => Boolean(part) && part !== '.' && part !== '..')
}

export function partObjectKey(releaseId: string, partSha256: string): string {
  return `releases/${releaseId}/${partSha256}.bin`
}

function validFile(value: unknown, releaseId: string, partBytes: number, exactParts: boolean): CloudFile {
  const file = value as Partial<CloudFile> | null
  if (!file || !safeReleasePath(file.path) || typeof file.sha256 !== 'string' || !SHA256.test(file.sha256)) throw Error('Перелік версії пошкоджено (файл)')
  if (!Number.isSafeInteger(file.size) || file.size! < 0 || file.size! > MAX_FILE_BYTES || typeof file.gzip !== 'boolean' || !Array.isArray(file.parts) || !file.parts.length || file.parts.length > 4096) throw Error('Перелік версії пошкоджено: ' + file.path)
  let stored = 0
  file.parts.forEach((part, index) => {
    if (!part || typeof part.sha256 !== 'string' || !SHA256.test(part.sha256) || part.key !== partObjectKey(releaseId, part.sha256)) throw Error('Перелік версії пошкоджено (шматок): ' + file.path)
    if (!Number.isSafeInteger(part.size) || part.size < 1 || part.size > MAX_PART_BYTES) throw Error('Перелік версії пошкоджено (розмір шматка): ' + file.path)
    // portable-EXE читається шматками по 512 КБ із будь-якого місця — тому шматки рівні (останній — залишок).
    if (exactParts && index < file.parts!.length - 1 && part.size !== partBytes) throw Error('Перелік версії пошкоджено (поділ): ' + file.path)
    stored += part.size
  })
  if (!file.gzip && stored !== file.size) throw Error('Перелік версії пошкоджено (сума шматків): ' + file.path)
  return { path: file.path, sha256: file.sha256, size: file.size!, gzip: file.gzip, parts: file.parts.map(part => ({ key: part.key, sha256: part.sha256, size: part.size })) }
}

export function validCloudManifest(value: unknown): CloudManifest {
  const m = value as Partial<CloudManifest> | null
  if (!m || m.protocol !== 1 || typeof m.releaseId !== 'string' || !RELEASE_ID.test(m.releaseId) || typeof m.createdAt !== 'string') throw Error('Перелік версії пошкоджено')
  if (!Number.isSafeInteger(m.partBytes) || m.partBytes! < UPDATE_CHUNK_BYTES || m.partBytes! > MAX_PART_BYTES || m.partBytes! % UPDATE_CHUNK_BYTES !== 0) throw Error('Перелік версії пошкоджено (поділ)')
  const portable = validFile(m.portable, m.releaseId, m.partBytes!, true)
  if (portable.path !== 'Forsage-portable.exe' || portable.gzip || portable.size < 2) throw Error('Перелік версії пошкоджено (portable)')
  if (!Array.isArray(m.app) || !m.app.length || m.app.length > 5000) throw Error('Перелік версії пошкоджено (тека програми)')
  const app = m.app.map(file => validFile(file, m.releaseId!, m.partBytes!, false))
  const seen = new Set<string>()
  for (const file of app) {
    const key = file.path.toLowerCase()
    if (seen.has(key) || key === 'forsage-portable.json') throw Error('Перелік версії пошкоджено (повтор): ' + file.path)
    seen.add(key)
  }
  if (!seen.has('forsage.exe') || !seen.has('resources/app.asar')) throw Error('Перелік версії неповний')
  const total = app.reduce((sum, file) => sum + file.size, portable.size)
  if (total > MAX_TOTAL_BYTES) throw Error('Версія завелика')
  return { protocol: 1, releaseId: m.releaseId, createdAt: m.createdAt, sourceCommit: typeof m.sourceCommit === 'string' ? m.sourceCommit.slice(0, 40) : null,
    partBytes: m.partBytes!, portable, app }
}

/** Підписаний перелік → перевірений перелік. Будь-яка невідповідність — помилка, нічого не ставиться. */
export function openCloudEnvelope(value: unknown, publicKey = RELEASE_PUBLIC_KEY): CloudManifest {
  const envelope = value as Partial<CloudEnvelope> | null
  if (!envelope || envelope.protocol !== 1 || typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') throw Error('Перелік версії в хмарі пошкоджено')
  if (envelope.keyId !== releaseKeyId(publicKey)) throw Error('Версію в хмарі підписано іншим ключем — не ставлю')
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })
  if (!verify(null, Buffer.from(envelope.payload, 'utf8'), key, Buffer.from(envelope.signature, 'base64'))) throw Error('Підпис версії в хмарі не збігся — не ставлю')
  return validCloudManifest(JSON.parse(envelope.payload))
}

export function cloudObjectUrl(supabaseUrl: string, key: string): string {
  const base = new URL(supabaseUrl)
  if (base.protocol !== 'https:') throw Error('Адреса хмари має бути https')
  return `${base.origin}/storage/v1/object/public/${RELEASE_BUCKET}/${key}`
}

const defaultFetch: FetchLike = (url, init) => fetch(url, init as RequestInit) as Promise<FetchResponse>

async function getBytes(fetchImpl: FetchLike, url: string, limit: number, signal?: AbortSignal, fresh = false): Promise<Buffer> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const response = await fetchImpl(url, { signal: combined, ...(fresh ? { cache: 'no-store' as const, headers: { 'cache-control': 'no-cache' } } : {}) })
  if (!response.ok) throw Error(response.status === 400 || response.status === 404 ? 'У хмарі немає опублікованої версії' : `Хмара відповіла ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  if (data.byteLength > limit) throw Error('Відповідь хмари завелика')
  return data
}

/** Останній підписаний перелік із хмари (без кешу CDN, щоб нова версія видна одразу). */
export async function fetchCloudManifest(input: { supabaseUrl: string; fetch?: FetchLike; signal?: AbortSignal; publicKey?: string; now?: () => number }): Promise<CloudManifest> {
  const url = cloudObjectUrl(input.supabaseUrl, LATEST_OBJECT) + '?t=' + (input.now ?? Date.now)()
  const data = await getBytes(input.fetch ?? defaultFetch, url, MAX_ENVELOPE_BYTES, input.signal, true)
  let parsed: unknown
  try { parsed = JSON.parse(data.toString('utf8')) } catch { throw Error('Перелік версії в хмарі пошкоджено') }
  return openCloudEnvelope(parsed, input.publicKey)
}

/**
 * Шматок версії: спершу з диска (уже завантажений раніше), інакше з хмари. Звіряється за SHA-256 і розміром;
 * зіпсований на диску — завантажується знову.
 */
export class CloudPartStore {
  constructor(private readonly input: { supabaseUrl: string; directory: string | null; fetch?: FetchLike; signal?: AbortSignal }) {}

  private file(part: CloudPart) { return this.input.directory ? path.join(this.input.directory, part.sha256 + '.bin') : null }

  async get(part: CloudPart): Promise<Buffer> {
    const fs = plainFs()
    const cached = this.file(part)
    if (cached && fs.existsSync(cached)) {
      const data = await fs.promises.readFile(cached)
      if (data.byteLength === part.size && sha256(data) === part.sha256) return data
      await fs.promises.rm(cached, { force: true })
    }
    const data = await getBytes(this.input.fetch ?? defaultFetch, cloudObjectUrl(this.input.supabaseUrl, part.key), MAX_PART_BYTES, this.input.signal)
    if (data.byteLength !== part.size || sha256(data) !== part.sha256) throw Error('Шматок версії з хмари пошкоджено — спробую пізніше')
    if (cached) {
      await fs.promises.mkdir(path.dirname(cached), { recursive: true })
      await fs.promises.writeFile(cached + '.partial', data)
      await fs.promises.rename(cached + '.partial', cached)
    }
    return data
  }

  /** Прибрати з диска шматки, яких немає в цій версії (старі випуски). */
  async keepOnly(manifest: CloudManifest): Promise<void> {
    const directory = this.input.directory
    const fs = plainFs()
    if (!directory || !fs.existsSync(directory)) return
    const wanted = new Set([manifest.portable, ...manifest.app].flatMap(file => file.parts.map(part => part.sha256 + '.bin')))
    for (const name of await fs.promises.readdir(directory)) if (!wanted.has(name)) await fs.promises.rm(path.join(directory, name), { force: true })
  }
}

/** Тека шматків на диску: %LOCALAPPDATA%\Forsage\updates\cloud-parts. */
export function cloudPartsDirectory(localAppData: string): string {
  return path.join(localAppData, 'Forsage', 'updates', 'cloud-parts')
}

/**
 * Джерело portable-EXE з хмари для наявного завантажувача ПК менеджера (downloadPortableUpdate): той самий опис
 * «випуск, SHA-256, розмір» і ті самі шматки по 512 КБ — лише з хмари, а не з головного ПК.
 */
export function createCloudPortableTransport(input: { manifest: () => Promise<CloudManifest>; parts: CloudPartStore }): UpdateTransport {
  let manifest: Promise<CloudManifest> | null = null
  let cached: { index: number; data: Buffer } | null = null
  // Шматки старіших випусків на диску більше не потрібні (лишаються лише шматки цієї версії).
  const load = () => (manifest ??= input.manifest().then(async m => { await input.parts.keepOnly(m).catch(() => undefined); return m }))
  return {
    describe: async () => {
      const m = await load()
      return { protocol: 1, releaseId: m.releaseId, sha256: m.portable.sha256, size: m.portable.size }
    },
    chunk: async request => {
      const m = await load()
      if (request.releaseId !== m.releaseId || request.sha256 !== m.portable.sha256) throw Error('Requested update release is not the cloud release')
      const index = Math.floor(request.offset / m.partBytes), within = request.offset - index * m.partBytes
      const part = m.portable.parts[index]
      if (!part || request.length < 1 || within + request.length > part.size) throw Error('Invalid update chunk range')
      if (cached?.index !== index) cached = { index, data: await input.parts.get(part) }
      return { offset: request.offset, data: new Uint8Array(cached.data.subarray(within, within + request.length)) }
    },
  }
}
