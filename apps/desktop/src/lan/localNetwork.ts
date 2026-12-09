import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { Socket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { performance } from 'node:perf_hooks'
import path from 'node:path'
import { LanUnavailableError } from './orderQueue'
import { describeLanConnectFailure } from './diagnostics'
import { otherNetworkReason } from './networkMismatch'
import { discoverLanHubs, isPrivateLanAddress, privateHubAddress, startLanDiscovery, type LanDiscoveryOptions, type LanHubCandidate } from './discovery'
import { LAN_BOOTSTRAP_VERSION, LanReplayGuard, lanRelayId, lanRequestContext, normalizeConnectCode, openLanEnvelope, sealLanEnvelope, secureNonce, SECURE_MAX_WIRE_BYTES, type SecureEnvelope } from './secureTransport'
import { decodeTransport, encodeTransport } from './transportCodec'
import { describeNoRoute, InternetRelay, RelayError, type InternetRelayDeps, type RelayHubAnswer, type RelayHubTime } from './internetRelay'
import { canPairOtherPc, createPairKeys, OWNER_PAIR_PATH, OwnerPairLimiter, ownerPairRequest, pairSessionCode } from './ownerPairing'
import { allowedUserIds, anyStaffAllowed, isAllowedUser, normalizeAllowedUserIds, staffAccessOf, type StaffAccess } from './allowedUsers'

export type LanMode = 'standalone' | 'hub' | 'client'

export interface LanConfig {
  mode: LanMode
  port: number
  hubAddress: string
  accessKey: string
  allowedUserId: string
  /** 07.12.2026: кілька працівників, яким можна працювати з інших ПК (allowedUsers.ts). allowedUserId — перший із них. */
  allowedUserIds?: string[]
  /** 07.12.2026: 'all' (типово) — з інших ПК працюють усі активні працівники; 'list' — лише відмічені. */
  staffAccess?: StaffAccess
  secureTransport?: 1
}

export interface LanSession {
  id: string
  tenant_id: string
  role: string
}

export interface LanPublicProfile extends LanSession { full_name: string; phone: string; is_active: true }
export interface LanPairCandidate { hubAddress: string; accessKey: string; port?: number }
export interface LanUpdateChunk { releaseId: string; sha256: string; offset: number; length: number }
export interface LanUpdateMetadata { protocol: 1; releaseId: string; sha256: string; size: number }
export interface LanBootstrapServices {
  authenticate?: (phone: string, password: string) => unknown | Promise<unknown>
  updateMetadata?: (session: LanSession) => unknown | Promise<unknown>
  updateChunk?: (input: LanUpdateChunk, session: LanSession) => { offset: number; data: Uint8Array } | Promise<{ offset: number; data: Uint8Array }>
  discovery?: LanDiscoveryOptions | false
  /** 23.11.2026 (план T7): збірка цього ПК — ПК менеджера надсилає її головному з кожною командою. */
  clientBuild?: string | null
  /** 27.11.2026: телефони через Wi-Fi — окремий код і власні дії (lan/phoneAccess.ts). */
  phone?: { key(): string | null; dispatch(payload: unknown): Promise<unknown> }
  /** 04.12.2026: запасний шлях ПК менеджера через сервер, коли головного ПК немає в його мережі (lan/internetRelay.ts). */
  relay?: InternetRelayDeps
}

/** Що головний ПК знає про ПК менеджера: яка в нього збірка і коли він востаннє звертався. */
export interface LanClientSeen { release_id: string | null; seen_at: string }

export function lanClientBuild(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null
}
export interface LanBootstrapCapability { service: 'forsage-lan'; version: 3; bootstrap: 1; offlineAuth: boolean; updates: boolean }

export interface LanStatus extends LanConfig {
  addresses: string[]
  running: boolean
  /** Автопошук по UDP відповідає іншим ПК. Без нього працює лише ручна адреса. */
  discovery: boolean
  connected: boolean
  lastError: string | null
  /** 04.12.2026: ПК менеджера зараз працює з головним ПК через інтернет (у локальній мережі головного не видно). */
  viaInternet?: boolean
}

type InvokeRemote = (channel: string, args: unknown[], session: LanSession) => Promise<unknown>
type ResolveSession = (userId: string) => LanSession | null

const DEFAULT_PORT = 3210
const MAX_BODY_BYTES = 16 * 1024 * 1024
const CONFIG_FILE = 'lan-config.json'
const LAN_PROTOCOL_VERSION = 3

function defaultConfig(): LanConfig {
  return { mode: 'standalone', port: DEFAULT_PORT, hubAddress: '', accessKey: '', allowedUserId: '' }
}

function safePort(value: unknown): number {
  const port = Number(value)
  return Number.isSafeInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT
}

function normalizeHubAddress(value: unknown, port: number): string {
  const raw = String(value ?? '').trim().replace(/\/$/, '')
  if (!raw) return ''
  const candidate = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
  const url = new URL(candidate)
  if (url.protocol !== 'http:') throw new Error('Для локальної мережі вкажіть адресу виду 192.168.1.20')
  if (!url.port) url.port = String(port)
  url.pathname = ''
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

function loadConfig(dataRoot: string): LanConfig {
  try {
    const parsed = JSON.parse(readFileSync(path.join(dataRoot, CONFIG_FILE), 'utf8')) as Partial<LanConfig>
    const port = safePort(parsed.port)
    const allowed = allowedUserIds({ allowedUserId: String(parsed.allowedUserId ?? ''), allowedUserIds: parsed.allowedUserIds })
    return {
      mode: parsed.mode === 'hub' || parsed.mode === 'client' ? parsed.mode : 'standalone',
      port,
      hubAddress: parsed.hubAddress ? normalizeHubAddress(parsed.hubAddress, port) : '',
      accessKey: String(parsed.accessKey ?? '').trim(),
      allowedUserId: allowed[0] ?? '',
      ...(allowed.length ? { allowedUserIds: allowed } : {}),
      staffAccess: staffAccessOf(parsed),
      ...(parsed.secureTransport === 1 ? { secureTransport: 1 as const } : {}),
    }
  } catch {
    return defaultConfig()
  }
}

function localAddresses(): string[] {
  const result = new Set<string>()
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      result.add(entry.address)
    }
  }
  return [...result].sort()
}

