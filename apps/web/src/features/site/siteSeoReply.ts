import { api } from '@/lib/api'

/**
 * 29.11.2026 (аудит, «Сайт», п. 6): помічник із просування думає до 13 хв; згорнули телефон — зʼєднання рветься, і
 * відповідь (уже оплачена) губилась. Тепер у запиту є номер; сервер кладе відповідь на добу, а екран забирає її —
 * одразу після обриву або при наступному відкритті вкладки (номер чекає в памʼяті телефона).
 */
export const SEO_PENDING_KEY = 'forsage.site.seo.pending:v1'
export type SeoPending = { rid: string; at: number }
export type StoredReply<T> = { data?: T; error?: { message: string } } | null

export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export function readPending(storage: Pick<Storage, 'getItem'> | null = safeStorage()): SeoPending | null {
  try {
    const value = JSON.parse(storage?.getItem(SEO_PENDING_KEY) ?? 'null') as SeoPending | null
    // Старше 30 хв — сервер уже точно відповів або впав; далі не чекаємо.
    return value && typeof value.rid === 'string' && Date.now() - Number(value.at) < 30 * 60_000 ? value : null
  } catch { return null }
}
export function writePending(value: SeoPending | null, storage: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()) {
  try { if (value) storage?.setItem(SEO_PENDING_KEY, JSON.stringify(value)); else storage?.removeItem(SEO_PENDING_KEY) } catch { /* без памʼяті */ }
}
function safeStorage(): Storage | null { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/** Чекати збережену відповідь: кожні intervalMs, доки не мине until (мс від початку). null — так і не зʼявилась. */
export async function waitStoredReply<T>(rid: string, options: { intervalMs?: number; untilMs?: number; read?: (rid: string) => Promise<StoredReply<T>>; sleep?: (ms: number) => Promise<void> } = {}): Promise<StoredReply<T>> {
  const read = options.read ?? (async (id: string) => (await api.get<{ data: StoredReply<T> }>(`/api/v1/ai/chat-result/${id}`, { silent: true, timeoutMs: 20_000 })).data)
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const interval = options.intervalMs ?? 10_000, until = options.untilMs ?? 15 * 60_000
  for (let waited = 0; waited <= until; waited += interval) {
    try { const stored = await read(rid); if (stored) return stored } catch { /* ще немає звʼязку — пробуємо далі */ }
    await sleep(interval)
  }
  return null
}
