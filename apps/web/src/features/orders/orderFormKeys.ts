/**
 * Клавіатура бланка замовлення (30.11.2026, план замовлень, пакет А; новий код — окремим файлом, не в OrderFormPage.tsx).
 *
 * Тестова робота менеджером 30.11.2026 показала чотири місця, де без миші не обійтись:
 *  5. курсор при відкритті стояв у пошуку товару НИЖЧЕ екрана — телефон клієнта набирався в пошук товару;
 *  6. Enter у пошуку клієнта нікого не вибирав;
 *  7. Enter у пошуку товару нічого не робив, коли на складі порожньо, а нижче є «Раніше замовляли» чи «Де є»;
 *  8. після «Новий рядок» курсор лишався на кнопці.
 */

/** Що робить Enter у пошуку клієнта. Один знайдений — вибрати; кілька — перейти на перший рядок списку. */
export type CustomerEnterAction = 'none' | 'wait' | 'pick' | 'focus-list'
export function customerEnterAction(state: { query: string; loading: boolean; count: number }): CustomerEnterAction {
  if (state.query.trim().length < 2) return 'none'
  if (state.loading) return 'wait'
  if (state.count === 1) return 'pick'
  return state.count > 1 ? 'focus-list' : 'none'
}

/**
 * 05.12.2026 (власник: «штрихкод у замовленні не працює?»): новий бланк на ПК відкривається з курсором у пошуку клієнта,
 * тож скан товару одразу після відкриття потрапляв туди — «Клієнтів не знайдено», товар не додавався. Тепер, коли за
 * таким номером клієнта немає, а номер схожий на штрихкод товару (EAN-13 / GTIN-14 — 13–14 цифр; телефон — до 12),
 * бланк переносить його в пошук товару й додає товар. Картки клієнтів зі штрихкодом знаходяться, як і раніше.
 */
export function looksLikeProductBarcode(value: string): boolean {
  return /^\d{13,14}$/.test(value.trim())
}

type Visible =(element: HTMLElement) => boolean
const onScreen: Visible = element => element.offsetParent !== null

/** Кнопки «додати» під пошуком товару, по порядку: спершу «Раніше замовляли», потім рядки «Де є». */
export function searchFallbackButtons(root: ParentNode | null, visible: Visible = onScreen): HTMLButtonElement[] {
  if (!root) return []
  const pick = (selector: string) => [...root.querySelectorAll<HTMLButtonElement>(selector)].filter(button => !button.disabled && visible(button))
  return [...pick('button[data-part-suggestion-pick]'), ...pick('button[data-avail-pick]')]
}

/**
 * Enter / ↓ у пошуку товару, коли у власній базі нічого не знайдено: Enter додає першу підказку
 * («Раніше замовляли» або перший рядок «Де є»), ↓ переводить на неї курсор (далі стрілки ходять по таблиці).
 * Повертає true, якщо клавішу оброблено.
 */
export function pickSearchFallback(key: string, root: ParentNode | null, visible: Visible = onScreen): boolean {
  if (key !== 'Enter' && key !== 'ArrowDown') return false
  const first = searchFallbackButtons(root, visible)[0]
  if (!first) return false
  if (key === 'Enter') first.click()
  else first.focus()
  return true
}

/** Курсор у назву останнього рядка позицій (після «Новий рядок» і «Додати товар під замовлення»). */
export function focusLastLineName(root: ParentNode | null): boolean {
  const inputs = root ? root.querySelectorAll<HTMLInputElement>('input[data-order-line-name]') : null
  const last = inputs && inputs.length ? inputs[inputs.length - 1] : null
  if (!last) return false
  last.focus()
  last.select()
  return true
}
