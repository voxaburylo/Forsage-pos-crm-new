/**
 * 03.12.2026: чому оновлення при перезапуску на касі не ставилось.
 * Вікно «Оновлення програми…» закривається раніше, ніж з'являється вікно каси. Electron вважав це «закрито останнє
 * вікно» → app.quit() → звичайне завершення, яке в кінці знову запускає фон (\Forsage\TillBackground) з теки app.
 * Фон тримав теку зайнятою: помічник установки 3 хв чекав і не міняв теки (так було 03.12 о 20:53).
 * Репетиція цього не бачила — у ній запуск планувальника Windows підмінено.
 *
 * Тепер: «усі вікна закрито → вихід» діє лише після того, як вікно каси хоч раз відкрилось, а програма, що виходить
 * заради оновлення, фон не запускає (його запустить помічник після заміни тек).
 */
let tillWindowOpened = false
let exitingForUpdate = false

export function markTillWindowOpened(): void { tillWindowOpened = true }
export function markExitingForUpdate(): void { exitingForUpdate = true }

/** Закрилось останнє вікно: виходити лише у вікні каси, яке вже було відкрите (не фон і не вікно оновлення). */
export function quitWhenAllWindowsClosed(backgroundMode: boolean, opened = tillWindowOpened): boolean {
  return !backgroundMode && opened
}

/** Чи запускати фон після закриття вікна каси. Під час виходу заради оновлення — ні. */
export function restartBackgroundOnQuit(backgroundMode: boolean, networkMode: string | undefined, updating = exitingForUpdate): boolean {
  return !backgroundMode && !updating && networkMode !== 'client'
}
