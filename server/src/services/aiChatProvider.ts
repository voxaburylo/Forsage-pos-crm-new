import { AppError } from '../middleware/errorHandler.js'
import type { AiConfig, ChatProvider } from './aiConfig.js'
import { isDeepSeekModel } from './aiDeepSeek.js'

/** Витрати місяця окремо: Claude і DeepSeek (за моделлю в записі ai_usage). */
export function usageByProvider(rows: ReadonlyArray<{ model?: unknown; cost_usd?: unknown }>): { claude: number; deepseek: number } {
  const sum = { claude: 0, deepseek: 0 }
  for (const row of rows) sum[isDeepSeekModel(String(row.model ?? '')) ? 'deepseek' : 'claude'] += Number(row.cost_usd ?? 0)
  return { claude: Number(sum.claude.toFixed(4)), deepseek: Number(sum.deepseek.toFixed(4)) }
}

/**
 * Хто відповідає на цей запит чату (10.12.2026, DeepSeek V4 Pro поруч із Claude).
 * - Вибрано Claude — як і було: потрібен ключ Anthropic.
 * - Вибрано DeepSeek — потрібен ключ DeepSeek. Але DeepSeek V4 Pro не бачить фото й PDF: такий запит іде до Claude
 *   (якщо є ключ Anthropic), а без ключа Anthropic — зрозуміла відмова, а не відповідь «наосліп».
 */
export interface ChatRoute { provider: ChatProvider; key: string; photoToClaude?: boolean }

export function pickChatProvider(cfg: Pick<AiConfig, 'apiKey' | 'deepSeekKey' | 'chatProvider'>, hasAttachments: boolean): ChatRoute {
  if (cfg.chatProvider === 'deepseek') {
    if (hasAttachments) {
      if (cfg.apiKey) return { provider: 'claude', key: cfg.apiKey, photoToClaude: true }
      throw new AppError('AI_NOT_SUPPORTED', 'DeepSeek не бачить фото й PDF. Додайте ключ Anthropic у Налаштуваннях → ШІ або надішліть текстом.', 400)
    }
    if (!cfg.deepSeekKey) throw new AppError('AI_NOT_CONFIGURED', 'Ключ DeepSeek не додано. Додайте його в Налаштування → ШІ або виберіть Claude.', 400)
    return { provider: 'deepseek', key: cfg.deepSeekKey }
  }
  if (!cfg.apiKey) throw new AppError('AI_NOT_CONFIGURED', 'Ключ Anthropic не налаштовано. Додайте його в Налаштування → ШІ.', 400)
  return { provider: 'claude', key: cfg.apiKey }
}
