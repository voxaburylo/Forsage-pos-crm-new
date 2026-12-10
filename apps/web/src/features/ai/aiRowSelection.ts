import type { AiChatProvider, AiPendingAction, AiStatus } from './aiApi'

/**
 * 10.12.2026, власник: «щоб він давав нормальну відповідь не просто купу тексту, а якимось бланком, і внизу
 * підтвердити». Масова пропозиція помічника — бланк: усі рядки з галочками; знята галочка = рядок не записується.
 * Рядок таблиці i відповідає елементу i масиву в payload (сервер будує їх з одного списку — buildPendingAction).
 */
const ROW_ARRAYS: Record<string, string> = {
  update_products_bulk: 'updates',
  update_supplier_offers_bulk: 'updates',
  add_cross_numbers_bulk: 'items',
  rename_categories_bulk: 'renames',
  create_categories_bulk: 'names',
  create_customers_bulk: 'customers',
}

/** Масив payload, що відповідає рядкам таблиці; null — галочок немає (бланк підтверджується цілим). */
export function rowArrayKey(action: Pick<AiPendingAction, 'tool' | 'payload' | 'items'>): string | null {
  const key = ROW_ARRAYS[action.tool]
  if (!key) return null
  const list = action.payload?.[key]
  return Array.isArray(list) && list.length === (action.items?.length ?? -1) ? key : null
}

/** Дані для запису лише з відмічених рядків. */
export function payloadForRows(action: Pick<AiPendingAction, 'tool' | 'payload' | 'items'>, unchecked: ReadonlySet<number>): Record<string, any> {
  const key = rowArrayKey(action)
  if (!key || unchecked.size === 0) return action.payload
  return { ...action.payload, [key]: (action.payload[key] as unknown[]).filter((_, index) => !unchecked.has(index)) }
}

/** Після цих бланків — кнопка «Наступні ▸»: робота з каталогом іде сторінками. */
export const PAGED_TOOLS: ReadonlySet<string> = new Set(['update_products_bulk', 'update_supplier_offers_bulk', 'add_cross_numbers_bulk', 'merge_products_bulk'])
export const NEXT_PAGE_MESSAGE = 'Далі: наступні товари, так само бланком.'

/** «Наступні ▸» — під останньою відповіддю, коли кожен її бланк уже підтверджено або відхилено. */
export function showNextPage(actions: readonly Pick<AiPendingAction, 'id' | 'tool'>[] | undefined, applied: Readonly<Record<string, unknown>>): boolean {
  const list = actions ?? []
  return list.some(action => PAGED_TOOLS.has(action.tool)) && list.every(action => applied[action.id] === 'ok' || applied[action.id] === 'rejected')
}

/** 10.12.2026: хто відповідає в чаті й чи є для нього ключ (старий сервер полів не має — тоді Claude). */
export function chatProviderOf(status: Pick<AiStatus, 'chat_provider'> | null | undefined): AiChatProvider {
  return status?.chat_provider === 'deepseek' ? 'deepseek' : 'claude'
}

export function hasChatKey(status: Pick<AiStatus, 'chat_provider' | 'has_key' | 'has_deepseek_key'> | null | undefined): boolean {
  if (!status) return false
  return chatProviderOf(status) === 'deepseek' ? status.has_deepseek_key === true : status.has_key
}

/**
 * Чого бракує, щоб перемкнути чат на next: ключа DeepSeek (вставлений, але ще не збережений, рахується — його збережемо
 * разом із вибором) чи ключа Anthropic. null — можна перемикати.
 */
export function providerSwitchBlock(
  status: Pick<AiStatus, 'has_key' | 'has_deepseek_key'>, next: AiChatProvider, typedDeepSeekKey = '',
): 'deepseek_key' | 'claude_key' | null {
  if (next === 'deepseek' && status.has_deepseek_key !== true && !typedDeepSeekKey.trim()) return 'deepseek_key'
  if (next === 'claude' && !status.has_key) return 'claude_key'
  return null
}
