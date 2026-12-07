import { createHash } from 'node:crypto'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import { cloudPartsDirectory, CloudPartStore, fetchCloudManifest, type CloudFile, type CloudManifest, type FetchLike } from './cloudRelease'
import { resolvePortableExecutable } from './installedPortable'
import { activeMainTillLock, mainTillPaths, validManifest, type MainTillManifest, type MainTillResult } from './mainTillUpdate'
import { plainFs } from './plainFs'

/**
 * 07.12.2026 (власник: «обновления чтоб прилетали на все ПК через сервер Supabase»; каса — лише при її відкритті).
 * Головна каса сама бере нову версію з хмари (cloudRelease.ts) і кладе її туди ж, куди її досі клав
 * stage-main-till.cjs: %LOCALAPPDATA%\Forsage\updates\main-till (тека app, portable-EXE, manifest.json останнім).
 * Ставить — як і раніше, сама каса при НАСТУПНОМУ відкритті (вікно «Оновлення програми…», звірка кожного файлу,
 * відкат у old-builds; mainTillUpdate.ts). Посеред роботи каса не перезапускається і нічого не міняє.
 * Репетиції на копії бази проходять перед публікацією (publish-release.cjs на головному ПК).
 */
const RELEASE_ID = /^\d{8}T\d{6}-[a-f0-9]{12}$/

function readJson<T>(file: string): T | null {
  try { return JSON.parse(plainFs().readFileSync(file, 'utf8')) as T } catch { return null }
}

export type MainTillCloudDecision = 'current' | 'staged' | 'failed-before' | 'busy' | 'download'

/** Чи брати цю версію з хмари. Новішу чи ту саму вже підготовлену — не беремо; невдалу — не повторюємо. */
export function mainTillCloudDecision(input: { localAppData: string; manifest: CloudManifest; currentReleaseId: string }): MainTillCloudDecision {
  const offered = input.manifest.releaseId
  if (offered.slice(0, 15) <= input.currentReleaseId.slice(0, 15)) return 'current'
  const p = mainTillPaths(input.localAppData)
  const staged = validManifest(readJson(p.manifest))
  if (staged && staged.releaseId.slice(0, 15) >= offered.slice(0, 15)) return 'staged'
  if (readJson<MainTillResult>(p.result)?.releaseId === offered) return 'failed-before'
  if (activeMainTillLock(input.localAppData)) return 'busy'
  return 'download'
}

async function writeVerified(file: CloudFile, target: string, parts: CloudPartStore, signal?: AbortSignal): Promise<void> {
  const fs = plainFs()
  await fs.promises.mkdir(path.dirname(target), { recursive: true })
  const digest = createHash('sha256')
  let size = 0
  const count = new Transform({ transform(chunk: Buffer, _encoding, done) {
    size += chunk.byteLength
    if (size > file.size) { done(Error('Файл версії більший, ніж у переліку: ' + file.path)); return }
    digest.update(chunk); done(null, chunk)
  } })
  async function* stored() { for (const part of file.parts) yield await parts.get(part) }
  const output = fs.createWriteStream(target, { flags: 'wx' })
  if (file.gzip) await pipeline(stored(), createGunzip(), count, output, { signal })
  else await pipeline(stored(), count, output, { signal })
  if (size !== file.size || digest.digest('hex') !== file.sha256) throw Error('Файл версії з хмари не збігся: ' + file.path)
}

/**
 * Завантажити й звірити версію в тимчасову теку, потім одним перейменуванням зробити її підготовленою.
 * Робочу теку програми, ярлики й базу не чіпає.
 */
export async function stageMainTillFromCloud(input: { localAppData: string; manifest: CloudManifest; portableDestination: string; parts: CloudPartStore; signal?: AbortSignal; progress?: (done: number, total: number) => void }): Promise<void> {
  const fs = plainFs()
  const p = mainTillPaths(input.localAppData)
  const incoming = p.stage + '.incoming'
  await fs.promises.rm(incoming, { recursive: true, force: true })
  await fs.promises.mkdir(path.join(incoming, 'app'), { recursive: true })
  const files: Record<string, string> = {}
  const total = input.manifest.app.length + 1
  let done = 0
  for (const file of input.manifest.app) {
    const relative = path.join(...file.path.split('/'))
    await writeVerified(file, path.join(incoming, 'app', relative), input.parts, input.signal)
    files[relative] = file.sha256
    input.progress?.(++done, total)
  }
  await writeVerified(input.manifest.portable, path.join(incoming, 'Forsage-portable.exe'), input.parts, input.signal)
  input.progress?.(++done, total)
  // Перед заміною — ще раз: поки ми качали, могла початися установка (каса відкрилась).
  if (activeMainTillLock(input.localAppData)) throw Error('Каса саме ставить оновлення — спробую пізніше')
  await fs.promises.rm(p.stage, { recursive: true, force: true })
  await fs.promises.rename(incoming, p.stage)
  const manifest: MainTillManifest = { protocol: 1, releaseId: input.manifest.releaseId, files, portableSha256: input.manifest.portable.sha256,
    portableDestination: path.resolve(input.portableDestination), stagedAt: new Date().toISOString() }
  if (!validManifest(manifest)) throw Error('Підготовлений перелік версії неправильний')
  await fs.promises.writeFile(p.manifest + '.partial', JSON.stringify(manifest))
  await fs.promises.rename(p.manifest + '.partial', p.manifest)
}

