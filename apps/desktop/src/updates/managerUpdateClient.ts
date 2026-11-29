import path from 'node:path'
import type { LanSession, LanUpdateChunk, LanUpdateMetadata } from '../lan/localNetwork'
import { resolvePortableExecutable } from './installedPortable'
import { ensureManagerShortcut, installManagerAppFolder } from './managerAppFolder'
import { downloadPortableUpdate, launchPortableUpdateAfterQuit, readPortableUpdateOutcome, settleInterruptedPortableUpdate, type StagedUpdate } from './portableUpdate'

/**
 * Оновлення ПК менеджера з головного ПК (винесено з main.ts 28.11.2026).
 * 25.11.2026: стан видно на екрані («Налаштування» → «ПК і копії» і під номером збірки).
 * 28.11.2026 (власник: «давай уже сделаем нормальное обновление по сети, я устал переносить все флешкой»):
 * - працює й тоді, коли програма запущена з постійної теки (portable-EXE береться з покажчика forsage-portable.json);
 * - «Оновити зараз»: програма закривається, помічник ставить нову версію й сам відкриває програму знову;
 * - швидкий запуск: запущений portable копіює себе в постійну теку, ярлик на робочому столі веде туди.
 */
export interface ManagerUpdateNetwork {
  requestUpdateMetadata(session: LanSession, signal?: AbortSignal): Promise<LanUpdateMetadata>
  requestUpdateChunk(input: LanUpdateChunk, session: LanSession, signal?: AbortSignal): Promise<{ offset: number; data: Uint8Array }>
}
export interface ManagerUpdateDeps {
  packaged: boolean
  releaseId: string | null | undefined
  env: NodeJS.ProcessEnv
  execPath: string
  isClient: () => boolean
  busy: () => boolean
  session: () => LanSession | null
  network: () => ManagerUpdateNetwork | null
  record: (event: string, details?: unknown) => void
}
type FolderStatus = { state: 'pending' | 'current' | 'installed' | 'failed'; error?: string; shortcuts?: number }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)

export class ManagerUpdateClient {
  private status: { checkedAt: string | null; error: string | null; installError: string | null } = { checkedAt: null, error: null, installError: null }
  private staged: StagedUpdate | null = null
  private flight: Promise<void> | null = null
  private abort: AbortController | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private folder: FolderStatus | null = null
  private relaunch = false

  constructor(private readonly deps: ManagerUpdateDeps) {}

  /** Файл portable-EXE, який оновлюється: запущений, або (з постійної теки) — з покажчика поруч із програмою. */
  portableExecutable(): string | undefined { return resolvePortableExecutable(this.deps.env, this.deps.execPath) }
  stagedReleaseId(): string | null { return this.staged?.releaseId ?? null }

  report() {
    let outcome: unknown = null
    try { outcome = this.deps.env.LOCALAPPDATA ? readPortableUpdateOutcome(this.deps.env.LOCALAPPDATA) : null }
    catch (error) { outcome = { state: 'unknown', message: error instanceof Error ? error.message : String(error) } }
    const executable = this.portableExecutable() ?? null
    return { ...this.status, staged: this.stagedReleaseId(), outcome, portable: Boolean(executable), executable,
      folder: this.folder, fastStart: !this.deps.env.PORTABLE_EXECUTABLE_FILE && Boolean(executable) }
  }

  start(intervalMs = 5 * 60_000) {
    this.timer = setInterval(() => { void this.check() }, intervalMs)
    this.timer.unref()
  }

