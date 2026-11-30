/**
 * 30.11.2026 (план замовлень, пакет А; тестова робота в меню замовлень).
 *
 * Що було: «готовою до видачі» вважалась лише позиція зі станом «прибуло». Товар зі складу, який замовлення вже
 * тримає бронню, у вікні видачі показувався «ще не прибуло», видати його разом із замовленням було не можна,
 * а замовлення, де всі деталі прибули, а одна позиція — зі складу, лишалось «Нове».
 *
 * Тепер одне правило для видачі й для стану замовлення:
 *   готова = «прибуло» АБО товар зі складу в оформленому замовленні (він заброньований і лежить на полиці).
 * У чернетці (lead / quoted) броні немає — складська позиція чернетки готовою не вважається.
 *
 * Копія правила каси (apps/desktop/src/repositories/orders/orderItemReadiness.ts): каса головна, сервер рахує так само,
 * щоб копія для перегляду не розходилась. Однаковість коду звіряє apps/desktop/tests/orderItemReadiness.test.ts.
 */
export interface ReadinessItem { item_status?: string | null; source_type?: string | null }

const DRAFT_STATUSES = new Set(['lead', 'quoted'])
const CLOSED_STATUSES = new Set(['completed', 'canceled', 'archived'])
/** Стани «клієнту повідомили»: їх ставить людина, перерахунок із позицій їх не затирає, поки все готове. */
const NOTIFIED_STATUSES = new Set(['called', 'no_answer', 'arrived'])
/** Стани, у яких замовлення вважалось готовим: якщо воно вже не готове, стан треба перерахувати. */
const READY_STATUSES = new Set(['ready', 'called', 'no_answer', 'arrived'])

export function itemReadyToHandOver(item: ReadinessItem, orderStatus: string): boolean {
  const status = String(item.item_status ?? '')
  if (status === 'arrived') return true
  return status === 'pending' && item.source_type === 'warehouse' && !DRAFT_STATUSES.has(String(orderStatus))
}

function settled(item: ReadinessItem, orderStatus: string): boolean {
  const status = String(item.item_status ?? '')
  return status === 'handed' || status === 'returned' || itemReadyToHandOver(item, orderStatus)
}

/**
 * Стан замовлення з його позицій (після зміни стану позиції):
 *   усе готове → «до видачі» (якщо клієнту вже повідомили — лишається «повідомлено»);
 *   усе, чого ще немає, замовлено постачальнику → «замовлено»;
 *   є що замовити → «нове» («в роботі» лишається «в роботі»).
 * Чернетку й закрите замовлення не чіпає.
 */
export function orderStatusFromItems(current: string, items: readonly ReadinessItem[]): string {
  const now = String(current)
  if (DRAFT_STATUSES.has(now) || CLOSED_STATUSES.has(now)) return now
  const active = items.filter(item => String(item.item_status ?? '') !== 'canceled')
  if (active.length > 0 && active.every(item => settled(item, now))) return NOTIFIED_STATUSES.has(now) ? now : 'ready'
  const waiting = active.filter(item => !settled(item, now))
  if (waiting.length > 0 && waiting.every(item => String(item.item_status ?? '') === 'ordered')) return 'ordered'
  return now === 'in_progress' ? 'in_progress' : 'new'
}

function allSettled(orderStatus: string, items: readonly ReadinessItem[]): boolean {
  const active = items.filter(item => String(item.item_status ?? '') !== 'canceled')
  return active.length > 0 && active.every(item => settled(item, orderStatus))
}

/**
 * Стан після збереження бланка. Обережніше, ніж після зміни позиції: ручний стан («замовлено», «в роботі»,
 * стани перенесених сторінок блокнота) не затирається. Змінюється лише готовність:
 *   усе готове → «до видачі»;
 *   позиції БУЛИ всі готові, а тепер ні (до готового додали деталь під замовлення) → перерахунок.
 * Замовлення з блокнота зі станом «повідомлено», у якого позиції й раніше не були готові, бланк не чіпає.
 */
export function orderStatusAfterSave(current: string, items: readonly ReadinessItem[], previousItems: readonly ReadinessItem[] = []): string {
  const now = String(current)
  const derived = orderStatusFromItems(now, items)
  if (derived === now) return now
  if (derived === 'ready') return derived
  return READY_STATUSES.has(now) && allSettled(now, previousItems) ? derived : now
}