function sameSecret(actual: string, expected: string): boolean {
  const a = Buffer.from(actual)
  const b = Buffer.from(expected)
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b)
}

export function isLanProxyChannel(channel: string): boolean {
  if (!channel.startsWith('desktop:')) return false
  return ![
    'desktop:auth:',
    'desktop:catalog:cleanup-',
    'desktop:lan:',
    // Зв'язок із сервером власним ключем — лише про ЦЕЙ комп'ютер (головний ПК).
    'desktop:link:',
    'desktop:orders:offline-status',
    'desktop:orders:discard-offline',
    'desktop:orders:retry-offline', 'desktop:orders:resolve-customer',
    'desktop:print:',
    'desktop:fiscal:',
    'desktop:sync:',
    'desktop:bootstrap:',
    'desktop:get-runtime-info',
    'desktop:backup-now',
    // Бекапи й відкат бази — завжди про ЦЕЙ компʼютер. Проксіювати їх на
    // головний ПК не можна: людина відновлювала б чужу базу.
    'desktop:backup:',
    // Журнал проблем описує саме цей комп'ютер: його чергу, його принтер,
    // його базу. Проксіювати на головний ПК означало б показувати чужі збої.
    'desktop:problems:',
    // 24.11.2026 (план C9): обслуговування бази — лише про ЦЕЙ компʼютер.
    'desktop:maintenance:',
    // 07.12.2026 (пакет 181): доступи постачальників (паролі, ключ Омеги) живуть лише на ЦЬОМУ компʼютері — головному ПК.
    'desktop:supplier-access:',
  ].some((prefix) => channel.startsWith(prefix))
}

export class LocalNetworkCoordinator {
  private config: LanConfig
  private server: Server | null = null
  private connected = false
  private lastError: string | null = null
  private discoverySocket: Socket | null = null
  private hubNonce = secureNonce()
  private replayGuard = new LanReplayGuard()
  private secureFlights = 0
  /** 04.12.2026: яким шляхом ПК менеджера зараз дістається головного ПК. Локальна мережа — завжди перша. */
  private route: 'lan' | 'internet' = 'lan'
  private readonly relay: InternetRelay | null
  private lanProbeAt = 0
  private lanProbing = false
  /** 07.12.2026: підключення нового ПК логіном власника в локальній мережі (ownerPairing.ts). */
  private pairKeys = createPairKeys()
  private readonly pairLimiter = new OwnerPairLimiter()

  constructor(
    private readonly dataRoot: string,
    private readonly invokeRemote: InvokeRemote,
    private readonly resolveSession: ResolveSession,
    private readonly services: LanBootstrapServices = {},
  ) {
    this.config = loadConfig(dataRoot)
    this.relay = services.relay ? new InternetRelay(services.relay) : null
  }

  private clientSeen: LanClientSeen | null = null
  /** 23.11.2026 (план T7): остання відома збірка ПК менеджера (null — ще не звертався після запуску). */
  lastClientSeen(): LanClientSeen | null { return this.clientSeen }
  private rememberClient(build: unknown) { this.clientSeen = { release_id: lanClientBuild(build), seen_at: new Date().toISOString() } }

  getStatus(): LanStatus {
    return {
      ...this.config,
      accessKey: this.config.accessKey,
      addresses: localAddresses(),
      running: this.server?.listening === true,
      discovery: this.discoverySocket !== null,
      connected: this.config.mode === 'hub' ? this.server?.listening === true : this.connected,
      lastError: this.lastError,
      viaInternet: this.config.mode === 'client' && this.connected && this.route === 'internet',
    }
  }

  async update(input: Partial<LanConfig>): Promise<LanStatus> {
    const mode: LanMode = input.mode === 'hub' || input.mode === 'client' ? input.mode : 'standalone'
    // Once paired securely, old settings screens cannot downgrade the transport.
    if (mode === 'client' && (input.secureTransport === 1 || this.config.secureTransport === 1)) {
      return this.pairRemote({ hubAddress: input.hubAddress ?? this.config.hubAddress, accessKey: input.accessKey ?? this.config.accessKey, port: input.port ?? this.config.port })
    }
    const port = safePort(input.port ?? this.config.port)
    let accessKey = String(input.accessKey ?? this.config.accessKey).trim()
    if (mode === 'hub' && accessKey.length < 16) accessKey = randomBytes(16).toString('hex')
    if (mode === 'client' && accessKey.length < 16) throw new Error('Вкажіть код підключення з головного компʼютера')
    const hubAddress = mode === 'client'
      ? normalizeHubAddress(input.hubAddress ?? this.config.hubAddress, port)
      : ''
    if (mode === 'client' && !hubAddress) throw new Error('Вкажіть IP-адресу головного компʼютера')
    // 07.12.2026: список дозволених працівників; старий екран надсилає одного allowedUserId — це список з одного.
    const allowed = mode === 'hub'
      ? (input.allowedUserIds !== undefined ? normalizeAllowedUserIds(input.allowedUserIds)
        : input.allowedUserId !== undefined ? normalizeAllowedUserIds([input.allowedUserId]) : allowedUserIds(this.config))
      : []
    // Старий екран (лише allowedUserId/allowedUserIds без staffAccess) означає «лише відмічені».
    const staffAccess: StaffAccess = input.staffAccess === 'all' || input.staffAccess === 'list' ? input.staffAccess
      : input.allowedUserIds !== undefined || input.allowedUserId !== undefined ? 'list' : staffAccessOf(this.config)
    if (mode === 'hub' && staffAccess === 'list' && !allowed.length) throw new Error('Оберіть працівників, яким дозволено працювати з інших ПК')

    this.config = { mode, port, hubAddress, accessKey, allowedUserId: allowed[0] ?? '', ...(allowed.length ? { allowedUserIds: allowed } : {}), ...(mode === 'hub' ? { staffAccess } : {}) }
    writeFileSync(path.join(this.dataRoot, CONFIG_FILE), JSON.stringify(this.config, null, 2), 'utf8')
    await this.restart()
    if (mode === 'client') await this.testConnection()
    return this.getStatus()
  }