  /** Background binary transfer only. Normal quit owns installation; no remote file paths or DB copying. */
  check(): Promise<void> {
    if (this.flight) return this.flight
    const { packaged, releaseId, env } = this.deps
    const localAppData = env.LOCALAPPDATA
    if (this.deps.busy() || !packaged || !this.portableExecutable() || !localAppData || !releaseId || !this.deps.isClient()) return Promise.resolve()
    const session = this.deps.session(), network = this.deps.network()
    if (!session || !network) return Promise.resolve()
    this.abort = new AbortController()
    const signal = this.abort.signal
    // 25.11.2026: перервана установка (вимкнули ПК) більше не блокує оновлення назавжди — див. settleInterruptedPortableUpdate.
    this.flight = settleInterruptedPortableUpdate(localAppData)
      .then(state => { if (state) this.deps.record('lan-update-settled', { state }) })
      .catch(error => { this.deps.record('lan-update-settle-failed', { error }) })
      .then(() => downloadPortableUpdate({ localAppData, currentReleaseId: releaseId, signal, transport: {
        describe: () => network.requestUpdateMetadata(session, signal),
        chunk: input => network.requestUpdateChunk(input, session, signal),
      } }))
      .then(result => {
        this.status.checkedAt = new Date().toISOString(); this.status.error = null
        if (result.state === 'ready') { this.staged = result.update; this.deps.record('lan-update-ready', { release: result.update.releaseId }) }
      })
      .catch(error => {
        // Offline is expected. No repeated global banner, no attempt to use the cloud.
        this.status.checkedAt = new Date().toISOString(); this.status.error = errorText(error)
        this.deps.record('lan-update-deferred', { error })
      })
      .finally(() => { this.flight = null; this.abort = null })
    return this.flight
  }

  /** «Оновити зараз»: після закриття помічник поставить нову версію й відкриє програму знову. */
  requestRelaunch() {
    if (!this.staged) throw Error('Нову версію ще не завантажено з головного ПК')
    this.relaunch = true
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.abort?.abort()
  }
  settle(): Promise<void> { return this.flight ?? Promise.resolve() }

  /**
   * Після закриття бази. Повертає true, якщо помічник запущено. Не запустився, а просили «Оновити зараз» —
   * повертає шлях, який треба відкрити знову (магазин не лишається без програми).
   */
  async installOnQuit(parentPid: number): Promise<{ dispatched: boolean; reopen: string | null }> {
    const portable = this.portableExecutable(), localAppData = this.deps.env.LOCALAPPDATA
    if (!this.staged || !this.deps.isClient() || !localAppData || !portable) return { dispatched: false, reopen: this.relaunch ? portable ?? null : null }
    try {
      await launchPortableUpdateAfterQuit({ packaged: this.deps.packaged, portableExecutable: portable, localAppData,
        update: this.staged, parentPid, quitConfirmed: true, relaunch: this.relaunch })
      return { dispatched: true, reopen: null }
    } catch (error) {
      this.status.installError = errorText(error)
      this.deps.record('lan-update-install-deferred', { error })
      return { dispatched: false, reopen: this.relaunch ? portable : null }
    }
  }

  /**
   * 29.11.2026 (самоперевірка): копію для швидкого запуску пробуємо кілька разів — через 20 с після старту, далі через
   * 3 і 15 хв. Перша спроба може не вдатися, якщо теку саме тримає щойно клацнутий ярлик чи антивірус; раніше
   * наступна спроба була аж при наступному запуску Forsage.exe, і ярлик увесь цей час відкривав повільний шлях.
   */
  scheduleFolderSync(delays: readonly number[] = [20_000, 180_000, 900_000]) {
    const attempt = (index: number) => {
      const timer = setTimeout(() => {
        void this.syncFolder().then(result => { if (result?.state === 'failed' && index + 1 < delays.length) attempt(index + 1) })
      }, delays[index])
      timer.unref()
    }
    if (delays.length) attempt(0)
  }

  /**
   * Швидкий запуск. Лише коли запущено portable-EXE на ПК менеджера: копіюємо розпаковану програму в постійну теку
   * й переводимо ярлик. На головному ПК (не «клієнт») нічого не робить — там теку ставить install-main-till.cjs.
   */
  async syncFolder(): Promise<FolderStatus | null> {
    const { env, packaged, releaseId } = this.deps
    const portable = env.PORTABLE_EXECUTABLE_FILE
    if (!packaged || !portable || !env.LOCALAPPDATA || !releaseId || !this.deps.isClient() || this.deps.busy()) return null
    this.folder = { state: 'pending' }
    try {
      const result = await installManagerAppFolder({ extractedDir: path.dirname(this.deps.execPath), portableExecutable: portable, releaseId, localAppData: env.LOCALAPPDATA })
      const shortcuts = await ensureManagerShortcut({ appExe: path.join(result.appDir, 'Forsage.exe'), portableExecutable: portable, systemRoot: env.SystemRoot })
      this.folder = { state: result.state, shortcuts }
      this.deps.record('manager-folder', this.folder)
    } catch (error) {
      this.folder = { state: 'failed', error: errorText(error) }
      this.deps.record('manager-folder-failed', { error })
    }
    return this.folder
  }
}
