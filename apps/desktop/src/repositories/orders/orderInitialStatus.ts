/**
 * Початковий стан нового замовлення (винесено з orderRepository.ts 28.11.2026).
 * - без initial_status — чернетка ('lead'): товар не бронює, доки менеджер не натисне «Оформити замовлення»;
 * - сторінка блокнота (22.11.2026): ordered / arrived / called / archived — з перевіркою «та сама сторінка вдруге»;
 * - 'new' (28.11.2026): «Оформити замовлення» з бланка, коли запис іде через чергу ПК менеджера (головний ПК недоступний).
 *   Окремий виклик «оформити» після черги не відбувся б, і замовлення лишилось би чернеткою без броні.
 */
export const NOTEBOOK_INITIAL_STATUSES = new Set(['ordered', 'arrived', 'called', 'archived'])
export const REGISTERED_INITIAL_STATUS = 'new'

export function hasInitialStatus(input: any): boolean {
  return input?.initial_status !== undefined && input?.initial_status !== null
}

export function isNotebookInitialStatus(input: any): boolean {
  return hasInitialStatus(input) && NOTEBOOK_INITIAL_STATUSES.has(String(input.initial_status))
}

export function initialOrderStatus(input: any): string {
  if (!hasInitialStatus(input)) return 'lead'
  const status = String(input.initial_status)
  if (status === REGISTERED_INITIAL_STATUS || NOTEBOOK_INITIAL_STATUSES.has(status)) return status
  throw new Error('Некоректний початковий стан замовлення')
}
