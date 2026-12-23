/**
 * Простий бланк телефона (WebOrderFormPage) — незавершений бланк лежить на пристрої (23.12.2026, огляд замовлень, п. 10).
 * Було: телефон вивантажив вкладку чи людина натиснула «Назад» — усе набране зникало. Зберігаємо разом із номером
 * операції: якщо бланк уже пішов на сервер, повторне надсилання після перезавантаження не створить друге замовлення.
 */
const DAYS = 7

export function webOrderDraftKey(userId: string | undefined, orderId?: string): string {
  return ['forsage:web-order', userId ?? '', orderId ?? 'new'].join(':')
}

export function readWebOrderDraft<T>(key: string, now = Date.now(), storage: Pick<Storage, 'getItem'> = localStorage): T | null {
  try {
    const saved = JSON.parse(storage.getItem(key) ?? 'null') as { at?: number; data?: T } | null
    return saved?.data && typeof saved.at === 'number' && now - saved.at < DAYS * 86_400_000 ? saved.data : null
  } catch { return null }
}

/** null — бланк порожній або вже надісланий: прибираємо. */
export function saveWebOrderDraft(key: string, data: unknown | null, now = Date.now(), storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): void {
  try {
    if (data === null) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify({ at: now, data }))
  } catch { /* Сховище недоступне — бланк працює, як раніше, у пам'яті. */ }
}
