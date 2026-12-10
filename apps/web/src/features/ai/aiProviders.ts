/**
 * 10.12.2026: хто відповідає в чаті помічника — Claude чи DeepSeek V4 Pro. Окремим файлом, не в aiApi.ts:
 * автоперевірки екрана підміняють aiApi.ts заглушкою, а ці назви потрібні шапці й налаштуванням завжди.
 * Фото, накладні з фото й фонові задачі — завжди Claude.
 */
export const AI_CHAT_PROVIDERS = ['claude', 'deepseek'] as const
export type AiChatProvider = (typeof AI_CHAT_PROVIDERS)[number]
export const AI_PROVIDER_LABELS: Record<AiChatProvider, string> = {
  claude: 'Claude Sonnet 5.5',
  deepseek: 'DeepSeek V4 Pro',
}
export const AI_PROVIDER_SHORT: Record<AiChatProvider, string> = { claude: 'Claude', deepseek: 'DeepSeek' }
