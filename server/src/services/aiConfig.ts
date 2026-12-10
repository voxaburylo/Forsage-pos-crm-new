import { ClaudeClient, CLAUDE_MODELS, deepSeekClient, type AiProvider } from './aiClaude.js'
import { db } from '../db/supabase.js'
import { logger } from '../lib/logger.js'
import { AppError } from '../middleware/errorHandler.js'
import { encryptSecret, decryptSecret } from '../lib/crypto.js'
import { AI_TIME_LIMITS, isAiBudgetError, withAiExecutionBudget } from './aiExecutionBudget.js'
import { safeAiErrorInfo } from './aiResponseSafety.js'
import { DEEPSEEK_MODEL, DEEPSEEK_PRICES } from './aiDeepSeek.js'

/**
 * Налаштування ШІ магазину й ціни моделей. Винесено з aiService.ts 10.12.2026 (правило ділити великі файли) разом
 * із додаванням DeepSeek V4 Pro: окремий ключ DeepSeek і вибір «хто відповідає в чаті» (shop_settings.ai_chat_provider).
 */

// ─── Моделі та приблизна вартість ($ за 1M токенів) ──────────────────────────
// Значення орієнтовні (тарифи можуть змінюватись) — лічильник показуємо як приблизний («≈»). Оновити просто тут за потреби.
export const AI_MODELS = CLAUDE_MODELS
export type AiModel = (typeof AI_MODELS)[number]
export const DEFAULT_MODEL: AiModel = 'claude-sonnet-5-5'

/** Хто відповідає в чаті помічника. Решта (фото, накладні з фото, фонові задачі, тексти сайту) — завжди Claude. */
export const CHAT_PROVIDERS = ['claude', 'deepseek'] as const satisfies readonly AiProvider[]
export type ChatProvider = (typeof CHAT_PROVIDERS)[number]
export const isChatProvider = (value: unknown): value is ChatProvider => CHAT_PROVIDERS.includes(value as ChatProvider)

const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'claude-sonnet-5-5': { input: 2.00, output: 10.00 },
  // Помічниця в парі (26.11.2026). В обліку її запити записані на основну модель із поправкою ціни — див. helperRebateUsd.
  'claude-haiku-5-5': { input: 0.10, output: 0.50 },
  // 10.12.2026: повна ціна DeepSeek (у години пік); кеш — поправкою (deepSeekUsageFrom).
  [DEEPSEEK_MODEL]: { input: DEEPSEEK_PRICES.input, output: DEEPSEEK_PRICES.output },
}

export function computeCostUsd(model: string, promptTokens: number, completionTokens: number, adjustUsd = 0): number {
  const p = MODEL_PRICING[model] ?? MODEL_PRICING[DEFAULT_MODEL]
  return Math.max(0, (promptTokens / 1_000_000) * p.input + (completionTokens / 1_000_000) * p.output + adjustUsd)
}

// ─── Конфіг AI магазину ──────────────────────────────────────────────────────
export interface AiConfig {
  enabled: boolean
  model: string
  hasKey: boolean
  apiKey: string | null // розшифрований (тільки для внутрішнього використання)
  /** 10.12.2026: хто відповідає в чаті; ключ DeepSeek — окремо від ключа Anthropic. */
  chatProvider: ChatProvider
  hasDeepSeekKey: boolean
  deepSeekKey: string | null
}

const SETTINGS_COLUMNS = 'ai_enabled, ai_model, ai_api_key_encrypted, ai_deepseek_api_key_encrypted, ai_chat_provider'

function decrypted(value: unknown, label: string): string | null {
  if (!value) return null
  try { return decryptSecret(String(value)) }
  catch (e: any) { logger.warn({ ...safeAiErrorInfo(e), key: label }, '[ai] failed to decrypt api key'); return null }
}

export async function getAiConfig(tenantId: string, signal?: AbortSignal): Promise<AiConfig> {
  let query = db
    .from('shop_settings')
    .select(SETTINGS_COLUMNS)
    .eq('tenant_id', tenantId)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query.single()

  if (error || !data) throw new AppError('DB_ERROR', 'Налаштування не знайдено', 500)

  const apiKey = decrypted(data.ai_api_key_encrypted, 'api key')
  const deepSeekKey = decrypted((data as Record<string, unknown>).ai_deepseek_api_key_encrypted, 'deepseek key')
  const provider = (data as Record<string, unknown>).ai_chat_provider

  return {
    enabled: data.ai_enabled ?? false,
    // Старі записи могли зберегти модель Gemini: помічник працює лише на Claude.
    model: AI_MODELS.includes(data.ai_model as AiModel) ? data.ai_model : DEFAULT_MODEL,
    hasKey: !!apiKey,
    apiKey,
    chatProvider: isChatProvider(provider) ? provider : 'claude',
    hasDeepSeekKey: !!deepSeekKey,
    deepSeekKey,
  }
}

