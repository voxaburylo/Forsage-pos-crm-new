/**
 * 29.11.2026 (власник: «кнопки мають бути на своїх місцях», огляд docs/REVIEW_BUTTONS_2026-11-29.md): вибрана вкладка
 * всюди виглядає однаково. Раніше «Налаштування», «Фонові задачі» й другий рядок «Аналітики» виділяли вибране чорним,
 * а решта програми — жовтим (фільтри замовлень, накладних, списань, розділи «Сайту»).
 *   chipClass — перемикачі першого рівня (вкладки налаштувань, стани задач): вибране — суцільне жовте, як фільтри списків.
 *   subChipClass — другий рівень під вкладками (звіти групи «Аналітики», вкладки розділу «Сайту»): світло-жовте з рамкою.
 */
export function chipClass(active: boolean): string {
  return active
    ? 'border border-yellow-400 bg-yellow-400 font-semibold text-gray-900'
    : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-100'
}

export function subChipClass(active: boolean): string {
  return active
    ? 'bg-yellow-100 font-semibold text-gray-900 ring-1 ring-yellow-300'
    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
}
