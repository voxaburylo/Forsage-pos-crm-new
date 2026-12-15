/**
 * Де смуга вкладок розділу НЕ показується.
 * 04.12.2026, власник (головний ПК): «в інвентаризації купа зайвих неробочих кнопок». Усередині відкритої ревізії
 * вгорі висіла смуга «Ревізія залишків · Між комірками · Резерви замовлень · Списання · Для потреб магазину» без
 * жодної виділеної вкладки — п'ять кнопок, що ведуть геть із ревізії. Там є стрілка «назад», смуга зайва.
 */
const INVENTORY_LISTS = new Set(['movements', 'reserves', 'writeoffs'])

/** Відкрита ревізія: /inventory/<номер ревізії> (не список переміщень, резервів чи списань). */
export function isOpenRevision(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean)
  return parts.length === 2 && parts[0] === 'inventory' && parts[1] !== 'picking' && !INVENTORY_LISTS.has(parts[1])
}

/** У списку замовлень та його картках усі дії виконують на місці. */
export function isOrderPage(pathname: string): boolean {
  return pathname === '/orders' || pathname.startsWith('/orders/')
}

export function subNavHidden(pathname: string): boolean {
  return pathname === '/inventory/picking' || pathname.startsWith('/inventory/picking/') ||
    isOpenRevision(pathname) || isOrderPage(pathname) || pathname.startsWith('/customers/')
}