export async function saveAiConfig(
  tenantId: string,
  input: { apiKey?: string | null; model?: string; enabled?: boolean; deepSeekKey?: string | null; chatProvider?: string },
): Promise<{ enabled: boolean; model: string; hasKey: boolean; chatProvider: ChatProvider; hasDeepSeekKey: boolean }> {
  const patch: Record<string, any> = { updated_at: new Date().toISOString() }

  if (input.model !== undefined) {
    if (!AI_MODELS.includes(input.model as AiModel)) {
      throw new AppError('VALIDATION_ERROR', 'Невідома модель', 400)
    }
    patch.ai_model = input.model
  }
  if (input.chatProvider !== undefined) {
    if (!isChatProvider(input.chatProvider)) throw new AppError('VALIDATION_ERROR', 'Невідомий помічник', 400)
    patch.ai_chat_provider = input.chatProvider
  }
  if (input.enabled !== undefined) patch.ai_enabled = input.enabled
  // apiKey: '' або null → очистити; непорожній рядок → зашифрувати; undefined → не чіпати
  if (input.apiKey !== undefined) {
    patch.ai_api_key_encrypted = input.apiKey ? encryptSecret(input.apiKey.trim()) : null
  }
  if (input.deepSeekKey !== undefined) {
    patch.ai_deepseek_api_key_encrypted = input.deepSeekKey ? encryptSecret(input.deepSeekKey.trim()) : null
  }

  const { data, error } = await db
    .from('shop_settings')
    .update(patch)
    .eq('tenant_id', tenantId)
    .select(SETTINGS_COLUMNS)
    .single()

  if (error) {
    const isMissingColumn = error.code === 'PGRST204'
      || /could not find .* column|column .* does not exist/i.test(error.message)
    if (isMissingColumn) {
      throw new AppError('AI_SCHEMA_DRIFT',
        'У БД бракує колонок AI. Застосуйте міграції 120_ai_assistant.sql і 20261210090000_ai_deepseek.sql.', 500)
    }
    logger.warn(safeAiErrorInfo(error), '[ai] failed to save settings')
    throw new AppError('DB_ERROR', 'Не вдалося зберегти налаштування ШІ. Спробуйте ще раз.', 500)
  }

  const row = data as Record<string, any>
  return {
    enabled: row.ai_enabled ?? false,
    model: row.ai_model ?? DEFAULT_MODEL,
    hasKey: !!row.ai_api_key_encrypted,
    chatProvider: isChatProvider(row.ai_chat_provider) ? row.ai_chat_provider : 'claude',
    hasDeepSeekKey: !!row.ai_deepseek_api_key_encrypted,
  }
}

// ─── Перевірка ключа ─────────────────────────────────────────────────────────
export async function testKey(apiKey: string, model: string, provider: ChatProvider = 'claude'): Promise<{ ok: boolean }> {
  try {
    return await withAiExecutionBudget(AI_TIME_LIMITS.keyTest, async budget => {
      const client = provider === 'deepseek'
        ? deepSeekClient(apiKey)
        : new ClaudeClient(apiKey, AI_MODELS.includes(model as AiModel) ? model as AiModel : DEFAULT_MODEL)
      await client.ping(budget)
      logger.info({ model: provider === 'deepseek' ? DEEPSEEK_MODEL : AI_MODELS.includes(model as AiModel) ? model : 'other' }, '[ai] test key ok')
      return { ok: true }
    })
  } catch (e: any) {
    if (isAiBudgetError(e)) throw e
    logger.warn(safeAiErrorInfo(e), '[ai] test key failed')
    // Точна причина замість загальної: порожній баланс, неправильний ключ чи збій лікуються по-різному.
    if (e instanceof AppError && ['AI_QUOTA_EXCEEDED', 'AI_KEY_INVALID', 'AI_UPSTREAM_UNAVAILABLE'].includes(e.code)) throw e
    if (provider === 'deepseek') throw new AppError('AI_KEY_INVALID', 'Не вдалося перевірити ключ DeepSeek. Перевірте ключ (починається з sk-) і баланс на platform.deepseek.com.', 400)
    throw new AppError('AI_KEY_INVALID', 'Не вдалося перевірити ключ Anthropic. Перевірте ключ (починається з sk-ant-), доступ до моделі та баланс.', 400)
  }
}