export interface MainTillCloudDeps {
  packaged: boolean
  releaseId: string | null | undefined
  env: NodeJS.ProcessEnv
  execPath: string
  isMainTill: () => boolean
  busy: () => boolean
  supabaseUrl: () => string | null
  record: (event: string, details?: unknown) => void
  fetch?: FetchLike
}

/** Каса перевіряє хмару через 2 хв після запуску й далі щогодини; завантажене поставиться при наступному відкритті. */
export class MainTillCloudUpdater {
  private status: { checkedAt: string | null; error: string | null; staged: string | null } = { checkedAt: null, error: null, staged: null }
  private flight: Promise<void> | null = null
  private abort: AbortController | null = null
  private timers: Array<ReturnType<typeof setTimeout>> = []

  constructor(private readonly deps: MainTillCloudDeps) {}

  report() { return { ...this.status } }

  /** Лише головна каса, що працює з постійної теки (як і установка при відкритті). */
  private eligible(): { localAppData: string; releaseId: string; supabaseUrl: string; portableDestination: string } | null {
    const { packaged, releaseId, env, execPath } = this.deps
    const localAppData = env.LOCALAPPDATA
    if (!packaged || !localAppData || !releaseId || !RELEASE_ID.test(releaseId) || env.PORTABLE_EXECUTABLE_FILE) return null
    if (path.resolve(path.dirname(execPath)).toLowerCase() !== path.resolve(mainTillPaths(localAppData).appDir).toLowerCase()) return null
    if (!this.deps.isMainTill() || this.deps.busy()) return null
    const supabaseUrl = this.deps.supabaseUrl()
    const portableDestination = resolvePortableExecutable(env, execPath)
    if (!supabaseUrl || !portableDestination) return null
    return { localAppData, releaseId, supabaseUrl, portableDestination }
  }

  check(): Promise<void> {
    if (this.flight) return this.flight
    const ready = this.eligible()
    if (!ready) return Promise.resolve()
    this.abort = new AbortController()
    const signal = this.abort.signal
    const parts = new CloudPartStore({ supabaseUrl: ready.supabaseUrl, directory: cloudPartsDirectory(ready.localAppData), fetch: this.deps.fetch, signal })
    this.flight = (async () => {
      const manifest = await fetchCloudManifest({ supabaseUrl: ready.supabaseUrl, fetch: this.deps.fetch, signal })
      const decision = mainTillCloudDecision({ localAppData: ready.localAppData, manifest, currentReleaseId: ready.releaseId })
      this.status.checkedAt = new Date().toISOString(); this.status.error = null
      if (decision !== 'download') {
        if (decision === 'staged') this.status.staged = manifest.releaseId
        if (decision === 'current') await parts.keepOnly(manifest)
        return
      }
      this.deps.record('cloud-update-download', { release: manifest.releaseId })
      await stageMainTillFromCloud({ localAppData: ready.localAppData, manifest, portableDestination: ready.portableDestination, parts, signal })
      this.status.staged = manifest.releaseId
      this.deps.record('cloud-update-staged', { release: manifest.releaseId })
      await parts.keepOnly(manifest)
    })()
      .catch(error => {
        this.status.checkedAt = new Date().toISOString()
        this.status.error = (error instanceof Error ? error.message : String(error)).slice(0, 300)
        // Без інтернету — звичайна річ: лише запис у чорну скриньку, без тривог.
        this.deps.record('cloud-update-deferred', { error: this.status.error })
      })
      .finally(() => { this.flight = null; this.abort = null })
    return this.flight
  }

  start(firstMs = 2 * 60_000, everyMs = 60 * 60_000) {
    const first = setTimeout(() => { void this.check() }, firstMs)
    const every = setInterval(() => { void this.check() }, everyMs)
    first.unref(); every.unref()
    this.timers.push(first, every)
  }

  stop() {
    for (const timer of this.timers) { clearTimeout(timer); clearInterval(timer) }
    this.timers = []
    this.abort?.abort()
  }

  settle(): Promise<void> { return this.flight ?? Promise.resolve() }
}
