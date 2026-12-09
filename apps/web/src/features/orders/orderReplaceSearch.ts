/**
 * «Замінити товар» у рядку бланка замовлення (09.12.2026, власник: «кнопка змінити на телефоні просто відкриває
 * клавіатуру»; винесено з OrderFormPage.tsx — правило власника про великі файли).
 *
 * Кнопка ставить номер рядка в «Пошук товару» вгорі бланка, а під полем — список наших карток на заміну. Було: курсор
 * ставав у поле, і на телефоні відкривалась клавіатура — вона закривала цей список, видно було лише поле й клавіатуру.
 * Тепер на телефоні пошук піднімається вгору екрана без клавіатури: список видно одразу, а щоб шукати інше — торкнутись
 * поля. На ПК — як було: курсор у полі, номер виділено, можна одразу друкувати.
 */
type SearchInput = Pick<HTMLInputElement, 'scrollIntoView' | 'focus' | 'select' | 'closest'>

/** Телефон: вузький екран і палець замість миші — те саме правило, що в пошуку каси (SearchPanel.tsx). */
export function phoneScreen(win: Pick<Window, 'matchMedia'> | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  return typeof win?.matchMedia === 'function' && win.matchMedia('(max-width: 767px) and (pointer: coarse)').matches
}

/** Показати пошук для заміни позиції: на телефоні — блок пошуку вгорі екрана без клавіатури, на ПК — курсор у полі. */
export function showReplaceSearch(input: SearchInput | null, phone = phoneScreen()): void {
  if (!input) return
  if (phone) {
    const box = input.closest('[data-order-product-search]') ?? input
    box.scrollIntoView({ block: 'start', behavior: 'smooth' })
    return
  }
  input.scrollIntoView({ block: 'center', behavior: 'smooth' })
  input.focus()
  input.select()
}

/**
 * Після вибору товару курсор повертається в пошук — для наступної позиції (27.11.2026). Після ЗАМІНИ на телефоні — ні:
 * клавіатура знову закрила б екран, а там треба побачити замінений рядок.
 */
export function focusSearchAfterPick(input: Pick<HTMLInputElement, 'focus'> | null, replaced: boolean, phone = phoneScreen()): void {
  if (replaced && phone) return
  input?.focus()
}