  discoverHubs(): Promise<LanHubCandidate[]> {
    return this.services.discovery === false ? Promise.resolve([]) : discoverLanHubs(this.services.discovery)
  }

  async probeRemote(candidate: LanPairCandidate): Promise<LanBootstrapCapability> {
    const target = this.secureCandidate(candidate)
    return this.assertCapability(await this.performSecureRequest(target, { action: 'probe' }))
  }

  private assertCapability(value: unknown): LanBootstrapCapability {
    const reply = value as LanBootstrapCapability | null
    if (reply?.service !== 'forsage-lan' || reply.version !== LAN_PROTOCOL_VERSION || reply.bootstrap !== LAN_BOOTSTRAP_VERSION || reply.offlineAuth !== true) {
      throw new Error('Головний ПК не підтримує захищений перший вхід. Оновіть його програму.')
    }
    return reply
  }

  async pairRemote(candidate: LanPairCandidate): Promise<LanStatus> {
    const target = this.secureCandidate(candidate)
    await this.probeRemote(target)
    const next: LanConfig = { mode: 'client', ...target, allowedUserId: '', secureTransport: 1 }
    // Probe failures cannot erase an existing working connection or enable a local hub.
    const configFile = path.join(this.dataRoot, CONFIG_FILE)
    const pendingFile = configFile + '.pending'
    writeFileSync(pendingFile, JSON.stringify(next, null, 2), 'utf8')
    renameSync(pendingFile, configFile)
    await this.stop()
    this.config = next; this.connected = true; this.lastError = null; this.route = 'lan'
    return this.getStatus()
  }

  async loginRemote(phone: string, password: string): Promise<LanPublicProfile> {
    // Порожній номер — вхід лише паролем (23.11.2026): головний ПК сам визначає працівника.
    if (typeof phone !== 'string' || phone.length > 64 || typeof password !== 'string' || !password || password.length > 1024) throw new Error('Введіть пароль')
    return this.secureClientRequest({ action: 'login', phone, password }) as Promise<LanPublicProfile>
  }

  async requestUpdateMetadata(session: LanSession, signal?: AbortSignal): Promise<LanUpdateMetadata> {
    return this.secureClientRequest({ action: 'update-metadata', user_id: session.id, tenant_id: session.tenant_id }, signal) as Promise<LanUpdateMetadata>
  }

  async requestUpdateChunk(input: LanUpdateChunk, session: LanSession, signal?: AbortSignal): Promise<{ offset: number; data: Uint8Array }> {
    this.validateUpdateChunk(input)
    return this.secureClientRequest({ action: 'update-chunk', input, user_id: session.id, tenant_id: session.tenant_id }, signal) as Promise<{ offset: number; data: Uint8Array }>
  }

  /**
   * 24.11.2026 (слово власника: «не можу увійти на другому ПК — немає звʼязку, а адресу змінити можна лише після входу»).
   * Роутер видав головному ПК іншу адресу. ПК менеджера сам шукає головний у локальній мережі (той самий пошук, що й
   * при першому підключенні) і приймає нову адресу лише від того ПК, який довів, що знає наш код підключення:
   * відповідь запечатана цим кодом, сам код мережею не йде. Чужий пристрій у мережі підставити себе не може.
   * Працює без інтернету. Не частіше ніж раз на 15 с.
   */
  private relocating: Promise<boolean> | null = null
  private lastRelocateAt = 0
  relocateHub(): Promise<boolean> {
    if (this.config.mode !== 'client' || this.config.secureTransport !== 1 || !this.config.accessKey) return Promise.resolve(false)
    if (this.relocating) return this.relocating
    if (Date.now() - this.lastRelocateAt < 15_000) return Promise.resolve(false)
    this.lastRelocateAt = Date.now()
    this.relocating = (async () => {
      try {
        const current = this.config.hubAddress
        const hubs = (await this.discoverHubs()).filter(hub => hub.hubAddress !== current).slice(0, 4)
        for (const hub of hubs) {
          try {
            const target = this.secureCandidate({ hubAddress: hub.hubAddress, accessKey: this.config.accessKey })
            await this.probeRemote(target)
            const next: LanConfig = { ...this.config, hubAddress: target.hubAddress, port: target.port }
            const configFile = path.join(this.dataRoot, CONFIG_FILE), pendingFile = configFile + '.pending'
            writeFileSync(pendingFile, JSON.stringify(next, null, 2), 'utf8')
            renameSync(pendingFile, configFile)
            this.config = next
            return true
          } catch { /* не наш головний ПК або він не відповів — пробуємо наступний */ }
        }
        return false
      } catch { return false } finally { this.relocating = null }
    })()
    return this.relocating
  }

  private secureCandidate(candidate: LanPairCandidate): Required<LanPairCandidate> {
    const hubAddress = privateHubAddress(candidate.hubAddress, candidate.port ?? DEFAULT_PORT)
    return { hubAddress, port: Number(new URL(hubAddress).port), accessKey: normalizeConnectCode(candidate.accessKey) }
  }

