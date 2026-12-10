import { AppError } from '../middleware/errorHandler.js'
import type { ClaudeUsage } from './aiClaude.js'

/**
 * 10.12.2026, власник: «додай ще DeepSeek V4 Pro, я додам API-ключ, хочу спробувати, як він працює як ШІ-помічник».
 *
 * DeepSeek має вхід «як в Anthropic» (https://api.deepseek.com/anthropic, /v1/messages): той самий SDK, ті самі інструменти
 * й цикл чату, що в Claude (aiClaude.ts), лише інша адреса й модель. Відмінності, які тут враховано:
 * - фото DeepSeek V4 Pro не бачить (підміняє текстом «[Unsupported Image]») — запити з фото й PDF іде до Claude;
 * - у режимі міркувань із інструментами DeepSeek вимагає повертати йому приховані міркування ВСІХ попередніх реплік
 *   (інакше 400), а програма зберігає лише текст розмови. Тому попередня розмова йде йому текстом в одному повідомленні
 *   (foldDeepSeekHistory), а міркування поточного запиту цикл чату повертає як є;
 * - кеш і бета-можливості Anthropic DeepSeek не підтримує — у запит вони не йдуть (aiClaude.ts, create).
 * Документація: api-docs.deepseek.com (guides/anthropic_api, guides/thinking_mode, quick_start/pricing), 10.12.2026.
 */
export const DEEPSEEK_MODEL = 'deepseek-v4-pro' as const
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com/anthropic'

/**
 * $ за 1 млн токенів, ПОВНА ціна (будні 01:00–04:00 і 06:00–10:00 UTC — за Києвом 03:00–06:00 і 08:00–12:00).
 * Решту часу DeepSeek бере вдвічі менше; лічильник програми рахує за повною — показує верхню межу, не занижує.
 */
export const DEEPSEEK_PRICES = { input: 1.32, cacheRead: 0.044, output: 3.96 } as const

export const isDeepSeekModel = (model: string | null | undefined): boolean => String(model ?? '').startsWith('deepseek')

/** Токени й поправка ціни: прочитане з кешу DeepSeek коштує в 30 разів менше за звичайний вхід. */
export function deepSeekUsageFrom(u: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null | undefined): ClaudeUsage {
  const cacheRead = u?.cache_read_input_tokens ?? 0, cacheWrite = u?.cache_creation_input_tokens ?? 0
  return {
    promptTokens: (u?.input_tokens ?? 0) + cacheRead + cacheWrite,
    completionTokens: u?.output_tokens ?? 0,
    costAdjustUsd: -cacheRead * (DEEPSEEK_PRICES.input - DEEPSEEK_PRICES.cacheRead) / 1_000_000,
  }
}

/** Помилки DeepSeek → зрозумілі повідомлення програми (коди з api-docs.deepseek.com/quick_start/error_codes). */
export function deepSeekAppError(error: unknown): AppError {
  if (error instanceof AppError) return error
  const status = typeof (error as { status?: unknown } | null)?.status === 'number' ? (error as { status: number }).status : null
  if (status === 401 || status === 403)
    return new AppError('AI_KEY_INVALID', 'Ключ DeepSeek не підходить. Перевірте його в Налаштуваннях → ШІ (ключ береться на platform.deepseek.com).', 400)
  if (status === 402)
    return new AppError('AI_QUOTA_EXCEEDED', 'На рахунку DeepSeek закінчились кошти. Поповніть баланс на platform.deepseek.com і повторіть. Дані не збережено.', 429)
  if (status === 429)
    return new AppError('AI_QUOTA_EXCEEDED', 'DeepSeek зараз не приймає стільки запитів. Зачекайте хвилину й повторіть. Дані не збережено.', 429)
  if (status === 400 || status === 413 || status === 422)
    return new AppError('AI_INVALID_RESPONSE', 'DeepSeek не прийняв запит. Скоротіть або розділіть його й повторіть. Дані не збережено.', 422)
  return new AppError('AI_UPSTREAM_UNAVAILABLE', 'DeepSeek тимчасово недоступний. Зачекайте кілька секунд і повторіть запит або виберіть Claude.', 503)
}

/** Скільки попередніх реплік передавати DeepSeek (так само, як екран обрізає історію для Claude). */
const HISTORY_TURNS = 20
const HISTORY_TURN_CHARS = 4000

/**
 * Попередня розмова — текстом у тому самому повідомленні (див. пояснення вгорі). Нове повідомлення — останнім,
 * щоб модель відповідала саме на нього.
 */
export function foldDeepSeekHistory(history: ReadonlyArray<{ role: 'user' | 'model'; text: string }>, userText: string): string {
  const turns = history.filter(turn => turn.text?.trim()).slice(-HISTORY_TURNS)
  if (!turns.length) return userText
  const lines = turns.map(turn => `[${turn.role === 'model' ? 'Помічник' : 'Власник'}] ${turn.text.trim().slice(0, HISTORY_TURN_CHARS)}`)
  return 'Попередня розмова — лише для контексту, відповідай на нове повідомлення нижче:\n'
    + lines.join('\n\n')
    + '\n\nНове повідомлення:\n' + userText
}

type AnyBody = Record<string, unknown> & { system?: unknown }

/**
 * Тіло запиту до DeepSeek: без кешу Anthropic (на верхньому рівні — невідоме для DeepSeek поле), системні вказівки —
 * одним рядком. Решта (інструменти, повідомлення, межа токенів, effort) — як для Claude.
 */
export function deepSeekRequestBody<T extends AnyBody>(body: T): Omit<T, 'cache_control'> {
  const { cache_control: _cache, ...rest } = body as T & { cache_control?: unknown }
  const system = Array.isArray(rest.system)
    ? rest.system.map(block => (block && typeof block === 'object' && 'text' in block ? String((block as { text: unknown }).text) : '')).join('\n')
    : rest.system
  return (system === undefined ? rest : { ...rest, system }) as Omit<T, 'cache_control'>
}
