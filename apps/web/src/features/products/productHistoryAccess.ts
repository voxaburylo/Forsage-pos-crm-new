/**
 * 03.12.2026 (власник: «у Олексія пише „недостатньо прав“, хоче змінити назву в картці»): історію товару (ціни із закупівлею
 * й рух) сервер віддає лише власнику й адміну — `GET /api/v1/products/:id/history` у server/src/routes/products.ts.
 * Сторінка товару питала її в усіх ролей, тож касир і менеджер у вебі бачили «Недостатньо прав доступу» при кожному відкритті
 * картки й одразу після «Товар оновлено», хоча картка зберігалась. Список ролей міняти разом із сервером (тест звіряє).
 */
export const PRODUCT_HISTORY_ROLES: readonly string[] = ['owner', 'admin']

export function canReadProductHistory(role: string | undefined | null): boolean {
  return typeof role === 'string' && PRODUCT_HISTORY_ROLES.includes(role)
}
