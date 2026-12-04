import { performance } from 'node:perf_hooks'
import { decodeTransport, encodeTransport } from './transportCodec'
import { LAN_BOOTSTRAP_VERSION, lanRelayId, openLanEnvelope, sealLanEnvelope, secureNonce, type SecureEnvelope } from './secureTransport'

/**
 * 04.12.2026 (власник: «ПК менеджера знову відлетів і оновлення не встановились… так, роби»).
 *
 * ПК менеджера стояв в іншій мережі, ніж головний ПК (інший Wi-Fi чи роздача з телефона), і не працював зовсім.
 * Тут — запасний шлях: коли головного ПК в локальній мережі не видно, той самий запечатаний запит іде через сервер.
 *   • Протокол той самий, що й у локальній мережі (secureTransport): запит запечатано кодом підключення двох ПК,
 *     сервер його не читає й змінити не може; вхід і права працівника перевіряє головний ПК.
 *   • Сервер за «номером передачі» (lanRelayId) лише знаходить магазин і кладе пакет у чергу, яку головний ПК
 *     забирає своїм ключем — так само, як запити вебу й телефона.
 *   • Локальна мережа лишається головною: без інтернету все працює, як раніше; щойно головний ПК знову видно
 *     в мережі — робота повертається туди сама (це вирішує localNetwork.ts).
 * Оновлення програми (≈100 МБ) цим шляхом не передається — воно приходить лише в локальній мережі.
 */
export const LAN_RELAY_CHANNEL = 'desktop:lan:relay'
/** Скільки запит дійсний на головному ПК. Менше за його межу (35 с): запас на неточність годинника. */
export const RELAY_LIFETIME_MS = 33_000
/** Скільки чекаємо відповідь на запит, який головний ПК уже забрав і виконує. */
export const RELAY_PENDING_MS = 120_000
const RELAY_POST_TIMEOUT_MS = 70_000

export type RelayFailure =
  /** У цій збірці немає адреси сервера. */
  | 'not-configured'
  /** До сервера не достукатись: на цьому ПК немає інтернету. */
  | 'no-internet'
  /** Сервер не знає такого номера: головний ПК на старій збірці або ще не виходив на звʼязок із сервером. */
  | 'unknown'
  /** Головний ПК не на звʼязку із сервером (вимкнений, без інтернету) — запит не виконано. */
  | 'till-offline'
  /** Головний ПК передачу не прийняв (стара збірка, він не головний). */
  | 'refused'
  /** Головний ПК запит забрав, але відповіді не дочекалися. */
  | 'no-answer'
  | 'server'

export class RelayError extends Error {
  constructor(readonly reason: RelayFailure, message: string) { super(message); this.name = 'RelayError' }
}

export interface RelayResponse { status: number; json(): Promise<unknown> }
export interface InternetRelayDeps {
  fetch(url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; signal: AbortSignal }): Promise<RelayResponse>
  /** Адреса сервера без кінцевої риски; null — у цій збірці сервер не налаштовано. */
  apiUrl(): string | null
  /** Рівний годинник (мс), який не стрибає разом із системним. */
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** Що головний ПК відповідає на пакет передачі (див. LocalNetworkCoordinator.handleRelay). */
export interface RelayHubTime { nonce: string; serverTime: number }
export type RelayHubAnswer = ({ status: 'ok'; wire: SecureEnvelope } | { status: 'rejected' }) & RelayHubTime

interface Bootstrap extends RelayHubTime { relayId: string; at: number }

const hubTime = (value: unknown): RelayHubTime | null => {
  const input = value as Partial<RelayHubTime> | null
  return input && typeof input.nonce === 'string' && /^[a-f0-9]{32}$/.test(input.nonce) && Number.isSafeInteger(input.serverTime) && Number(input.serverTime) > 0
    ? { nonce: input.nonce, serverTime: Number(input.serverTime) } : null
}

