/**
 * Де смуга вкладок розділу НЕ показується.
 * 04.12.2026, власник (головний ПК): «в інвентаризації купа зайвих неробочих кнопок». Усередині відкритої ревізії
 * вгорі висіла смуга «Ревізія залишків · Між комірками · Резерви замовлень · Списання · Для потреб магазину» без
 * жодної виділеної вкладки — п'ять кнопок, що ведуть геть із ревізії. Там є стрілка «назад», смуга зайва.
 */
const INVENTORY_LISTS = new Set(['movements', 'reserves', 'writeoffs'])

/**
 * Сторінки зі своїм пунктом у боковому меню: вкладки іншого розділу їм не потрібні.
 * 05.12.2026: «Збірка замовлень» стала вкладкою «Замовлень» (SubNavTabs.ORDERS_TABS) — вкладки там тепер показуються.
 */
const OWN_MENU_PAGES = new Set<string>()

/** Відкрита ревізія: /inventory/<номер ревізії> (не список переміщень, резервів чи списань). */
export function isOpenRevision(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean)
  return parts.length === 2 && parts[0] === 'inventory' && parts[1] !== 'picking' && !INVENTORY_LISTS.has(parts[1])
}

/** Бланк, картка й дозамовлення (/orders/<…>): вкладок «Замовлення / Замовити постачальникам» там не було й не треба. */
export function isOrderPage(pathname: string): boolean {
  return pathname.startsWith('/orders/')
}

export function subNavHidden(pathname: string): boolean {
  return OWN_MENU_PAGES.has(pathname) || isOpenRevision(pathname) || isOrderPage(pathname) || pathname.startsWith('/customers/')
}
