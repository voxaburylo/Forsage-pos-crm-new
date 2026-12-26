/**
 * Куди йде скан на касі (26.12.2026, огляд каси, п. 1–2). Раніше штрихкод товару, зісканований при відкритому «Шиномонтажі»,
 * «Борзі» чи «Закрити зміну», мовчки додавався в чек позаду вікна, а при відкритій оплаті — навпаки, зникав без звуку.
 *
 * receipt — у чек; finder — у пошук чека; customer — вікно відкрите: картку клієнта приймаємо, товар не додаємо й кажемо про це;
 * blocked — оплата: не додаємо нічого, але зі звуком і написом.
 */
export type ScanRoute = 'receipt' | 'finder' | 'customer' | 'blocked'

export function scanRoute(state: { payOpen: boolean; finderOpen: boolean; windowOpen: boolean }): ScanRoute {
  if (state.payOpen) return 'blocked'
  if (state.finderOpen) return 'finder'
  return state.windowOpen ? 'customer' : 'receipt'
}

/** Вікно поверх каси. «Швидкий доступ» — це той самий вибір товарів у чек, тож скан у ньому додає товар, як і раніше. */
export function posWindowOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]:not([data-quick-gallery])') !== null
}

export const scanBehindWindowText = (name: string) => `«${name}» не додано в чек: спершу закрийте відкрите вікно`
export const scanDuringPaymentText = (code: string) => `Штрихкод ${code} не додано: відкрито оплату. Закрийте її й відскануйте ще раз`