  private async secureClientRequest(payload: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.config.mode !== 'client') throw new Error('Оберіть режим компʼютера менеджера')
    const relayable = this.relayable(payload)
    // 04.12.2026: головного ПК в локальній мережі щойно не було — не чекаємо щоразу 3 с на марну локальну спробу,
    // а у фоні перевіряємо, чи він не повернувся (тоді робота сама переходить назад у локальну мережу).
    if (relayable && this.route === 'internet') { this.probeLanInBackground(); return this.requestViaInternet(payload, signal, null) }
    const unreachable = (value: unknown): value is LanUnavailableError => value instanceof LanUnavailableError && (value as LanUnavailableError & { beforeSend?: boolean }).beforeSend === true
    try {
      const result = await this.performSecureRequest(this.secureCandidate(this.config), payload, signal)
      this.connected = true; this.lastError = null; this.route = 'lan'
      return result
    } catch (error) {
      // 24.11.2026: головний ПК отримав від роутера іншу адресу — шукаємо його в мережі й пробуємо ще раз.
      // Повторюємо лише запит, який до головного ПК не дійшов узагалі: операція двічі не виконається.
      if (unreachable(error) && await this.relocateHub()) {
        try {
          const result = await this.performSecureRequest(this.secureCandidate(this.config), payload, signal)
          this.connected = true; this.lastError = null; this.route = 'lan'
          return result
        } catch (again) { error = again }
      }
      // 04.12.2026: у локальній мережі головного ПК немає (запит до нього не дійшов узагалі) — той самий запит через інтернет.
      if (relayable && unreachable(error)) return this.requestViaInternet(payload, signal, error)
      // Працюємо через інтернет, а в локальній мережі не вдалося лише те, що через інтернет не ходить (оновлення програми):
      // звʼязок із головним ПК є, стан «немає звʼязку» показувати не можна.
      if (this.route === 'internet' && !relayable && unreachable(error)) throw error
      if (error instanceof LanUnavailableError) this.connected = false
      this.lastError = error instanceof Error ? error.message : 'Помилка локальної мережі'
      throw error
    }
  }

  /** Через інтернет ідуть вхід і звичайні команди. Оновлення програми (≈100 МБ) — лише в локальній мережі. */
  private relayable(payload: unknown): boolean {
    if ((payload as { channel?: string } | null)?.channel === 'desktop:lan-copy:export') return false
    const action = (payload as { action?: unknown } | null)?.action
    return this.config.secureTransport === 1 && this.relay?.available() === true && (action === 'probe' || action === 'login' || action === 'rpc')
  }

  private async requestViaInternet(payload: unknown, signal: AbortSignal | undefined, lanError: Error | null): Promise<unknown> {
    try {
      const result = await this.relay!.request(this.config.accessKey, payload, signal)
      this.route = 'internet'; this.connected = true; this.lastError = null
      return result
    } catch (error) {
      if (error instanceof RelayError) {
        // І через інтернет не вийшло: наступний запит знову почне з локальної мережі.
        this.route = 'lan'; this.connected = false
        this.lastError = describeNoRoute(lanError?.message ?? null, error)
        throw new LanUnavailableError(this.lastError)
      }
      // Відповів сам головний ПК (немає прав, невірний пароль…) — шлях через інтернет робочий.
      if (!(error instanceof Error && error.message === 'LAN_REQUEST_CANCELLED')) { this.route = 'internet'; this.connected = true }
      this.lastError = error instanceof Error ? error.message : 'Помилка локальної мережі'
      throw error
    }
  }

  /** Працюючи через інтернет, раз на пів хвилини тихо перевіряємо локальну мережу: вона швидша й не залежить від інтернету. */
  private probeLanInBackground(): void {
    if (this.lanProbing || Date.now() - this.lanProbeAt < 30_000) return
    this.lanProbeAt = Date.now(); this.lanProbing = true
    void (async () => {
      try {
        try { await this.performSecureRequest(this.secureCandidate(this.config), { action: 'probe' }) }
        catch (error) { if (!(await this.relocateHub())) throw error }
        if (this.config.mode === 'client') this.route = 'lan'
      } catch { /* головного ПК в локальній мережі досі немає — далі через інтернет */ }
      finally { this.lanProbing = false }
    })()
  }

  /** 04.12.2026: номер передачі цього головного ПК для сервера (див. internetRelay.ts). null — це не головний ПК. */
  relayId(): string | null {
    if (this.config.mode !== 'hub' || !this.config.allowedUserId) return null
    try { return lanRelayId(this.config.accessKey) } catch { return null }
  }

  /**
   * 04.12.2026: пакет ПК менеджера, який приїхав через сервер. Обробляється тим самим кодом, що й пакет із локальної
   * мережі: розпечатати кодом підключення, перевірити працівника, виконати, запечатати відповідь. Код для телефонів
   * тут не діє. Разом із відповіддю — одноразове число й час головного ПК (вони не таємні: без них запит не запечатати).
   */
  async handleRelay(input: unknown): Promise<RelayHubAnswer | (RelayHubTime & { service: 'forsage-lan'; version: 3; bootstrap: 1 })> {
    if (this.config.mode !== 'hub') throw new Error('Цей компʼютер не головний ПК каси')
    const time = (): RelayHubTime => ({ nonce: this.hubNonce, serverTime: Date.now() })
    const request = input as { kind?: unknown; wire?: unknown } | null
    if (request?.kind === 'bootstrap') return { service: 'forsage-lan', version: LAN_PROTOCOL_VERSION, bootstrap: LAN_BOOTSTRAP_VERSION, ...time() }
    if (request?.kind !== 'secure') throw new Error('Некоректний пакет передачі')
    const sealed = await this.answerSecure(async () => request.wire, 'relay')
    return sealed ? { status: 'ok', wire: sealed, ...time() } : { status: 'rejected', ...time() }
  }

  /**
   * Спільне для локальної мережі й передачі через сервер: розпечатати запит, виконати, запечатати відповідь.
   * null — запит не прийнято (не той код, прострочений, повтор) і НЕ виконано; подробиць назовні не даємо.
   */
  private async answerSecure(readWire: () => Promise<unknown>, source: 'lan' | 'relay'): Promise<SecureEnvelope | null> {
    let envelope: SecureEnvelope | undefined
    let claimed = false
    let replyKey = this.config.accessKey
    let fromPhone = false
    try {
      if (this.secureFlights >= 8) throw new Error('LAN_BUSY')
      this.secureFlights++; claimed = true
      const wire = await readWire()
      // 27.11.2026: спершу код ПК менеджера; не підійшов — код для телефонів (якщо власник його ввімкнув). Телефони — лише Wi-Fi.
      let opened: ReturnType<typeof openLanEnvelope>
      try { opened = openLanEnvelope(wire, this.config.accessKey, 'request', { hubNonce: this.hubNonce }); replyKey = this.config.accessKey }
      catch (error) {
        const phoneKey = source === 'lan' ? this.services.phone?.key() : null
        if (!phoneKey) throw error
        opened = openLanEnvelope(wire, phoneKey, 'request', { hubNonce: this.hubNonce }); replyKey = phoneKey; fromPhone = true
      }
      this.replayGuard.claim(opened.envelope.requestId, opened.envelope.deadline)
      envelope = opened.envelope
      const result = fromPhone ? await this.services.phone!.dispatch(decodeTransport(opened.value)) : await this.dispatchSecure(decodeTransport(opened.value), source)
      return sealLanEnvelope(encodeTransport({ ok: true, result }), replyKey, 'response', envelope)
    } catch (error) {
      // Unauthenticated failures do not disclose parsing, key, account or crypto details.
      if (!envelope) return null
      const message = error instanceof Error ? error.message.slice(0, 500) : 'Помилка локальної мережі'
      return sealLanEnvelope({ ok: false, error: message }, replyKey, 'response', envelope)
    } finally { if (claimed) this.secureFlights-- }
  }

  /**
   * 07.12.2026 (ownerPairing.ts): головний ПК перевіряє телефон і пароль власника чи адміністратора з нового ПК
   * і віддає йому код підключення. null — конверт не розпечатано (не відповідаємо подробицями).
   */
  private async answerOwnerPair(readBody: () => Promise<unknown>): Promise<SecureEnvelope | null> {
    if (this.config.mode !== 'hub') return null
    let claimed = false
    try {
      if (this.secureFlights >= 8) return null
      this.secureFlights++; claimed = true
      let code: string, envelope: SecureEnvelope, value: unknown
      try {
        const body = await readBody() as { clientKey?: unknown; wire?: unknown } | null
        code = pairSessionCode(this.pairKeys.privateKey, body?.clientKey, this.hubNonce)
        const opened = openLanEnvelope(body?.wire, code, 'request', { hubNonce: this.hubNonce })
        this.replayGuard.claim(opened.envelope.requestId, opened.envelope.deadline)
        envelope = opened.envelope; value = opened.value
      } catch { return null }
      try {
        this.pairLimiter.assertAllowed()
        const { phone, password } = ownerPairRequest(value)
        if (!this.services.authenticate) throw new Error('Головний ПК не підтримує підключення без інтернету')
        let profile: Partial<LanPublicProfile> | null
        try { profile = await this.services.authenticate(phone, password) as Partial<LanPublicProfile> | null }
        catch (error) {
          // Однаковий пароль у двох працівників — не невдала спроба: новий ПК попросить номер телефону.
          if (error instanceof Error && error.message.includes('кілька працівників')) throw new Error('Цей пароль мають кілька працівників. Вкажіть ще номер телефону.')
          this.pairLimiter.fail(); throw new Error(phone ? 'Невірний номер телефону або пароль' : 'Невірний пароль')
        }
        if (!profile || profile.is_active !== true) { this.pairLimiter.fail(); throw new Error('Працівник не знайдений або заблокований на головному ПК') }
        // Правильний пароль, але працівнику не дозволено працювати з інших ПК, — не «невдала спроба», а відмова.
        if (!canPairOtherPc(profile.role, typeof profile.id === 'string' && isAllowedUser(this.config, profile.id))) {
          throw new Error('Власник не дозволив цьому працівнику працювати з інших ПК. Головний ПК → «Налаштування» → мережа.')
        }
        this.pairLimiter.succeed()
        return sealLanEnvelope({ ok: true, result: { accessKey: this.config.accessKey } }, code, 'response', envelope)
      } catch (error) {
        return sealLanEnvelope({ ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'Підключення відхилено' }, code, 'response', envelope)
      }
    } finally { if (claimed) this.secureFlights-- }
  }

  /**
   * 07.12.2026: новий ПК підключається до знайденого (чи введеного) головного ПК логіном власника — без коду й інтернету.
   * Код, отриманий від головного ПК, проходить ту саму перевірку, що й введений вручну (pairRemote).
   */
  async pairWithOwner(input: { hubAddress: string; port?: number; phone: string; password: string }): Promise<LanStatus> {
    const hubAddress = privateHubAddress(input.hubAddress, input.port ?? DEFAULT_PORT)
    const challenge = await this.fetchSecureJson(`${hubAddress}/forsage-lan/bootstrap`, { method: 'GET' }, 3000, 4096)
    const payload = challenge.payload as { service?: unknown; version?: unknown; bootstrap?: unknown; nonce?: unknown; serverTime?: unknown; pairKey?: unknown } | null
    if (challenge.response.status !== 200 || payload?.service !== 'forsage-lan' || payload.version !== LAN_PROTOCOL_VERSION || payload.bootstrap !== LAN_BOOTSTRAP_VERSION || typeof payload.nonce !== 'string') {
      throw new Error('Головний ПК не підтримує захищене підключення. Оновіть обидва ПК.')
    }
    if (typeof payload.pairKey !== 'string') throw new Error('Програма на головному ПК старіша й не вміє підключати новий ПК логіном власника. Оновіть головний ПК або введіть код підключення.')
    const receivedAt = performance.now()
    const keys = createPairKeys()
    const code = pairSessionCode(keys.privateKey, payload.pairKey, payload.nonce)
    const context = lanRequestContext(payload.nonce, payload.serverTime)
    const wire = sealLanEnvelope({ action: 'owner-pair', phone: input.phone, password: input.password }, code, 'request', context)
    const reply = await this.fetchSecureJson(`${hubAddress}${OWNER_PAIR_PATH}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientKey: keys.publicKey, wire }) }, 30_000, 64 * 1024)
    if (reply.response.status === 401) throw new Error('Головний ПК не прийняв запит підключення. Спробуйте ще раз.')
    if (reply.response.status !== 200) throw new Error(`Головний ПК відхилив підключення (${reply.response.status})`)
    let decoded: { ok?: boolean; result?: { accessKey?: unknown }; error?: unknown }
    try { decoded = openLanEnvelope(reply.payload, code, 'response', context, Number(payload.serverTime) + Math.ceil(performance.now() - receivedAt)).value as typeof decoded }
    catch { throw new Error('Не вдалося перевірити відповідь головного ПК. Підключення не збережено.') }
    if (decoded?.ok !== true) throw new Error(typeof decoded?.error === 'string' ? decoded.error : 'Головний ПК відхилив підключення')
    if (typeof decoded.result?.accessKey !== 'string') throw new Error('Головний ПК не віддав код підключення')
    return this.pairRemote({ hubAddress, accessKey: decoded.result.accessKey, port: Number(new URL(hubAddress).port) })
  }

  private async performSecureRequest(candidate: LanPairCandidate, payload: unknown, signal?: AbortSignal): Promise<unknown> {
    const challenge = await this.fetchSecureJson(`${candidate.hubAddress}/forsage-lan/bootstrap`, { method: 'GET' }, 3000, 4096, signal)
      .catch(error => { if (error instanceof LanUnavailableError) (error as LanUnavailableError & { beforeSend?: boolean }).beforeSend = true; throw error })
    if (challenge.response.status !== 200 || challenge.payload?.service !== 'forsage-lan' || challenge.payload?.version !== LAN_PROTOCOL_VERSION || challenge.payload?.bootstrap !== LAN_BOOTSTRAP_VERSION || !/^[a-f0-9]{32}$/.test(challenge.payload?.nonce ?? '')) {
      throw new Error('Головний ПК не підтримує захищене підключення. Оновіть обидва ПК.')
    }
    const receivedAt = performance.now()
    const context = lanRequestContext(String(challenge.payload.nonce), challenge.payload.serverTime)
    const body = JSON.stringify(sealLanEnvelope(encodeTransport(payload), candidate.accessKey, 'request', context))
    const reply = await this.fetchSecureJson(`${candidate.hubAddress}/forsage-lan/secure`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, 30_000, SECURE_MAX_WIRE_BYTES, signal)
    if (reply.response.status === 401) throw new Error('Невірний код підключення або захищений запит відхилено')
    if (reply.response.status !== 200) throw new Error(`Головний ПК відхилив захищений запит (${reply.response.status})`)
    let decoded: { ok?: boolean; result?: unknown; error?: string }
    try { decoded = decodeTransport(openLanEnvelope(reply.payload, candidate.accessKey, 'response', context, Number(challenge.payload.serverTime) + Math.ceil(performance.now() - receivedAt)).value) as typeof decoded }
    catch { throw new Error('Не вдалося перевірити захищену відповідь головного ПК. Дані не прийнято.') }
    if (decoded?.ok !== true) throw new Error(typeof decoded?.error === 'string' ? decoded.error : 'Головний ПК відхилив операцію')
    return decoded.result
  }

  private currentHubSession(userId?: unknown, tenantId?: unknown): LanSession {
    if (!anyStaffAllowed(this.config)) throw new Error('Цей код підключення видано іншому працівнику')
    const allowed = allowedUserIds(this.config)
    // 21.11.2026 (прохання власника): з ПК менеджера, крім працівника, якому видано код,
    // може входити й активний власник (його пароль так само перевіряє головний ПК).
    // 07.12.2026: дозволених працівників може бути кілька (allowedUsers.ts).
    const target = userId === undefined ? allowed[0] : userId
    if (typeof target !== 'string' || !target) throw new Error('Цей код підключення видано іншому працівнику')
    const session = this.resolveSession(target)
    if (!isAllowedUser(this.config, target) && session?.role !== 'owner') throw new Error('Власник не дозволив цьому працівнику працювати з інших ПК. Головний ПК → «Налаштування» → мережа.')
    if (!session || session.id !== target || !session.tenant_id || !session.role || session.role === 'tire_worker') throw new Error('Працівник не знайдений або заблокований на головному ПК')
    if (tenantId !== undefined && tenantId !== session.tenant_id) throw new Error('Невірний магазин підключення')
    return session
  }

  private validateUpdateChunk(value: LanUpdateChunk): void {
    if (!value || typeof value.releaseId !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(value.releaseId)
      || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.sha256)
      || !Number.isSafeInteger(value.offset) || value.offset < 0 || !Number.isSafeInteger(value.length)
      || value.length < 1 || value.length > 1024 * 1024 || !Number.isSafeInteger(value.offset + value.length)) throw new Error('Некоректний фрагмент оновлення')
  }

  private async dispatchSecure(payload: unknown, source: 'lan' | 'relay' = 'lan'): Promise<unknown> {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Некоректна мережева команда')
    const input = payload as Record<string, unknown>
    // 04.12.2026: оновлення програми (≈100 МБ шматками) через сервер не передається — лише в локальній мережі.
    if (source === 'relay' && (input.action === 'update-metadata' || input.action === 'update-chunk')) throw new Error('Оновлення програми передається лише в локальній мережі з головним ПК')
    if (input.action === 'probe') {
      if (!anyStaffAllowed(this.config)) throw new Error('Цей код підключення видано іншому працівнику')
      return { service: 'forsage-lan', version: LAN_PROTOCOL_VERSION, bootstrap: LAN_BOOTSTRAP_VERSION, offlineAuth: Boolean(this.services.authenticate), updates: Boolean(this.services.updateMetadata && this.services.updateChunk) } satisfies LanBootstrapCapability
    }
    if (input.action === 'login') {
      if (!this.services.authenticate) throw new Error('Головний ПК не підтримує перший вхід без інтернету')
      if (typeof input.phone !== 'string' || input.phone.length > 64 || typeof input.password !== 'string' || !input.password || input.password.length > 1024) throw new Error('Введіть пароль')
      if (!anyStaffAllowed(this.config)) throw new Error('Цей код підключення видано іншому працівнику')
      const profile = await this.services.authenticate(input.phone, input.password) as Partial<LanPublicProfile> | null
      const session = this.currentHubSession(profile?.id, profile?.tenant_id)
      if (!profile || profile.id !== session.id || profile.tenant_id !== session.tenant_id || profile.role !== session.role || profile.is_active !== true) throw new Error('Працівник не знайдений або заблокований на головному ПК')
      return { ...session, full_name: typeof profile.full_name === 'string' ? profile.full_name.slice(0, 300) : '', phone: typeof profile.phone === 'string' && profile.phone ? profile.phone.slice(0, 64) : input.phone, is_active: true } satisfies LanPublicProfile
    }
    if (typeof input.user_id !== 'string' || typeof input.tenant_id !== 'string') throw new Error('Потрібен вхід працівника')
    const session = this.currentHubSession(input.user_id, input.tenant_id)
    if (input.action === 'rpc') {
      if (source === 'relay' && input.channel === 'desktop:lan-copy:export') throw new Error('Копія доступна лише в локальній мережі')
      this.rememberClient(input.client_build)
      if (typeof input.channel !== 'string' || !isLanProxyChannel(input.channel) || !Array.isArray(input.args)) throw new Error('Цю команду не можна виконувати через мережу')
      return this.invokeRemote(input.channel, input.args, session)
    }
    if (input.action === 'update-metadata') {
      if (!this.services.updateMetadata) throw new Error('Оновлення з головного ПК ще недоступне')
      return this.services.updateMetadata(session)
    }
    if (input.action === 'update-chunk') {
      if (!this.services.updateChunk) throw new Error('Оновлення з головного ПК ще недоступне')
      const chunk = input.input as LanUpdateChunk
      this.validateUpdateChunk(chunk)
      const result = await this.services.updateChunk({ releaseId: chunk.releaseId, sha256: chunk.sha256, offset: chunk.offset, length: chunk.length }, session)
      if (result.offset !== chunk.offset || !(result.data instanceof Uint8Array) || result.data.byteLength > chunk.length) throw new Error('Некоректний фрагмент оновлення')
      return { offset: result.offset, data: result.data }
    }
    throw new Error('Команду не знайдено')
  }

  private async fetchSecureJson(url: string, init: RequestInit, timeoutMs: number, maxBytes: number, signal?: AbortSignal): Promise<{ response: Response; payload: any }> {
    const controller = new AbortController()
    const cancelled = () => controller.abort()
    if (signal?.aborted) throw new Error('LAN_REQUEST_CANCELLED')
    signal?.addEventListener('abort', cancelled, { once: true })
    let timedOut = false
    const timeout = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
    try {
      let response: Response
      try { response = await fetch(url, { ...init, redirect: 'manual', signal: controller.signal }) }
      catch (error) { if (signal?.aborted) throw new Error('LAN_REQUEST_CANCELLED'); throw new LanUnavailableError(describeLanConnectFailure(error, timedOut, otherNetworkReason(url))) }
      if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw new Error('Перенаправлення захищеного LAN-запиту заборонено') }
      const chunks: Uint8Array[] = []; let size = 0
      const reader = response.body?.getReader()
      if (!reader) throw new Error('Порожня відповідь головного ПК')
      for (;;) {
        let part: ReadableStreamReadResult<Uint8Array>
        try { part = await reader.read() }
        catch { if (signal?.aborted) throw new Error('LAN_REQUEST_CANCELLED'); throw new LanUnavailableError('З’єднання з головним ПК перервано') }
        if (part.done) break
        size += part.value.byteLength
        if (size > maxBytes) { await reader.cancel(); throw new Error('Головний ПК повернув забагато даних') }
        chunks.push(part.value)
      }
      let payload: unknown
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
      catch { throw new Error('Некоректна відповідь головного ПК') }
      return { response, payload }
    } finally { clearTimeout(timeout); signal?.removeEventListener('abort', cancelled) }
  }

  async startConfigured(): Promise<void> {
    try {
      await this.restart()
      if (this.config.mode === 'client') await this.testConnection()
    } catch (error) {
      // Невірна IP-адреса, вимкнений головний ПК або зайнятий порт не повинні
      // блокувати запуск Forsage. Користувач виправить адресу в налаштуваннях.
      this.connected = false
      this.lastError = error instanceof Error ? error.message : 'Локальна мережа недоступна'
    }
  }

  async stop(): Promise<void> {
    const discovery = this.discoverySocket
    this.discoverySocket = null
    if (discovery) await new Promise<void>(resolve => { try { discovery.close(() => resolve()) } catch { resolve() } })
    const server = this.server
    this.server = null
    if (!server) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  async testConnection(): Promise<LanStatus> {
    if (this.config.mode === 'hub') return this.getStatus()
    if (this.config.mode !== 'client') throw new Error('Оберіть режим компʼютера менеджера')
    try {
      if (this.config.secureTransport === 1) {
        // 04.12.2026: перевірка йде тим самим шляхом, що й робота: локальна мережа, а немає в ній головного ПК — інтернет.
        this.assertCapability(await this.secureClientRequest({ action: 'probe' }))
        this.connected = true; this.lastError = null
        return this.getStatus()
      }
      const { response, payload: health } = await this.fetchWithTimeout(`${this.config.hubAddress}/forsage-lan/health`, {
        headers: { Authorization: `Bearer ${this.config.accessKey}` },
      }, 3_000)
      if (!response.ok) throw new Error(response.status === 401 ? 'Невірний код підключення' : `Головний ПК відповів з помилкою ${response.status}`)
      if (health?.service !== 'forsage-lan' || health.version !== LAN_PROTOCOL_VERSION) throw new Error('Несумісні версії програм. Оновіть обидва ПК однією збіркою.')
      this.connected = true
      this.lastError = null
      return this.getStatus()
    } catch (error) {
      this.connected = false
      this.lastError = error instanceof Error ? error.message : 'Головний ПК недоступний'
      throw new Error(`Не вдалося підключитися до головного ПК: ${this.lastError}`)
    }
  }

  async invoke(channel: string, args: unknown[], session: LanSession): Promise<unknown> {
    if (this.config.mode !== 'client' || !isLanProxyChannel(channel)) {
      throw new Error('LAN_PROXY_NOT_CONFIGURED')
    }
    if (this.config.secureTransport === 1) return this.secureClientRequest({ action: 'rpc', channel, args, user_id: session.id, tenant_id: session.tenant_id, client_build: this.services.clientBuild ?? null })
    let response: Response
    let payload: { ok?: boolean; result?: unknown; error?: string } | null
    try {
      const reply = await this.fetchWithTimeout(`${this.config.hubAddress}/forsage-lan/rpc`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.accessKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(encodeTransport({ channel, args, user_id: session.id, protocol_version: LAN_PROTOCOL_VERSION, client_build: this.services.clientBuild ?? null })),
      }, ['desktop:orders:list', 'desktop:orders:get', 'desktop:orders:accept-offline'].includes(channel) ? 3_000 : 30_000)
      response = reply.response
      payload = reply.payload
    } catch (error) {
      this.connected = false
      this.lastError = error instanceof Error ? error.message : 'Головний ПК недоступний'
      throw new LanUnavailableError(`Немає звʼязку з головним ПК каси. Складські операції та оплати недоступні: ${this.lastError}`)
    }
    if ((response.ok && !payload) || response.status >= 500 || response.status === 408 || response.status === 429) {
      this.connected = false
      this.lastError = 'Головний ПК не підтвердив результат операції. Перевірте зв’язок.'
      throw new LanUnavailableError(this.lastError)
    }
    this.connected = true
    this.lastError = null
    if (!response.ok || payload?.ok !== true) {
      throw new Error(payload?.error || `Головний ПК відповів з помилкою ${response.status}`)
    }
    return decodeTransport(payload.result)
  }

  private async restart(): Promise<void> {
    await this.stop()
    this.connected = false
    this.lastError = null
    this.route = 'lan'
    if (this.config.mode !== 'hub') return
    await this.startHub()
  }

  private async startHub(): Promise<void> {
    if (this.config.accessKey.length < 16) {
      this.config.accessKey = randomBytes(16).toString('hex')
      writeFileSync(path.join(this.dataRoot, CONFIG_FILE), JSON.stringify(this.config, null, 2), 'utf8')
    }
    this.hubNonce = secureNonce()
    this.replayGuard = new LanReplayGuard()
    this.pairKeys = createPairKeys()
    const server = createServer(async (request, response) => {
      response.setHeader('Content-Type', 'application/json; charset=utf-8')
      response.setHeader('Cache-Control', 'no-store')
      if (!isPrivateLanAddress(request.socket.remoteAddress)) {
        response.writeHead(403).end(JSON.stringify({ ok: false, error: 'Доступ дозволено лише з локальної мережі' }))
        return
      }
      if (request.method === 'GET' && request.url === '/forsage-lan/bootstrap') {
        response.writeHead(200).end(JSON.stringify({ service: 'forsage-lan', version: LAN_PROTOCOL_VERSION, bootstrap: LAN_BOOTSTRAP_VERSION, nonce: this.hubNonce, serverTime: Date.now(), pairKey: this.pairKeys.publicKey }))
        return
      }
      if (request.method === 'POST' && request.url === OWNER_PAIR_PATH) {
        const sealed = await this.answerOwnerPair(async () => JSON.parse(await this.readBody(request, 64 * 1024)) as unknown)
        if (!sealed) response.writeHead(401).end(JSON.stringify({ ok: false, error: 'LAN_SECURE_REJECTED' }))
        else response.writeHead(200).end(JSON.stringify(sealed))
        return
      }
      if (request.method === 'POST' && request.url === '/forsage-lan/secure') {
        // 04.12.2026: сама обробка — в answerSecure (та сама для пакета, що приїхав через сервер).
        const sealed = await this.answerSecure(async () => JSON.parse(await this.readBody(request, SECURE_MAX_WIRE_BYTES)) as unknown, 'lan')
        if (!sealed) response.writeHead(401).end(JSON.stringify({ ok: false, error: 'LAN_SECURE_REJECTED' }))
        else response.writeHead(200).end(JSON.stringify(sealed))
        return
      }
      const suppliedKey = String(request.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
      if (!sameSecret(suppliedKey, this.config.accessKey)) {
        response.writeHead(401).end(JSON.stringify({ ok: false, error: 'Невірний код підключення' }))
        return
      }
      if (request.method === 'GET' && request.url === '/forsage-lan/health') {
        response.writeHead(200).end(JSON.stringify({ ok: true, service: 'forsage-lan', version: LAN_PROTOCOL_VERSION }))
        return
      }
      if (request.method !== 'POST' || request.url !== '/forsage-lan/rpc') {
        response.writeHead(404).end(JSON.stringify({ ok: false, error: 'Команду не знайдено' }))
        return
      }
      try {
        const body = await this.readBody(request)
        const decoded = decodeTransport(JSON.parse(body)) as { channel?: unknown; args?: unknown; user_id?: unknown; protocol_version?: unknown; client_build?: unknown }
        if (decoded.protocol_version !== LAN_PROTOCOL_VERSION) throw new Error('Несумісні версії програм. Оновіть обидва ПК однією збіркою.')
        this.rememberClient(decoded.client_build)
        const channel = String(decoded.channel ?? '')
        if (!isLanProxyChannel(channel)) throw new Error('Цю команду не можна виконувати через мережу')
        const requestedUserId = String(decoded.user_id ?? '')
        if (!requestedUserId) throw new Error('Цей код підключення видано іншому працівнику')
        const session = this.currentHubSession(requestedUserId)
        const result = await this.invokeRemote(channel, Array.isArray(decoded.args) ? decoded.args : [], session)
        response.writeHead(200).end(JSON.stringify(encodeTransport({ ok: true, result })))
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Помилка локальної мережі'
        response.writeHead(message.includes('прав') ? 403 : 400).end(JSON.stringify({ ok: false, error: message }))
      }
    })
    server.maxConnections = 64
    server.requestTimeout = 35_000
    server.headersTimeout = 10_000
    server.on('error', (error) => {
      this.lastError = error.message
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.config.port, '0.0.0.0', () => {
        server.off('error', reject)
        resolve()
      })
    })
    this.server = server
    this.connected = true
    if (this.services.authenticate && this.services.discovery !== false) {
      // A blocked UDP port does not stop the already working TCP hub/manual pairing.
      try { this.discoverySocket = await startLanDiscovery(this.config.port, this.services.discovery) }
      catch { this.lastError = 'Автопошук недоступний. Головний ПК можна підключити за його локальною IP-адресою.' }
    }
  }

  private readBody(request: NodeJS.ReadableStream, limit = MAX_BODY_BYTES): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0
      request.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) {
          chunks.length = 0
          reject(new Error('Передано забагато даних'))
          return
        }
        chunks.push(chunk)
      })
      request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      request.on('error', reject)
    })
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<{ response: Response; payload: any }> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, { ...init, signal: controller.signal })
      // Keep the deadline until the body is read; headers alone are not an acknowledgment.
      const payload = await response.json().catch(error => { if (controller.signal.aborted) throw error; return null })
      return { response, payload }
    } finally {
      clearTimeout(timeout)
    }
  }
}