export class InternetRelay {
  private boot: Bootstrap | null = null
  private readonly clock: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: InternetRelayDeps) {
    this.clock = deps.clock ?? (() => performance.now())
    this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  }

  /** Чи є взагалі куди звертатись (адреса сервера в збірці). */
  available(): boolean { return Boolean(this.deps.apiUrl()) }

  /**
   * Виконати запит на головному ПК через сервер. Повертає те саме, що й запит у локальній мережі.
   * RelayError — передача не вдалася (звʼязку немає); інша помилка — відповідь головного ПК (немає прав, невірний пароль…).
   */
  async request(accessKey: string, payload: unknown, signal?: AbortSignal): Promise<unknown> {
    const relayId = lanRelayId(accessKey)
    let boot = this.boot?.relayId === relayId ? this.boot : await this.bootstrap(relayId, signal)
    for (let attempt = 0; ; attempt++) {
      // Час головного ПК: його годинник на мить останньої відповіді плюс скільки минуло тут. Оцінка може лише
      // відставати (відповідь їхала), тож запит ніколи не «з майбутнього»; відстала надто — головний ПК відхилить, і ми повторимо.
      const context = { hubNonce: boot.nonce, requestId: secureNonce(), deadline: Math.round(boot.serverTime + (this.clock() - boot.at)) + RELAY_LIFETIME_MS }
      const wire = sealLanEnvelope(encodeTransport(payload), accessKey, 'request', context)
      const answer = await this.send(relayId, { kind: 'secure', wire }, signal) as Partial<RelayHubAnswer> | null
      const time = hubTime(answer)
      if (time) this.boot = { relayId, ...time, at: this.clock() }
      if (answer?.status === 'rejected') {
        // Головний ПК пакет не розпечатав і НЕ виконав: він перезапускався (інше одноразове число) або годинник розійшовся.
        // Один повтор зі свіжими даними безпечний; відхилив знову — код підключення не той.
        if (attempt === 0 && time) { boot = this.boot!; continue }
        throw new Error('Невірний код підключення або захищений запит відхилено')
      }
      if (answer?.status !== 'ok' || !answer.wire) throw new RelayError('refused', 'Головний ПК не підтримує роботу через інтернет. Оновіть на ньому програму.')
      let decoded: { ok?: boolean; result?: unknown; error?: string }
      // Відповідь прив'язана до номера нашого запиту самим шифром; строк дії тут не перевіряємо (момент = межа запиту):
      // довга дія через інтернет законно відповідає пізніше, ніж за 30 с.
      try { decoded = decodeTransport(openLanEnvelope(answer.wire, accessKey, 'response', context, context.deadline).value) as typeof decoded }
      catch { throw new Error('Не вдалося перевірити захищену відповідь головного ПК. Дані не прийнято.') }
      if (decoded?.ok !== true) throw new Error(typeof decoded?.error === 'string' ? decoded.error : 'Головний ПК відхилив операцію')
      return decoded.result
    }
  }

  private async bootstrap(relayId: string, signal?: AbortSignal): Promise<Bootstrap> {
    const reply = await this.send(relayId, { kind: 'bootstrap' }, signal) as { service?: unknown; version?: unknown; bootstrap?: unknown } | null
    const time = hubTime(reply)
    if (!time || reply?.service !== 'forsage-lan' || reply.version !== 3 || reply.bootstrap !== LAN_BOOTSTRAP_VERSION) {
      throw new RelayError('refused', 'Головний ПК не підтримує роботу через інтернет. Оновіть на ньому програму.')
    }
    this.boot = { relayId, ...time, at: this.clock() }
    return this.boot
  }

  private async send(relayId: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    const base = this.deps.apiUrl()
    if (!base) throw new RelayError('not-configured', 'У цій збірці не налаштовано адресу сервера')
    const url = base.replace(/\/$/, '') + '/api/v1/lan-relay'
    // Заголовок каси: сервер приймає цю адресу лише від програми.
    const headers = { 'Content-Type': 'application/json', 'X-Forsage-Client': 'desktop', 'X-Forsage-Relay': relayId }
    const first = await this.call(url, { method: 'POST', headers, body: JSON.stringify(body) }, RELAY_POST_TIMEOUT_MS, signal)
    if (first.status === 200) return (first.payload as { data?: unknown } | null)?.data ?? null
    if (first.status !== 202) throw this.refusal(first.status, first.payload)
    // Головний ПК запит забрав і ще виконує. Чекаємо відповідь ЗА НОМЕРОМ ТОГО САМОГО ЗАПИТУ — удруге не надсилаємо.
    const id = String((first.payload as { pending?: { id?: unknown } } | null)?.pending?.id ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new RelayError('server', 'Сервер передачі відповів незрозуміло')
    const started = this.clock()
    for (let turn = 0; this.clock() - started < RELAY_PENDING_MS; turn++) {
      await this.sleep(turn < 10 ? 1_000 : 2_500)
      if (signal?.aborted) throw new Error('LAN_REQUEST_CANCELLED')
      let state: { status?: string; result?: unknown; error?: string } | null
      try {
        const reply = await this.call(`${url}/${id}`, { method: 'GET', headers }, 15_000, signal)
        if (reply.status !== 200) { if (reply.status >= 500 || reply.status === 429) continue; throw this.refusal(reply.status, reply.payload) }
        state = (reply.payload as { data?: typeof state } | null)?.data ?? null
      } catch (error) { if (error instanceof RelayError && error.reason === 'no-internet') continue; throw error }
      if (state?.status === 'done') return state.result ?? null
      if (state?.status === 'failed') throw new RelayError('refused', 'Головний ПК не підтримує роботу через інтернет. Оновіть на ньому програму.')
      if (state?.status === 'expired') throw new RelayError('till-offline', 'Головний ПК не забрав запит. Дію не виконано.')
    }
    throw new RelayError('no-answer', 'Головний ПК не встиг відповісти через інтернет. Перевірте результат, перш ніж повторювати дію.')
  }

  private refusal(status: number, payload: unknown): RelayError {
    const error = (payload as { error?: { code?: unknown; message?: unknown } } | null)?.error
    const code = String(error?.code ?? '')
    if (code === 'LAN_RELAY_UNKNOWN') return new RelayError('unknown', 'Головний ПК ще не дозволив цьому компʼютеру працювати через інтернет')
    if (code === 'TILL_OFFLINE') return new RelayError('till-offline', 'Головний ПК не на звʼязку із сервером')
    if (code === 'TILL_REFUSED') return new RelayError('refused', 'Головний ПК не підтримує роботу через інтернет. Оновіть на ньому програму.')
    return new RelayError('server', `Сервер передачі відповів з помилкою ${status}`)
  }

  private async call(url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }, timeoutMs: number, signal?: AbortSignal): Promise<{ status: number; payload: unknown }> {
    if (signal?.aborted) throw new Error('LAN_REQUEST_CANCELLED')
    const controller = new AbortController()
    const cancelled = () => controller.abort()
    signal?.addEventListener('abort', cancelled, { once: true })
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await this.deps.fetch(url, { ...init, signal: controller.signal })
      const payload = await response.json().catch(() => null)
      return { status: response.status, payload }
    } catch {
      if (signal?.aborted) throw new Error('LAN_REQUEST_CANCELLED')
      throw new RelayError('no-internet', 'Немає звʼязку із сервером: на цьому компʼютері немає інтернету')
    } finally { clearTimeout(timeout); signal?.removeEventListener('abort', cancelled) }
  }
}

/**
 * Одне пояснення, коли не вийшло ні в локальній мережі, ні через інтернет. Спершу — причина в локальній мережі
 * (вона каже, що зробити: «підключіть до тієї самої мережі»), далі — чому не допоміг інтернет.
 */
export function describeNoRoute(lanMessage: string | null, relay: RelayError): string {
  const lan = (lanMessage ?? '').trim()
  switch (relay.reason) {
    case 'no-internet':
      return lan ? `${lan} Інтернету на цьому компʼютері теж немає, тому працювати через інтернет не вийшло.` : relay.message
    case 'till-offline':
      return (lan ? lan + ' ' : 'Немає зв’язку з головним ПК. ')
        + 'Через інтернет головний ПК теж не відповідає: його вимкнено, на ньому не запущено програму або немає інтернету.'
    case 'unknown':
      return (lan ? lan + ' ' : 'Немає зв’язку з головним ПК. ')
        + 'Через інтернет зʼєднатись поки не можна: головний ПК із новою версією програми ще не виходив на звʼязок із сервером.'
    case 'no-answer':
      return relay.message
    case 'refused':
      return lan ? `${lan} Через інтернет теж не вийшло: ${relay.message}` : relay.message
    default:
      return lan || relay.message
  }
}
