import { API_BASE_URL } from '@/lib/apiBaseUrl'
import { decodeRpcValue } from '@/lib/tillRpcCodec'

/**
 * 02.12.2026 (власник: «на третьому ПК програма просить вручну ввести IP — а ми обговорювали, що в одній мережі або через
 * інтернет програма підключиться сама»). Якщо пошук у мережі не знайшов головний ПК, власник чи адміністратор входить тут
 * своїм логіном: програма бере разовий токен сервера (вхід на самій касі НЕ створюється — новий ПК лишається порожнім, як
 * того вимагає підключення), питає головний ПК через сервер (till-rpc, канал desktop:pc:pairing) його адреси й код
 * і пробує підключитися до кожної адреси. Токен ніде не зберігається.
 */
export const PC_PAIRING_CHANNEL = 'desktop:pc:pairing'
export interface InternetPairing { hosts: string[]; port: number; accessKey: string }
type Fetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

async function postJson(fetcher: Fetch, path: string, body: unknown, token?: string): Promise<unknown> {
  const response = await fetcher(API_BASE_URL + path, { method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, signal: AbortSignal.timeout(60_000) })
  const payload = await response.json().catch(() => null) as { error?: { message?: unknown }; message?: unknown } | null
  if (!response.ok) {
    const message = typeof payload?.error?.message === 'string' ? payload.error.message : typeof payload?.message === 'string' ? payload.message : ''
    if (response.status === 401) throw new Error('Невірний номер телефону або пароль')
    if (response.status === 403) throw new Error('Підключити новий ПК через інтернет може лише власник або адміністратор')
    throw new Error(message || 'Головний ПК не відповів через інтернет. Він має бути ввімкнений і на звʼязку.')
  }
  return payload
}

/** Адреси й код головного ПК — через інтернет, від імені власника чи адміністратора. */
export async function pairingViaInternet(phone: string, password: string, fetcher: Fetch = fetch as unknown as Fetch): Promise<InternetPairing> {
  if (!phone.trim() || !password) throw new Error('Вкажіть номер телефону й пароль власника чи адміністратора')
  const login = await postJson(fetcher, '/api/v1/auth/login', { phone: phone.trim(), password }) as { access_token?: unknown; user?: { role?: unknown } }
  if (typeof login?.access_token !== 'string') throw new Error('Сервер не підтвердив вхід. Спробуйте ще раз.')
  if (login.user?.role !== 'owner' && login.user?.role !== 'admin') throw new Error('Підключити новий ПК через інтернет може лише власник або адміністратор')
  const answer = await postJson(fetcher, '/api/v1/till-rpc', { channel: PC_PAIRING_CHANNEL, args: [] }, login.access_token) as { data?: unknown }
  const result = decodeRpcValue(answer?.data) as { hosts?: unknown; port?: unknown; accessKey?: unknown } | null
  const hosts = Array.isArray(result?.hosts) ? result!.hosts.filter((host): host is string => typeof host === 'string') : []
  const port = Number(result?.port)
  if (!hosts.length || typeof result?.accessKey !== 'string' || !Number.isInteger(port)) throw new Error('Головний ПК не віддав адресу й код підключення')
  return { hosts, port, accessKey: result.accessKey }
}

/** Пробує адреси по черзі; перша вдала — підключено. Помилку останньої спроби показуємо людині. */
export async function pairWithFirstHost(pairing: InternetPairing, pair: (input: { hubAddress: string; accessKey: string; port?: number }) => Promise<{ mode?: string; configured?: boolean } | null | undefined>): Promise<string> {
  let lastError: unknown = null
  for (const host of pairing.hosts) {
    try {
      const result = await pair({ hubAddress: host, accessKey: pairing.accessKey, port: pairing.port })
      if (result?.mode === 'client' && result.configured === true) return host
    } catch (error) { lastError = error }
  }
  const reason = lastError instanceof Error ? lastError.message : ''
  throw new Error('Адресу головного ПК отримано (' + pairing.hosts.join(', ') + '), але підключитися не вдалося' + (reason ? ': ' + reason : '')
    + '. На головному ПК: «Налаштування» → мережа → «Перевірити готовність» і «Дозволити в брандмауері».')
}
